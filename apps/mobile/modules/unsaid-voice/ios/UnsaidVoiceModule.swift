import AVFAudio
import ExpoModulesCore
import Foundation
import UnsaidProtection

public final class UnsaidVoiceModule: Module {
  private let queue = DispatchQueue(label: "com.merh.unsaid.voice.storage", qos: .userInitiated)
  private var store: VoiceStore?
  private var capture: VoiceCapture?
  private var playback: VoicePlayback?
  private var completed: [String: VoiceDescriptor] = [:]
  private var interruption: NSObjectProtocol?
  private var routeChange: NSObjectProtocol?
  private var privacySeal: NSObjectProtocol?

  private func protected<T>(_ action: () throws -> T) throws -> T {
    do { return try action() }
    catch {
      let marker: String
      switch error as? VoiceFailure {
      case .permission: marker = "VOICE_PERMISSION_REQUIRED"
      case .interrupted: marker = "VOICE_CAPTURE_INTERRUPTED"
      case .empty: marker = "VOICE_EMPTY_RECORDING"
      case .storage: marker = "VOICE_LOCAL_STORAGE_FAILED"
      case .recovery: marker = "VOICE_DURABLE_RECOVERY_REQUIRED"
      case .scope: marker = "VOICE_INVALID_SCOPE"
      case .invalid: marker = "VOICE_INVALID_FILE"
      case .revoked: marker = "VOICE_ACCESS_REVOKED"
      case .playback: marker = "VOICE_PLAYBACK_UNAVAILABLE"
      default: marker = "VOICE_CAPTURE_UNAVAILABLE"
      }
      // Do not attach the original filesystem/network error as a cause.
      throw Exception(name: "UnsaidVoiceException", description: marker, code: marker)
    }
  }

  private func storage() throws -> VoiceStore {
    if let store { return store }
    do { let value = try VoiceStore(); store = value; return value }
    catch { throw VoiceFailure.storage }
  }

  private func permission() -> [String: Any] {
    let status = AVAudioSession.sharedInstance().recordPermission
    return ["status": status == .granted ? "granted" : status == .denied ? "denied" : "undetermined", "canAskAgain": status != .denied]
  }

  private func matches(_ scope: VoiceScope, _ partial: [String: String]) -> Bool {
    scope.accountId == partial["accountId"] && (partial["coupleId"] == nil || scope.coupleId == partial["coupleId"]) &&
      (partial["discussionId"] == nil || scope.discussionId == partial["discussionId"])
  }

  public func definition() -> ModuleDefinition {
    Name("UnsaidVoice")
    Events("onCapture", "onPlayback")
    Function("getInteractionEpoch") { UnsaidPrivacyCoordinator.shared.interactionEpoch }

    OnCreate {
      self.privacySeal = NotificationCenter.default.addObserver(forName: UnsaidPrivacyCoordinator.sealedNotification, object: nil, queue: nil) { [weak self = self] _ in
        self?.queue.async { [weak self = self] in self?.capture?.interrupt(); self?.playback?.stop(); self?.playback = nil }
      }
      self.interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self = self] notification in
        guard let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          type == AVAudioSession.InterruptionType.began.rawValue else { return }
        self?.queue.async { [weak self = self] in self?.capture?.interrupt(); self?.playback?.pause() }
      }
      self.routeChange = NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { [weak self = self] notification in
        guard let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
          reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
        // Removing headphones never resumes a private voice automatically on the speaker.
        self?.queue.async { [weak self = self] in self?.capture?.interrupt(); self?.playback?.pause() }
      }
    }
    OnAppEntersBackground {
      self.queue.async { [weak self = self] in self?.capture?.interrupt(); self?.playback?.stop(); self?.playback = nil }
    }
    OnDestroy {
      if let interruption = self.interruption { NotificationCenter.default.removeObserver(interruption) }
      if let routeChange = self.routeChange { NotificationCenter.default.removeObserver(routeChange) }
      if let privacySeal = self.privacySeal { NotificationCenter.default.removeObserver(privacySeal) }
      self.playback?.stop()
      let capture = self.capture
      self.queue.async { _ = try? capture?.finish(commit: false) }
    }

    AsyncFunction("getPermissionAsync") { self.permission() }.runOnQueue(.main)
    AsyncFunction("requestPermissionAsync") { (promise: Promise) in
      AVAudioSession.sharedInstance().requestRecordPermission { [weak self = self] _ in
        guard let self else { promise.reject("VOICE_CAPTURE_UNAVAILABLE", "VOICE_CAPTURE_UNAVAILABLE"); return }
        promise.resolve(self.permission())
      }
    }.runOnQueue(.main)

    AsyncFunction("startCaptureAsync") { (json: String, epoch: Int) in
      try self.protected {
        guard UnsaidPrivacyCoordinator.shared.canInteract, UnsaidPrivacyCoordinator.shared.interactionEpoch == epoch else { throw VoiceFailure.interrupted }
        let request = try voiceDecode(VoiceCaptureRequest.self, json)
        try request.scope.validate()
        guard UUID(uuidString: request.captureId) != nil, UUID(uuidString: request.operationId) != nil, self.capture == nil else { throw VoiceFailure.capture }
        self.playback?.stop(); self.playback = nil
        let capture = try VoiceCapture(request: request, store: self.storage(), queue: self.queue,
          interactive: { UnsaidPrivacyCoordinator.shared.canInteract && UnsaidPrivacyCoordinator.shared.interactionEpoch == epoch },
          event: { [weak self = self] body in self?.sendEvent("onCapture", body) }, onFinished: { [weak self = self] voice in
            guard let self else { return }
            if let voice { self.completed[request.captureId] = voice }
            if self.completed.count > 8, let oldest = self.completed.keys.first { self.completed.removeValue(forKey: oldest) }
            if self.capture?.request.captureId == request.captureId { self.capture = nil }
          })
        self.capture = capture
        do { try capture.start() }
        catch { _ = try? capture.finish(commit: false); self.capture = nil; throw error }
      }
    }.runOnQueue(queue)

    AsyncFunction("stopCaptureAsync") { (captureId: String, commit: Bool, epoch: Int) -> String? in
      try self.protected {
        if let capture = self.capture, capture.request.captureId == captureId {
          return try capture.finish(commit: commit && UnsaidPrivacyCoordinator.shared.canInteract && UnsaidPrivacyCoordinator.shared.interactionEpoch == epoch).map { try voiceJSON($0) }
        }
        return commit ? try self.completed[captureId].map { try voiceJSON($0) } : nil
      }
    }.runOnQueue(queue)

    AsyncFunction("readRangeAsync") { (json: String, token: String, offset: Int, length: Int) -> [String: Any] in
      try self.protected {
        let bytes = try self.storage().read(voiceDecode(VoiceScope.self, json), token, offset: offset, length: length)
        return ["base64": bytes.base64EncodedString(), "byteSize": bytes.count, "sha256": voiceSHA(bytes)]
      }
    }.runOnQueue(queue)

    AsyncFunction("removeAsync") { (json: String, token: String) in
      try self.protected {
        let scope = try voiceDecode(VoiceScope.self, json)
        if let player = self.playback, player.request.scope == scope, player.request.source.token == token { player.stop(); self.playback = nil }
        try self.storage().remove(scope, token, allowRevoked: true)
        self.completed = self.completed.filter { $0.value.token != token || $0.value.scope != scope }
      }
    }.runOnQueue(queue)

    AsyncFunction("removeAcknowledgedAsync") { (json: String, token: String) -> Bool in
      try self.protected {
        let scope = try voiceDecode(VoiceScope.self, json)
        try scope.validate()
        if let player = self.playback, player.isActive, player.request.scope == scope,
          player.request.source.type == "local", player.request.source.token == token { return false }
        try self.storage().remove(scope, token, allowRevoked: true)
        self.completed = self.completed.filter { $0.value.token != token || $0.value.scope != scope }
        return true
      }
    }.runOnQueue(queue)

    AsyncFunction("listDurableAsync") { (json: String) -> String in
      try self.protected { try voiceJSON(self.storage().list(voiceDecode([String: String].self, json))) }
    }.runOnQueue(queue)

    AsyncFunction("purgeScopeAsync") { (json: String) in
      try self.protected {
        let partial = try voiceDecode([String: String].self, json)
        guard let account = partial["accountId"], UUID(uuidString: account) != nil,
          partial["discussionId"] == nil || partial["coupleId"] != nil else { throw VoiceFailure.scope }
        if let capture = self.capture, self.matches(capture.request.scope, partial) { _ = try? capture.finish(commit: false); self.capture = nil }
        if let playback = self.playback, self.matches(playback.request.scope, partial) { playback.stop(); self.playback = nil }
        self.completed = self.completed.filter { !self.matches($0.value.scope, partial) }
        try self.storage().purge(partial)
      }
    }.runOnQueue(queue)

    AsyncFunction("playAsync") { (json: String, epoch: Int) in
      try self.protected {
        guard UnsaidPrivacyCoordinator.shared.canInteract, UnsaidPrivacyCoordinator.shared.interactionEpoch == epoch else { throw VoiceFailure.playback }
        guard self.capture == nil else { throw VoiceFailure.playback }
        self.playback?.stop(); self.playback = nil
        self.playback = try VoicePlayback(request: voiceDecode(VoicePlaybackRequest.self, json), store: self.storage(),
          interactive: { UnsaidPrivacyCoordinator.shared.canInteract && UnsaidPrivacyCoordinator.shared.interactionEpoch == epoch },
          event: { [weak self = self] body in self?.sendEvent("onPlayback", body) })
      }
    }.runOnQueue(queue)
    AsyncFunction("pauseAsync") { (id: String) in if self.playback?.request.playbackId == id { self.playback?.pause() } }.runOnQueue(queue)
    AsyncFunction("resumeAsync") { (id: String, epoch: Int) in if UnsaidPrivacyCoordinator.shared.canInteract, UnsaidPrivacyCoordinator.shared.interactionEpoch == epoch, self.playback?.request.playbackId == id { self.playback?.resume() } }.runOnQueue(queue)
    AsyncFunction("seekAsync") { (id: String, milliseconds: Double, epoch: Int) in
      try self.protected { guard UnsaidPrivacyCoordinator.shared.canInteract, UnsaidPrivacyCoordinator.shared.interactionEpoch == epoch else { throw VoiceFailure.playback }; if self.playback?.request.playbackId == id { try self.playback?.seek(to: Int64(milliseconds)) } }
    }.runOnQueue(queue)
    AsyncFunction("stopPlaybackAsync") { (id: String) in
      if self.playback?.request.playbackId == id { self.playback?.stop(); self.playback = nil }
    }.runOnQueue(queue)
  }
}
