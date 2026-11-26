import Foundation

struct AuthenticationReceipt: Equatable {
  let scope: String
  let epoch: Int
  let cycle: Int
  let promptId: String
  var dictionary: [String: Any] { ["scope": scope, "epoch": epoch, "cycle": cycle, "promptId": promptId] }
  func matches(scope: String, epoch: Int, cycle: Int) -> Bool { self.scope == scope && self.epoch == epoch && self.cycle == cycle }
}

/// Mutations are serialized by the native coordinator's state lock, never by JavaScript.
struct AuthenticationGrant {
  private var receipt: AuthenticationReceipt?
  mutating func revoke() { receipt = nil }
  mutating func authorize(_ value: AuthenticationReceipt, scope: String, epoch: Int, cycle: Int) -> Bool {
    guard value.matches(scope: scope, epoch: epoch, cycle: cycle) else { return false }
    receipt = value; return true
  }
  mutating func consume(promptId: String?, scope: String, epoch: Int, cycle: Int) -> Bool {
    guard let value = receipt, value.promptId == promptId, value.matches(scope: scope, epoch: epoch, cycle: cycle) else { return false }
    receipt = nil; return true
  }
}
