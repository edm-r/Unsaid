package com.merh.unsaid.protection

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import java.util.UUID

/** Native OS dialogs only. A success is stamped before any promise crosses to JavaScript. */
internal class NativeAuthentication(private val appContext: AppContext) {
  private data class Pending(val id: String, val scope: String, val promise: Promise)
  private var pending: Pending? = null
  private var prompt: BiometricPrompt? = null
  private var credentialFallback = false
  private val credentialRequest = 17392
  private fun result(status: String) = mapOf("status" to status)
  fun cancel() {
    val previous = pending; pending = null
    prompt?.cancelAuthentication(); prompt = null; credentialFallback = false
    previous?.promise?.resolve(result("cancelled"))
  }
  fun authenticate(scope: String, promise: Promise) {
    val activity = appContext.currentActivity as? FragmentActivity
    if (pending != null || activity == null || ProtectionCoordinator.snapshot()["scope"] != scope) { promise.resolve(result("cancelled")); return }
    val keyguard = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    if (keyguard?.isDeviceSecure != true) { promise.resolve(result("unavailable")); return }
    val call = Pending(UUID.randomUUID().toString(), scope, promise)
    pending = call; credentialFallback = false
    if (Build.VERSION.SDK_INT < 30 && BiometricManager.from(activity).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) != BiometricManager.BIOMETRIC_SUCCESS) {
      credentials(activity, call); return
    }
    showPrompt(activity, call, false)
  }
  private fun showPrompt(activity: FragmentActivity, call: Pending, credentialOnly: Boolean) {
    if (pending !== call) return
    val callback = object: BiometricPrompt.AuthenticationCallback() {
      override fun onAuthenticationSucceeded(value: BiometricPrompt.AuthenticationResult) { complete(call, true, "failure") }
      override fun onAuthenticationError(code: Int, message: CharSequence) {
        if (pending !== call) return
        val unavailable = code in setOf(BiometricPrompt.ERROR_HW_NOT_PRESENT, BiometricPrompt.ERROR_HW_UNAVAILABLE, BiometricPrompt.ERROR_NO_BIOMETRICS, BiometricPrompt.ERROR_UNABLE_TO_PROCESS, BiometricPrompt.ERROR_NO_SPACE, BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT)
        if (!credentialFallback && ((Build.VERSION.SDK_INT < 30 && code == BiometricPrompt.ERROR_NEGATIVE_BUTTON) || unavailable)) { credentials(activity, call); return }
        val status = when (code) {
          BiometricPrompt.ERROR_CANCELED, BiometricPrompt.ERROR_NEGATIVE_BUTTON, BiometricPrompt.ERROR_USER_CANCELED -> "cancelled"
          BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL, BiometricPrompt.ERROR_HW_NOT_PRESENT, BiometricPrompt.ERROR_NO_BIOMETRICS -> "unavailable"
          else -> "failure"
        }
        complete(call, false, status)
      }
    }
    val authenticators = if (credentialOnly) BiometricManager.Authenticators.DEVICE_CREDENTIAL
      else if (Build.VERSION.SDK_INT >= 30) BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
      else BiometricManager.Authenticators.BIOMETRIC_WEAK
    try {
      val info = BiometricPrompt.PromptInfo.Builder().setTitle("Vérifie ton identité")
        .setDescription("Pour accéder à ton espace Unsaid.").setAllowedAuthenticators(authenticators)
      if (Build.VERSION.SDK_INT < 30 && !credentialOnly) info.setNegativeButtonText("Utiliser le code du téléphone")
      prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
      prompt!!.authenticate(info.build())
    } catch (_: Exception) { complete(call, false, "failure") }
  }
  @Suppress("DEPRECATION")
  private fun credentials(activity: FragmentActivity, call: Pending) {
    if (pending !== call) return
    credentialFallback = true
    if (Build.VERSION.SDK_INT >= 30) { showPrompt(activity, call, true); return }
    try {
      val manager = activity.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
      val intent = manager.createConfirmDeviceCredentialIntent("Vérifie ton identité", "Pour accéder à ton espace Unsaid.")
      if (intent == null) { complete(call, false, "unavailable"); return }
      intent.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION)
      activity.startActivityForResult(intent, credentialRequest)
    } catch (_: Exception) { complete(call, false, "failure") }
  }
  private fun complete(call: Pending, success: Boolean, failure: String) {
    if (pending !== call) return
    // Callback executor and onActivityResult both execute on Android's main thread.
    val receipt = ProtectionCoordinator.stamp(call.id)
    pending = null; prompt = null; credentialFallback = false
    if (success && receipt.scope == call.scope && ProtectionCoordinator.authorize(receipt)) {
      call.promise.resolve(mapOf("status" to "success", "receipt" to receipt.asMap()))
    } else call.promise.resolve(result(if (success) "cancelled" else failure))
  }
  @Suppress("DEPRECATION")
  fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode == credentialRequest) { pending?.let { complete(it, resultCode == Activity.RESULT_OK, "cancelled") }; return }
    // AndroidX's device-credential Activity result must reach its own retained fragment.
    (activity as? FragmentActivity)?.supportFragmentManager?.findFragmentByTag("androidx.biometric.BiometricFragment")
      ?.onActivityResult(requestCode and 0xffff, resultCode, data)
  }
}
