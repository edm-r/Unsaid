import AVFAudio
import Foundation

struct VoiceCaptureRequest: Decodable {
  let captureId: String
  let operationId: String
  let accountId: String
  let coupleId: String
  let discussionId: String
  var scope: VoiceScope { VoiceScope(accountId: accountId, coupleId: coupleId, discussionId: discussionId) }
}

// BEGIN CAPTURE_BUFFER_PERMIT_COMPONENT
/// Each queued buffer owns its permit independently of the weak capture owner.
/// In particular, dropping a cancelled capture must not destroy a semaphore
/// whose queued callbacks have not yet returned their permits.
final class VoiceCaptureBufferPermit {
  private let semaphore: DispatchSemaphore

  init?(_ semaphore: DispatchSemaphore) {
    guard semaphore.wait(timeout: .now()) == .success else { return nil }
    self.semaphore = semaphore
  }

  deinit { semaphore.signal() }
}
// END CAPTURE_BUFFER_PERMIT_COMPONENT

/// The tap only copies bounded PCM; conversion, codec and encrypted writes run serially off the audio thread.
final class VoiceCapture {
  let request: VoiceCaptureRequest
  let writer: VoiceWriter
  private let queue: DispatchQueue
  private let event: ([String: Any]) -> Void
  private let onFinished: (VoiceDescriptor?) -> Void
  private let interactive: () -> Bool
  private let engine = AVAudioEngine()
  private let audioSessionId = UUID().uuidString
  private var encoder: OpaquePointer?
  private var converter: AVAudioConverter?
  private var outputFormat: AVAudioFormat?
  private var stopped = false
  private var writeFailed = false
  private var lastEvent: Int64 = 0
  private var tapped = false
  private let pendingBuffers = DispatchSemaphore(value: 4)
  private let overrunLock = NSLock()
  private var overrun = false

  private func overran() -> Bool { overrunLock.lock(); defer { overrunLock.unlock() }; return overrun }
  private func rejectOverrun() {
    overrunLock.lock(); let first = !overrun; overrun = true; overrunLock.unlock()
    if first { queue.async { [weak self] in self?.fail(.interrupted) } }
  }

  init(request: VoiceCaptureRequest, store: VoiceStore, queue: DispatchQueue,
       interactive: @escaping () -> Bool = { true },
       event: @escaping ([String: Any]) -> Void, onFinished: @escaping (VoiceDescriptor?) -> Void) throws {
    self.request = request; self.queue = queue; self.event = event; self.onFinished = onFinished; self.interactive = interactive
    writer = try VoiceWriter(store: store, scope: request.scope, operationId: request.operationId)
  }

  func start() throws {
    guard interactive() else { throw VoiceFailure.interrupted }
    guard AVAudioSession.sharedInstance().recordPermission == .granted else { throw VoiceFailure.permission }
    try VoiceAudioSession.activate(owner: audioSessionId, recording: true)
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0, format.channelCount <= 8,
      let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 48000, channels: 1, interleaved: true),
      let converter = AVAudioConverter(from: format, to: target) else { throw VoiceFailure.capture }
    self.converter = converter; self.outputFormat = target
    encoder = uv_encoder_create(Unmanaged.passUnretained(self).toOpaque(), { context, bytes, length in
      guard let context, let bytes, length > 0 else { return 1 }
      let capture = Unmanaged<VoiceCapture>.fromOpaque(context).takeUnretainedValue()
      do { try capture.writer.append(Data(bytes: bytes, count: Int(length))); return 0 }
      catch { capture.writeFailed = true; return 1 }
    })
    guard encoder != nil else { throw VoiceFailure.capture }
    input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in
      guard let self else { return }
      guard buffer.frameLength <= 8192, buffer.format.channelCount <= 8,
        let permit = VoiceCaptureBufferPermit(self.pendingBuffers) else { self.rejectOverrun(); return }
      guard let copy = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength) else {
        self.rejectOverrun(); return
      }
      copy.frameLength = buffer.frameLength
      let source = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
      let destination = UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)
      for index in 0..<source.count {
        guard let from = source[index].mData, let to = destination[index].mData else {
          self.rejectOverrun(); return
        }
        memcpy(to, from, Int(source[index].mDataByteSize))
      }
      self.queue.async { [weak self, permit] in
        withExtendedLifetime(permit) { self?.consume(copy) }
      }
    }
    tapped = true
    engine.prepare(); guard interactive() else { throw VoiceFailure.interrupted }; try engine.start()
    event(["captureId": request.captureId, "type": "state", "phase": "recording", "durationMs": 0, "metering": 0])
  }

  private func consume(_ buffer: AVAudioPCMBuffer) {
    guard !stopped, let encoder, let converter, let format = outputFormat else { return }
    guard interactive() else { fail(.interrupted); return }
    guard !overran() else { fail(.interrupted); return }
    let capacity = AVAudioFrameCount(ceil(Double(buffer.frameLength) * 48000 / buffer.format.sampleRate) + 64)
    guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { fail(.capture); return }
    var supplied = false
    var error: NSError?
    let status = converter.convert(to: output, error: &error) { _, result in
      if supplied { result.pointee = .noDataNow; return nil }
      supplied = true; result.pointee = .haveData; return buffer
    }
    guard error == nil, status != .error, let pcm = output.int16ChannelData?[0] else { fail(.capture); return }
    let count = Int(output.frameLength)
    guard count > 0 else { return }
    let pushed = uv_encoder_push(encoder, pcm, Int32(count))
    guard pushed >= 0, !writeFailed else { fail(.storage); return }
    let samples = uv_encoder_samples(encoder)
    let duration = samples / 48
    if duration - lastEvent >= 100 {
      lastEvent = duration
      var peak: Float = 0
      for index in 0..<Int(pushed) { peak = max(peak, abs(Float(pcm[index])) / 32768) }
      event(["captureId": request.captureId, "type": "state", "phase": "recording", "durationMs": duration, "metering": peak])
    }
    if samples >= 900 * 48000 {
      do {
        let result = try finish(commit: true)
        if let result, let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(result)) as? [String: Any] {
          event(["captureId": request.captureId, "type": "committed", "voice": object])
        }
      } catch { fail(error as? VoiceFailure ?? (writeFailed ? .storage : .capture)) }
    }
  }

  func finish(commit: Bool) throws -> VoiceDescriptor? {
    guard !stopped else { return nil }
    stopped = true
    if tapped { engine.inputNode.removeTap(onBus: 0); tapped = false }
    engine.stop()
    defer {
      if let encoder { uv_encoder_destroy(encoder) }; encoder = nil
      VoiceAudioSession.deactivate(owner: audioSessionId)
    }
    guard commit, let encoder else { writer.cancel(); onFinished(nil); return nil }
    guard !overran() else { writer.cancel(); onFinished(nil); throw VoiceFailure.interrupted }
    let samples = uv_encoder_samples(encoder)
    guard samples > 0 else { writer.cancel(); onFinished(nil); throw VoiceFailure.empty }
    guard uv_encoder_finish(encoder) == 0, !writeFailed else { writer.cancel(); onFinished(nil); throw VoiceFailure.storage }
    do {
      let voice = try writer.commit(durationMs: Int((samples + 47) / 48))
      onFinished(voice)
      return voice
    } catch {
      writer.cancel(); onFinished(nil)
      throw (error as? VoiceFailure) == .recovery ? VoiceFailure.recovery : VoiceFailure.storage
    }
  }

  func interrupt() { guard !stopped else { return }; fail(.interrupted) }
  private func fail(_ error: VoiceFailure) {
    _ = try? finish(commit: false)
    let code: String
    switch error {
    case .storage: code = "VOICE_LOCAL_STORAGE_FAILED"
    case .recovery: code = "VOICE_DURABLE_RECOVERY_REQUIRED"
    case .interrupted: code = "VOICE_CAPTURE_INTERRUPTED"
    case .empty: code = "VOICE_EMPTY_RECORDING"
    case .scope: code = "VOICE_INVALID_SCOPE"
    case .revoked: code = "VOICE_ACCESS_REVOKED"
    default: code = "VOICE_CAPTURE_UNAVAILABLE"
    }
    event(["captureId": request.captureId, "type": "error", "code": code])
  }
  deinit { if tapped { engine.inputNode.removeTap(onBus: 0) }; engine.stop(); if let encoder { uv_encoder_destroy(encoder) }; writer.cancel(); VoiceAudioSession.deactivate(owner: audioSessionId) }
}
