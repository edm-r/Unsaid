package com.merh.unsaid.protection

fun main() {
  var checks = 0
  fun verify(value: Boolean) { check(value) { "AUTHORIZATION_FENCE_FAILED" }; checks++ }
  val receipt = AuthenticationReceipt("account-a:1", 4, 2, "prompt-a")
  val grant = AuthenticationGrant()
  verify(!grant.consume(receipt.promptId, receipt.scope, 4, 2))
  verify(grant.authorize(receipt, receipt.scope, 4, 2))
  verify(!grant.consume("prompt-b", receipt.scope, 4, 2))
  verify(!grant.consume(receipt.promptId, "account-b:2", 4, 2))
  verify(!grant.consume(receipt.promptId, receipt.scope, 5, 2))
  verify(!grant.consume(receipt.promptId, receipt.scope, 4, 3))
  verify(grant.consume(receipt.promptId, receipt.scope, 4, 2))
  verify(!grant.consume(receipt.promptId, receipt.scope, 4, 2))
  verify(grant.authorize(receipt, receipt.scope, 4, 2)); grant.revoke()
  verify(!grant.consume(receipt.promptId, receipt.scope, 4, 2))
  verify(!grant.authorize(receipt, "public:2", 4, 2))
  verify(!grant.authorize(receipt, receipt.scope, 5, 2))
  verify(!grant.authorize(receipt, receipt.scope, 4, 3))
  println("AuthenticationGrant: $checks checks passed (pure Kotlin; no UI/device claim)")
}
