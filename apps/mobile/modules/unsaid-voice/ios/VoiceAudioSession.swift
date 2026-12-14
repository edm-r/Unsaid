import AVFAudio
import Foundation

/// A late completion from an old player must not deactivate a newer capture/player session.
enum VoiceAudioSession {
  private static let lock = NSLock()
  private static var owner: String?

  static func activate(owner id: String, recording: Bool) throws {
    lock.lock(); defer { lock.unlock() }
    let session = AVAudioSession.sharedInstance()
    if recording { try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP]) }
    else { try session.setCategory(.playback, mode: .spokenAudio) }
    try session.setActive(true)
    owner = id
  }

  static func deactivate(owner id: String) {
    lock.lock(); defer { lock.unlock() }
    guard owner == id else { return }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    owner = nil
  }
}
