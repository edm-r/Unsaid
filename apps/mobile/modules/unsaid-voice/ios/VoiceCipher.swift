import CryptoKit
import Foundation

enum VoiceFailure: Error, Equatable { case permission, capture, interrupted, empty, storage, recovery, scope, invalid, revoked, playback, network, auth }

func voiceRecordAAD(account: String, couple: String, discussion: String, operationId: String, token: String, index: Int) -> Data {
  Data(["voice-record-v1", account, couple, discussion, operationId, token, String(index)].joined(separator: "|").utf8)
}

func voiceDiscardScope(account: String, couple: String, discussion: String) -> Data {
  Data([account, couple, discussion].map { value in
    SHA256.hash(data: Data(value.lowercased().utf8)).map { String(format: "%02x", $0) }.joined()
  }.joined(separator: "|").utf8)
}

func voiceDiscardMatches(_ data: Data, account: String, couple: String?, discussion: String?) -> Bool {
  guard let text = String(data: data, encoding: .utf8) else { return false }
  let hashes = text.components(separatedBy: "|")
  guard hashes.count == 3, hashes.allSatisfy({ $0.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil }) else { return false }
  func hash(_ value: String) -> String { SHA256.hash(data: Data(value.lowercased().utf8)).map { String(format: "%02x", $0) }.joined() }
  return hashes[0] == hash(account) && (couple == nil || hashes[1] == hash(couple!)) && (discussion == nil || hashes[2] == hash(discussion!))
}

/// Combined representation contains a fresh 96-bit nonce and the 128-bit authentication tag.
/// Scope, operation UUID and record index are authenticated independently of encrypted metadata.
func voiceSeal(_ bytes: Data, key: SymmetricKey, aad: Data) throws -> Data {
  guard bytes.count <= 5 * 1024 * 1024 else { throw VoiceFailure.invalid }
  guard let combined = try AES.GCM.seal(bytes, using: key, authenticating: aad).combined else { throw VoiceFailure.storage }
  return combined
}

func voiceOpen(_ sealed: Data, key: SymmetricKey, aad: Data) throws -> Data {
  guard sealed.count >= 28, sealed.count <= 5 * 1024 * 1024 + 28 else { throw VoiceFailure.invalid }
  return try AES.GCM.open(AES.GCM.SealedBox(combined: sealed), using: key, authenticating: aad)
}
