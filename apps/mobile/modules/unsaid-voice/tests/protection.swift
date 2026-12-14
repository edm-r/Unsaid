import Foundation

/// Exercises the production policy, not a replacement storage implementation.
func voiceProtectionPolicyProof() -> [String: Bool] {
  precondition(voiceHasRequiredFileProtection(FileProtectionType.complete))
  for invalid: Any in [FileProtectionType.none, FileProtectionType.completeUnlessOpen,
      FileProtectionType.completeUntilFirstUserAuthentication, "invalid", NSNumber(value: true), NSNull()] {
    precondition(!voiceHasRequiredFileProtection(invalid))
  }
  #if targetEnvironment(simulator)
  precondition(voiceHasRequiredFileProtection(nil))
  let simulator = true
  #else
  precondition(!voiceHasRequiredFileProtection(nil))
  let simulator = false
  #endif
  return ["passed": true, "simulatorTarget": simulator, "completeAccepted": true,
    "presentInvalidProtectionRejected": true, "missingAcceptedOnlyOnSimulator": true,
    "hardwareFileProtectionValidated": false]
}

#if !targetEnvironment(simulator)
@main struct ProtectionProof {
  static func main() throws {
    let result = voiceProtectionPolicyProof()
    print(String(decoding: try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]), as: UTF8.self))
  }
}
#endif
