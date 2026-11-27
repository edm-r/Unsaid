package com.merh.unsaid.protection

internal data class AuthenticationReceipt(val scope: String, val epoch: Int, val cycle: Int, val promptId: String) {
  fun asMap(): Map<String, Any> = mapOf("scope" to scope, "epoch" to epoch, "cycle" to cycle, "promptId" to promptId)
  fun matches(scope: String, epoch: Int, cycle: Int) = this.scope == scope && this.epoch == epoch && this.cycle == cycle
}
/** Accessed on the native main thread; no JS scheduling is part of its validity. */
internal class AuthenticationGrant {
  private var receipt: AuthenticationReceipt? = null
  fun revoke() { receipt = null }
  fun authorize(value: AuthenticationReceipt, scope: String, epoch: Int, cycle: Int): Boolean {
    if (!value.matches(scope, epoch, cycle)) return false
    receipt = value; return true
  }
  fun consume(promptId: String?, scope: String, epoch: Int, cycle: Int): Boolean {
    val value = receipt ?: return false
    if (value.promptId != promptId || !value.matches(scope, epoch, cycle)) return false
    receipt = null; return true
  }
}
