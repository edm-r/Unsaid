import AVFAudio
import Foundation

struct VoicePlaybackSourceRequest: Decodable {
  let type: String
  let token: String?
  let url: String?
  let authorization: String?
  let byteSize: Int?
  let sha256: String?
  let durationMs: Int?
}
struct VoicePlaybackRequest: Decodable { let playbackId: String; let scope: VoiceScope; let source: VoicePlaybackSourceRequest }

class VoiceByteSource: NSObject {
  let size: Int
  var failure: VoiceFailure?
  init(size: Int) { self.size = size; super.init() }
  func read(offset: Int, length: Int) throws -> Data { throw VoiceFailure.invalid }
  func cancel() {}
}
private final class VoiceLocalSource: VoiceByteSource {
  let reader: VoiceFileReader
  init(store: VoiceStore, scope: VoiceScope, token: String) throws {
    reader = try VoiceFileReader(store: store, scope: scope, token: token)
    super.init(size: reader.byteSize)
  }
  override func read(offset: Int, length: Int) throws -> Data { try reader.read(offset: offset, length: length) }
  override func cancel() { reader.close() }
}

private final class VoiceHTTPResult {
  var data = Data()
  var response: HTTPURLResponse?
  var error: Error?
  var protocolInvalid = false
  let start: Int
  let length: Int
  let taskId: Int
  let finished = DispatchSemaphore(value: 0)
  init(start: Int, length: Int, taskId: Int) { self.start = start; self.length = length; self.taskId = taskId }
}

/// The only network implementation. Ephemeral sessions, strict TLS, no redirects/cookies/disk cache.
private final class VoiceRemoteSource: VoiceByteSource, URLSessionDataDelegate, @unchecked Sendable {
  let url: URL
  private var authorization: String
  private let sha256: String
  private let lock = NSLock()
  private var active = true
  private var cache: [Int: Data] = [:]
  private var cacheOrder: [Int] = []
  private var task: URLSessionDataTask?
  private var result: VoiceHTTPResult?
  private var session: URLSession!
  private let buffering: () -> Void

  init(request: VoicePlaybackRequest, buffering: @escaping () -> Void) throws {
    guard let raw = request.source.url, let candidate = URL(string: raw),
      let components = URLComponents(url: candidate, resolvingAgainstBaseURL: false),
      let expected = Bundle.main.object(forInfoDictionaryKey: "UnsaidVoiceAPIOrigin") as? String,
      let origin = URLComponents(string: expected),
      components.scheme == "https", components.host?.lowercased() == origin.host?.lowercased(),
      (components.port ?? 443) == (origin.port ?? 443), components.user == nil, components.password == nil,
      components.query == nil, components.fragment == nil,
      let authorization = request.source.authorization, authorization.hasPrefix("Bearer "),
      authorization.count > 7, authorization.rangeOfCharacter(from: .whitespacesAndNewlines, range: authorization.index(authorization.startIndex, offsetBy: 7)..<authorization.endIndex) == nil,
      let size = request.source.byteSize, size > 0, size <= VoiceStore.maxBytes,
      let hash = request.source.sha256, hash.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw VoiceFailure.invalid }
    let prefix = "/v1/couples/\(request.scope.coupleId)/discussions/\(request.scope.discussionId)/messages/"
    guard components.path.hasPrefix(prefix), components.path.hasSuffix("/audio") else { throw VoiceFailure.scope }
    let message = String(components.path.dropFirst(prefix.count).dropLast(6))
    guard UUID(uuidString: message) != nil else { throw VoiceFailure.scope }
    self.url = candidate; self.authorization = authorization; self.sha256 = hash; self.buffering = buffering
    super.init(size: size)
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil; configuration.httpCookieStorage = nil; configuration.httpShouldSetCookies = false
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData; configuration.timeoutIntervalForRequest = 8
    configuration.timeoutIntervalForResource = 12
    session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    lock.lock()
    guard active, let result, result.taskId == dataTask.taskIdentifier, let http = response as? HTTPURLResponse else {
      lock.unlock(); completionHandler(.cancel); return
    }
    result.response = http
    let valid = http.statusCode == 206 && response.mimeType == "audio/ogg" && response.expectedContentLength == result.length &&
      http.value(forHTTPHeaderField: "Content-Range") == "bytes \(result.start)-\(result.start + result.length - 1)/\(size)"
    if http.statusCode == 206 && !valid { result.protocolInvalid = true }
    lock.unlock()
    completionHandler(valid ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    lock.lock()
    guard active, let result, result.taskId == dataTask.taskIdentifier else {
      lock.unlock(); dataTask.cancel(); return
    }
    guard result.data.count <= result.length - data.count else {
      result.protocolInvalid = true; lock.unlock(); dataTask.cancel(); return
    }
    result.data.append(data); lock.unlock()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    guard let result, result.taskId == task.taskIdentifier else { lock.unlock(); return }
    result.error = error; lock.unlock(); result.finished.signal()
  }

  override func read(offset: Int, length: Int) throws -> Data {
    guard offset >= 0, length > 0, length <= VoiceStore.chunkBytes, offset <= size - length else { throw VoiceFailure.invalid }
    var output = Data(); var position = offset
    while position < offset + length {
      let start = position / 32768 * 32768
      lock.lock(); let found = cache[start]; let isActive = active; lock.unlock()
      guard isActive else { throw VoiceFailure.revoked }
      let block = try found ?? fetch(start: start, length: min(32768, size - start))
      let local = position - start
      let count = min(offset + length - position, block.count - local)
      guard count > 0 else { throw VoiceFailure.invalid }
      output.append(block.subdata(in: local..<(local + count))); position += count
    }
    return output
  }

  private func fetch(start: Int, length: Int) throws -> Data {
    for attempt in 0..<3 {
      lock.lock(); let active = self.active; let authorization = self.authorization; lock.unlock()
      guard active else { throw VoiceFailure.revoked }
      var request = URLRequest(url: url)
      request.setValue(authorization, forHTTPHeaderField: "Authorization")
      request.setValue("bytes=\(start)-\(start + length - 1)", forHTTPHeaderField: "Range")
      request.setValue("audio/ogg", forHTTPHeaderField: "Accept")
      request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
      request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
      let task = session.dataTask(with: request)
      let result = VoiceHTTPResult(start: start, length: length, taskId: task.taskIdentifier)
      lock.lock(); self.task = task; self.result = result; let stillActive = self.active; lock.unlock()
      guard stillActive else { throw VoiceFailure.revoked }
      task.resume()
      if result.finished.wait(timeout: .now() + 13) == .timedOut {
        task.cancel()
        lock.lock(); self.task = nil; self.result = nil; lock.unlock()
        buffering()
        if attempt < 2 { Thread.sleep(forTimeInterval: attempt == 0 ? 0.25 : 0.75) }
        continue
      }
      lock.lock(); self.task = nil; self.result = nil; let keep = self.active; lock.unlock()
      guard keep else { throw VoiceFailure.revoked }
      if let response = result.response {
        if response.statusCode == 401 { throw VoiceFailure.auth }
        if [403, 404, 410].contains(response.statusCode) { throw VoiceFailure.revoked }
        if response.statusCode == 206 {
          let data = result.data
          guard !result.protocolInvalid,
            response.value(forHTTPHeaderField: "Content-Range") == "bytes \(start)-\(start + length - 1)/\(size)",
            response.mimeType == "audio/ogg" else { throw VoiceFailure.invalid }
          if let etag = response.value(forHTTPHeaderField: "ETag"), etag != "\"\(sha256)\"" { throw VoiceFailure.invalid }
          if result.error != nil || data.count < length {
            buffering()
            if attempt < 2 { Thread.sleep(forTimeInterval: attempt == 0 ? 0.25 : 0.75) }
            continue
          }
          guard data.count == length else { throw VoiceFailure.invalid }
          lock.lock()
          guard self.active else { lock.unlock(); throw VoiceFailure.revoked }
          cache[start] = data; cacheOrder.removeAll { $0 == start }; cacheOrder.append(start)
          while cacheOrder.count > 2 { cache.removeValue(forKey: cacheOrder.removeFirst()) }
          lock.unlock()
          return data
        }
        if response.statusCode < 500 && response.statusCode != 429 { throw VoiceFailure.invalid }
      }
      buffering()
      if attempt < 2 { Thread.sleep(forTimeInterval: attempt == 0 ? 0.25 : 0.75) }
    }
    throw VoiceFailure.network
  }

  override func cancel() {
    lock.lock(); active = false; authorization = ""; cache.removeAll(); cacheOrder.removeAll(); let task = self.task; lock.unlock()
    task?.cancel(); session.invalidateAndCancel()
  }
}

final class VoicePlayback {
  let request: VoicePlaybackRequest
  private let engine = AVAudioEngine()
  private let node = AVAudioPlayerNode()
  private let audioSessionId = UUID().uuidString
  private let worker = DispatchQueue(label: "com.merh.unsaid.voice.playback", qos: .userInitiated)
  private let condition = NSCondition()
  private let capacity = DispatchSemaphore(value: 3)
  private let event: ([String: Any]) -> Void
  private let interactive: () -> Bool
  private var source: VoiceByteSource!
  private var active = true
  private var paused = false
  private var waitingForResume = false
  private var generation = 0
  private var seek: Int64?
  private var position: Int64 = 0
  private var duration: Int64 = 0
  private var pending = 0

  var isActive: Bool {
    condition.lock()
    defer { condition.unlock() }
    return active
  }

  init(request: VoicePlaybackRequest, store: VoiceStore, interactive: @escaping () -> Bool = { true }, event: @escaping ([String: Any]) -> Void) throws {
    self.interactive = interactive
    self.request = request; self.event = event
    try request.scope.validate(); guard UUID(uuidString: request.playbackId) != nil else { throw VoiceFailure.invalid }
    if request.source.type == "local", let token = request.source.token { source = try VoiceLocalSource(store: store, scope: request.scope, token: token) }
    else if request.source.type == "remote" { source = try VoiceRemoteSource(request: request, buffering: { [weak self] in self?.emit("buffering") }) }
    else { throw VoiceFailure.invalid }
    guard interactive() else { source.cancel(); throw VoiceFailure.playback }
    try VoiceAudioSession.activate(owner: audioSessionId, recording: false)
    let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!
    engine.attach(node); engine.connect(node, to: engine.mainMixerNode, format: format)
    do { engine.prepare(); guard interactive() else { throw VoiceFailure.playback }; try engine.start(); node.play() }
    catch { source.cancel(); VoiceAudioSession.deactivate(owner: audioSessionId); throw VoiceFailure.playback }
    emit("loading")
    worker.async { [weak self] in self?.run() }
  }

  private func emit(_ phase: String, needsAuth: Bool = false, error: String? = nil) {
    condition.lock(); let valid = active; let position = self.position; let duration = self.duration; condition.unlock()
    guard valid else { return }
    var body: [String: Any] = ["playbackId": request.playbackId, "phase": phase, "positionMs": position, "durationMs": duration, "needsAuth": needsAuth]
    if let error { body["error"] = error }
    event(body)
  }

  private func run() {
    while true {
      condition.lock()
      while active && (paused || waitingForResume) { condition.wait() }
      let keep = active; condition.unlock()
      guard keep, interactive() else { stop(); return }
      source.failure = nil
      let decoder = uv_decoder_create(Unmanaged.passUnretained(source).toOpaque(), { context, offset, bytes, length in
        guard let context, let bytes else { return -1 }
        let source = Unmanaged<VoiceByteSource>.fromOpaque(context).takeUnretainedValue()
        do {
          let data = try source.read(offset: Int(offset), length: Int(length))
          data.copyBytes(to: bytes, count: data.count); return Int32(data.count)
        } catch { source.failure = error as? VoiceFailure ?? .invalid; return -1 }
      }, Int64(source.size))
      guard let decoder else { if recover(source.failure ?? .invalid) { continue }; return }
      condition.lock(); duration = uv_decoder_duration_ms(decoder); let resume = seek ?? position; seek = nil; condition.unlock()
      if resume > 0 && uv_decoder_seek_ms(decoder, resume) != 0 { uv_decoder_destroy(decoder); if recover(source.failure ?? .invalid) { continue }; return }
      let problem = decode(decoder)
      uv_decoder_destroy(decoder)
      if let problem { if recover(problem) { continue }; return }
      return
    }
  }

  private func decode(_ decoder: OpaquePointer) -> VoiceFailure? {
    var pcm = [Int16](repeating: 0, count: 5760)
    while true {
      condition.lock()
      while active && paused { condition.wait() }
      let keep = active; let seek = self.seek; self.seek = nil; let generation = self.generation; condition.unlock()
      guard keep, interactive() else { stop(); return nil }
      if let seek {
        node.stop()
        condition.lock(); let play = active && !paused && !waitingForResume; condition.unlock()
        if play && interactive() { node.play() }
        if uv_decoder_seek_ms(decoder, seek) != 0 { return source.failure ?? .invalid }
      }
      if capacity.wait(timeout: .now() + 0.2) == .timedOut { continue }
      let count = uv_decoder_read(decoder, &pcm, Int32(pcm.count))
      if count <= 0 {
        capacity.signal()
        if count < 0 { return source.failure ?? .invalid }
        condition.lock()
        while active && pending > 0 && self.seek == nil { _ = condition.wait(until: Date().addingTimeInterval(0.2)) }
        let seeking = self.seek != nil; let done = active; condition.unlock()
        if seeking { continue }
        if done { emit("finished"); stop() }
        return nil
      }
      let end = uv_decoder_position_ms(decoder)
      let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count))!
      buffer.frameLength = AVAudioFrameCount(count)
      for index in 0..<Int(count) { buffer.floatChannelData![0][index] = Float(pcm[index]) / 32768 }
      condition.lock()
      guard active, generation == self.generation, interactive() else { condition.unlock(); capacity.signal(); continue }
      pending += 1
      node.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
        guard let self else { return }
        self.condition.lock(); self.pending -= 1
        if generation == self.generation { self.position = end }
        let playing = self.active && !self.paused && !self.waitingForResume
        self.condition.broadcast(); self.condition.unlock(); self.capacity.signal()
        if playing { self.emit("playing") }
      }
      condition.unlock()
    }
  }

  private func recover(_ error: VoiceFailure) -> Bool {
    condition.lock(); let valid = active
    if error == .network || error == .auth { waitingForResume = true; generation += 1 }
    condition.unlock()
    guard valid else { return false }
    if error == .network || error == .auth { node.stop() }
    if error == .network { emit("buffering"); return true }
    if error == .auth { emit("paused", needsAuth: true); return true }
    emit("stopped", error: error == .revoked ? "VOICE_ACCESS_REVOKED" : "VOICE_PLAYBACK_UNAVAILABLE")
    stop(); return false
  }

  func pause() { condition.lock(); paused = true; condition.unlock(); node.pause(); emit("paused") }
  func resume() { guard interactive() else { return }; condition.lock(); paused = false; waitingForResume = false; condition.broadcast(); condition.unlock(); node.play(); emit("playing") }
  func seek(to milliseconds: Int64) throws {
    guard milliseconds >= 0, milliseconds <= 900000 else { throw VoiceFailure.invalid }
    node.pause()
    condition.lock(); generation += 1; seek = milliseconds; position = milliseconds
    condition.broadcast(); condition.unlock()
    emit(paused ? "paused" : "buffering")
  }
  func stop() {
    condition.lock()
    guard active else { condition.unlock(); return }
    active = false; generation += 1; condition.broadcast(); condition.unlock()
    node.stop(); engine.stop()
    source.cancel(); VoiceAudioSession.deactivate(owner: audioSessionId)
  }
  deinit { source?.cancel(); engine.stop(); VoiceAudioSession.deactivate(owner: audioSessionId) }
}
