import CryptoKit
import Foundation

@main struct CryptoProof {
  static func main() throws {
    let key = SymmetricKey(size: .bits256)
    let bytes = Data((0..<65536).map { UInt8($0 % 251) })
    func aad(account: String = "a", operation: String = "o", index: Int = 0) -> Data {
      voiceRecordAAD(account: account, couple: "c", discussion: "d", operationId: operation, token: "t", index: index)
    }
    let ciphertext = try voiceSeal(bytes, key: key, aad: aad())
    precondition(ciphertext.count == bytes.count + 28)
    let decoded = try voiceOpen(ciphertext, key: key, aad: aad())
    let second = try voiceSeal(bytes, key: key, aad: aad())
    precondition(decoded == bytes)
    precondition(second != ciphertext)
    var rejected = 0
    for wrongAAD in [aad(account: "other"), aad(operation: "another"), aad(index: 1)] {
      do { _ = try voiceOpen(ciphertext, key: key, aad: wrongAAD) } catch { rejected += 1 }
    }
    do { _ = try voiceOpen(ciphertext, key: SymmetricKey(size: .bits256), aad: aad()) } catch { rejected += 1 }
    var damaged = ciphertext; damaged[20] ^= 1
    do { _ = try voiceOpen(damaged, key: key, aad: aad()) } catch { rejected += 1 }
    do { _ = try voiceOpen(Data(count: 27), key: key, aad: aad()) } catch { rejected += 1 }
    precondition(rejected == 6)
    let discarded = voiceDiscardScope(account: "account", couple: "couple", discussion: "discussion")
    precondition(discarded.count == 194)
    precondition(voiceDiscardMatches(discarded, account: "ACCOUNT", couple: nil, discussion: nil))
    precondition(voiceDiscardMatches(discarded, account: "account", couple: "couple", discussion: "discussion"))
    precondition(!voiceDiscardMatches(discarded, account: "other", couple: nil, discussion: nil))
    precondition(!voiceDiscardMatches(discarded, account: "account", couple: "other", discussion: nil))
    precondition(!voiceDiscardMatches(discarded, account: "account", couple: "couple", discussion: "other"))
    precondition(!voiceDiscardMatches(Data(), account: "account", couple: nil, discussion: nil))
    print("{\"passed\":true,\"cipher\":\"AES-256-GCM\",\"recordBytes\":65536,\"nonceBytes\":12,\"tagBytes\":16,\"scopeOperationIndexTamperWrongKeyRejected\":true,\"freshNonces\":true,\"keychainOrDeviceNotTested\":true}")
  }
}
