import Foundation

@main struct AuthenticationGrantTests {
  static func main() {
    var checks = 0
    func verify(_ value: Bool) { precondition(value, "AUTHORIZATION_FENCE_FAILED"); checks += 1 }
    let receipt = AuthenticationReceipt(scope: "account-a:1", epoch: 4, cycle: 2, promptId: "prompt-a")
    var grant = AuthenticationGrant()
    verify(!grant.consume(promptId: receipt.promptId, scope: receipt.scope, epoch: 4, cycle: 2))
    verify(grant.authorize(receipt, scope: receipt.scope, epoch: 4, cycle: 2))
    verify(!grant.consume(promptId: "prompt-b", scope: receipt.scope, epoch: 4, cycle: 2))
    verify(!grant.consume(promptId: receipt.promptId, scope: "account-b:2", epoch: 4, cycle: 2))
    verify(!grant.consume(promptId: receipt.promptId, scope: receipt.scope, epoch: 5, cycle: 2))
    verify(!grant.consume(promptId: receipt.promptId, scope: receipt.scope, epoch: 4, cycle: 3))
    verify(grant.consume(promptId: receipt.promptId, scope: receipt.scope, epoch: 4, cycle: 2))
    verify(!grant.consume(promptId: receipt.promptId, scope: receipt.scope, epoch: 4, cycle: 2))
    verify(grant.authorize(receipt, scope: receipt.scope, epoch: 4, cycle: 2)); grant.revoke()
    verify(!grant.consume(promptId: receipt.promptId, scope: receipt.scope, epoch: 4, cycle: 2))
    verify(!grant.authorize(receipt, scope: "public:2", epoch: 4, cycle: 2))
    verify(!grant.authorize(receipt, scope: receipt.scope, epoch: 5, cycle: 2))
    verify(!grant.authorize(receipt, scope: receipt.scope, epoch: 4, cycle: 3))
    print("AuthenticationGrant: \(checks) checks passed (pure Swift; no UI/device claim)")
  }
}
