package com.merh.unsaid.protection

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Picture
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import com.caverock.androidsvg.SVG
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.views.ExpoView
import java.util.Collections
import java.util.WeakHashMap
import java.util.concurrent.CopyOnWriteArraySet

object ProtectionCoordinator {
  @Volatile var canInteract = false; private set
  private var scope = ""
  @Volatile var interactionEpoch = 0; private set
  private var cycle = 0
  private var active = false
  private var requiresAuthentication = true
  private var policyEnabled = true
  private val authorization = AuthenticationGrant()
  private var safeEpoch = -1
  private val surfaces = Collections.newSetFromMap(WeakHashMap<UnsaidPrivacyView, Boolean>())
  private val sealListeners = CopyOnWriteArraySet<() -> Unit>()
  var changed: ((Map<String, Any>) -> Unit)? = null
  fun observeSeal(listener: () -> Unit): () -> Unit { sealListeners.add(listener); return { sealListeners.remove(listener) } }
  fun snapshot(): Map<String, Any> = mapOf("scope" to scope, "epoch" to interactionEpoch, "cycle" to cycle, "active" to (active && anyWindowFocused()), "open" to canInteract, "requiresAuthentication" to requiresAuthentication)
  fun anyWindowFocused(): Boolean = surfaces.any { it.isAttachedToWindow && it.hasWindowFocus() }
  fun attach(view: UnsaidPrivacyView) { surfaces.add(view); view.applyPrivacy(!canInteract || !view.presentationOpen || view.scopeToken.isNullOrEmpty() || view.scopeToken != scope) }
  fun tag(view: UnsaidPrivacyView, value: String) {
    view.scopeToken = value
    if (scope != value) seal(false)
    view.applyPrivacy(!canInteract || !view.presentationOpen || value.isEmpty() || value != scope)
  }
  fun requestPresentation(view: UnsaidPrivacyView, value: Boolean) { view.presentationOpen = value; attach(view) }
  fun configure(value: String, foreground: Boolean): Map<String, Any> {
    scope = value; cycle++; policyEnabled = true; requiresAuthentication = true; seal(false)
    active = foreground && anyWindowFocused(); return snapshot()
  }
  fun seal(authenticationRequired: Boolean): Map<String, Any> {
    if (authenticationRequired) { cycle++; requiresAuthentication = policyEnabled }
    canInteract = false; interactionEpoch++; safeEpoch = -1; authorization.revoke()
    surfaces.toList().forEach { it.applyPrivacy(true) }
    sealListeners.forEach { it() }
    changed?.invoke(snapshot()); return snapshot()
  }
  fun inactive() { active = false; seal(false) }
  fun windowFocusLost() {
    if (anyWindowFocused()) return
    if (canInteract) inactive()
    else if (active) {
      // A sealed OS prompt can finish before our Dialog regains focus. Publish
      // readiness without changing the epoch or revoking its fresh receipt.
      active = false; changed?.invoke(snapshot())
    }
  }
  fun background() { active = false; seal(true) }
  fun foreground() { active = anyWindowFocused(); changed?.invoke(snapshot()) }
  fun setPolicy(value: String, enabled: Boolean) { if (scope == value) { policyEnabled = enabled; requiresAuthentication = enabled && !canInteract } }
  internal fun stamp(promptId: String) = AuthenticationReceipt(scope, interactionEpoch, cycle, promptId)
  internal fun authorize(receipt: AuthenticationReceipt): Boolean {
    return authorization.authorize(receipt, scope, interactionEpoch, cycle)
  }
  fun acknowledge(value: String, expected: Int): Boolean {
    if (scope != value || interactionEpoch != expected || !active) return false
    safeEpoch = interactionEpoch; return true
  }
  fun reveal(value: String, expected: Int, promptId: String?): Boolean {
    if (scope != value || interactionEpoch != expected || safeEpoch != interactionEpoch || !active || !anyWindowFocused()) return false
    if (requiresAuthentication || promptId != null) {
      if (!authorization.consume(promptId, scope, interactionEpoch, cycle)) return false
    }
    authorization.revoke()
    requiresAuthentication = false; canInteract = true
    surfaces.toList().forEach { it.applyPrivacy(!it.presentationOpen || it.scopeToken.isNullOrEmpty() || it.scopeToken != scope) }; return true
  }
}

class UnsaidPrivacyView(context: Context, appContext: AppContext): ExpoView(context, appContext) {
  var scopeToken: String? = null
  var presentationOpen = false
  private var sealed = true
  var publicCover = false
    set(value) { if (field != value) { field = value; invalidate() } }
  private var privacyBackgroundColor = Color.rgb(245, 242, 242)
  private var privacyAccentColor = Color.rgb(217, 26, 98)
  private var coverTopInset = 0f
  private var coverBottomInset = 0f
  private var publicCoverUnavailable = false
  private val coverTint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    colorFilter = PorterDuffColorFilter(privacyAccentColor, PorterDuff.Mode.SRC_IN)
  }
  private val coverPicture: Picture? by lazy {
    try {
      SVG.getFromAsset(context.assets, "unsaid-protection/icon-protection-lock.svg").renderToPicture()
    } catch (_: Exception) { publicCoverFailed(); null }
  }
  fun setPrivacyBackgroundColor(value: String?) {
    opaqueColor(value)?.let { if (privacyBackgroundColor != it) { privacyBackgroundColor = it; invalidate() } }
  }
  fun setPrivacyAccentColor(value: String?) {
    opaqueColor(value)?.let {
      if (privacyAccentColor != it) {
        privacyAccentColor = it
        coverTint.colorFilter = PorterDuffColorFilter(it, PorterDuff.Mode.SRC_IN)
        invalidate()
      }
    }
  }
  fun setCoverTopInset(value: Double) { coverTopInset = validInset(value); invalidate() }
  fun setCoverBottomInset(value: Double) { coverBottomInset = validInset(value); invalidate() }
  private fun opaqueColor(value: String?): Int? = try {
    value?.let { Color.parseColor(it) }?.takeIf { Color.alpha(it) == 255 }
  } catch (_: IllegalArgumentException) { null }
  private fun validInset(value: Double): Float = value.toFloat().takeIf { value.isFinite() && it.isFinite() && it >= 0f } ?: 0f
  private fun publicCoverFailed() {
    if (!publicCoverUnavailable) Log.w("UnsaidProtection", "PUBLIC_COVER_ASSET_UNAVAILABLE")
    publicCoverUnavailable = true
  }
  private fun drawPublicCover(canvas: Canvas) {
    if (publicCoverUnavailable || width <= 0 || height <= 0) return
    val density = resources.displayMetrics.density
    val top = (coverTopInset * density).coerceIn(0f, height.toFloat())
    val bottom = (coverBottomInset * density).coerceIn(0f, height - top)
    val availableHeight = height - top - bottom
    if (availableHeight <= 0f) return
    val scale = minOf(1f, width / (48f * density), availableHeight / (48f * density))
    val slot = 48f * density * scale
    val centerX = width / 2f
    // Match the public LockScreen's 48 + 20 + 36 + 20 + 56 dp centered block.
    val centerY = if (availableHeight <= slot) top + availableHeight / 2f
      else (top + availableHeight / 2f - 66f * density * scale)
        .coerceIn(top + slot / 2f, height - bottom - slot / 2f)
    val iconWidth = 40.8f * density * scale
    val iconHeight = 44.8f * density * scale
    val bounds = RectF(centerX - iconWidth / 2f, centerY - iconHeight / 2f,
      centerX + iconWidth / 2f, centerY + iconHeight / 2f)
    val picture = coverPicture ?: return
    val checkpoint = canvas.save()
    try {
      canvas.clipRect(0f, top, width.toFloat(), height - bottom)
      canvas.saveLayer(bounds, coverTint)
      canvas.drawPicture(picture, bounds)
    } catch (_: Exception) { publicCoverFailed() }
    finally { canvas.restoreToCount(checkpoint) }
  }
  // Focus transfer into another Unsaid Dialog isn't an external interruption.
  private val windowFocus = ViewTreeObserver.OnWindowFocusChangeListener { hasFocus ->
    if (!hasFocus) {
      applyPrivacy(true)
      post {
        ProtectionCoordinator.windowFocusLost()
        if (ProtectionCoordinator.canInteract) ProtectionCoordinator.attach(this)
      }
    } else if (ProtectionCoordinator.canInteract) ProtectionCoordinator.attach(this)
    else ProtectionCoordinator.foreground()
  }
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    appContext.currentActivity?.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    ProtectionCoordinator.attach(this)
    viewTreeObserver.addOnWindowFocusChangeListener(windowFocus)
    if (hasWindowFocus()) ProtectionCoordinator.foreground()
  }
  override fun onDetachedFromWindow() {
    if (viewTreeObserver.isAlive) viewTreeObserver.removeOnWindowFocusChangeListener(windowFocus)
    super.onDetachedFromWindow()
  }
  fun applyPrivacy(value: Boolean) {
    sealed = value
    importantForAccessibility = if (value) View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    if (value) {
      clearFocus()
      (context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(windowToken, 0)
    }
    invalidate()
  }
  override fun dispatchDraw(canvas: Canvas) {
    if (!sealed) { super.dispatchDraw(canvas); return }
    canvas.drawColor(privacyBackgroundColor)
    if (publicCover) drawPublicCover(canvas)
  }
  override fun onInterceptTouchEvent(event: MotionEvent): Boolean = sealed || super.onInterceptTouchEvent(event)
  override fun onTouchEvent(event: MotionEvent): Boolean = sealed || super.onTouchEvent(event)
}

class UnsaidProtectionModule: Module() {
  private var foreground = false
  private val authentication by lazy { NativeAuthentication(appContext) }
  override fun definition() = ModuleDefinition {
    Name("UnsaidProtection")
    Events("onPrivacy")
    OnCreate { ProtectionCoordinator.changed = { sendEvent("onPrivacy", it) } }
    OnDestroy { ProtectionCoordinator.changed = null; Handler(Looper.getMainLooper()).post { authentication.cancel(); ProtectionCoordinator.seal(true) } }
    OnActivityEntersBackground { foreground = false; ProtectionCoordinator.background() }
    OnActivityEntersForeground { foreground = true; ProtectionCoordinator.foreground() }
    AsyncFunction("configureAsync") { scope: String -> authentication.cancel(); ProtectionCoordinator.configure(scope, foreground || appContext.currentActivity?.hasWindowFocus() == true) }.runOnQueue(Queues.MAIN)
    AsyncFunction("setPolicyAsync") { scope: String, enabled: Boolean -> ProtectionCoordinator.setPolicy(scope, enabled) }.runOnQueue(Queues.MAIN)
    AsyncFunction("authenticateAsync") { scope: String, promise: expo.modules.kotlin.Promise -> authentication.authenticate(scope, promise) }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancelAuthenticationAsync") { authentication.cancel() }.runOnQueue(Queues.MAIN)
    OnActivityResult { activity, (requestCode, resultCode, data) -> authentication.onActivityResult(activity, requestCode, resultCode, data) }
    AsyncFunction("sealAsync") { scope: String, required: Boolean -> if (ProtectionCoordinator.snapshot()["scope"] == scope) ProtectionCoordinator.seal(required) else ProtectionCoordinator.snapshot() }.runOnQueue(Queues.MAIN)
    AsyncFunction("snapshotAsync") { ProtectionCoordinator.snapshot() }.runOnQueue(Queues.MAIN)
    AsyncFunction("acknowledgeSafeFrameAsync") { scope: String, epoch: Int -> ProtectionCoordinator.acknowledge(scope, epoch) }.runOnQueue(Queues.MAIN)
    AsyncFunction("revealAsync") { scope: String, epoch: Int, promptId: String? -> ProtectionCoordinator.reveal(scope, epoch, promptId) }.runOnQueue(Queues.MAIN)
    View(UnsaidPrivacyView::class) {
      Prop("scopeToken") { view: UnsaidPrivacyView, value: String -> ProtectionCoordinator.tag(view, value) }
      Prop("presentationOpen") { view: UnsaidPrivacyView, value: Boolean -> ProtectionCoordinator.requestPresentation(view, value) }
      Prop("publicCover") { view: UnsaidPrivacyView, value: Boolean -> view.publicCover = value }
      Prop("privacyBackgroundColor") { view: UnsaidPrivacyView, value: String? -> view.setPrivacyBackgroundColor(value) }
      Prop("privacyAccentColor") { view: UnsaidPrivacyView, value: String? -> view.setPrivacyAccentColor(value) }
      Prop("coverTopInset") { view: UnsaidPrivacyView, value: Double -> view.setCoverTopInset(value) }
      Prop("coverBottomInset") { view: UnsaidPrivacyView, value: Double -> view.setCoverBottomInset(value) }
      GroupView {
        AddChildView { parent: UnsaidPrivacyView, child: View, index: Int -> parent.addView(child, index) }
        GetChildCount { parent: UnsaidPrivacyView -> parent.childCount }
        GetChildViewAt { parent: UnsaidPrivacyView, index: Int -> parent.getChildAt(index) }
        RemoveChildViewAt { parent: UnsaidPrivacyView, index: Int -> parent.removeViewAt(index) }
      }
    }
  }
}
