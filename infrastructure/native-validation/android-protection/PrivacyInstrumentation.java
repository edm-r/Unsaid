package com.merh.unsaid.protection.harness;

import android.app.Activity;
import android.app.Application;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityNodeInfo;
import java.lang.reflect.Field;
import java.security.MessageDigest;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Test APK only. Never linked into the application or allowed to enter credentials. */
public final class PrivacyInstrumentation extends Instrumentation {
  private static final String TARGET = "com.merh.unsaid";
  private static final String CERT = "56241e908758432ee13d954a7a34bd69980b0047079a96e8c80b4fa66d1ac628";
  private final CountDownLatch release = new CountDownLatch(1), entered = new CountDownLatch(1), exited = new CountDownLatch(1);
  private Bundle args;
  private String runId, phase = "initializing";
  private volatile Activity activity;
  private volatile boolean jsThreadVerified;
  private volatile long jsEnteredNs, jsExitedNs;
  private Application application;
  private final Application.ActivityLifecycleCallbacks callbacks = new Application.ActivityLifecycleCallbacks() {
    public void onActivityResumed(Activity a) { activity = a; }
    public void onActivityCreated(Activity a, Bundle b) {}
    public void onActivityStarted(Activity a) {}
    public void onActivityPaused(Activity a) {}
    public void onActivityStopped(Activity a) {}
    public void onActivitySaveInstanceState(Activity a, Bundle b) {}
    public void onActivityDestroyed(Activity a) { if (activity == a) activity = null; }
  };

  @Override public void onCreate(Bundle arguments) { super.onCreate(arguments); args = arguments; start(); }

  @Override public void onStart() {
    Bundle result = new Bundle(); boolean passed = false, posted = false;
    try {
      runId = UUID.fromString(args.getString("runId", "")).toString();
      String mode = args.getString("mode", "snapshot");
      require(mode.equals("snapshot") || mode.equals("stall"));
      require(TARGET.equals(getTargetContext().getPackageName()));
      require((getTargetContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0);
      verifySigner(TARGET); verifySigner(getContext().getPackageName());
      application = (Application) getTargetContext().getApplicationContext();
      main(() -> { application.registerActivityLifecycleCallbacks(callbacks); return null; });
      reopen();
      phase = "awaiting-operator"; emit(null);
      long deadline = SystemClock.elapsedRealtime() + 60000;
      JSONObject before;
      do {
        before = snapshot();
        if (before.getInt("attached") > 0 && (mode.equals("snapshot") || ready(before))) break;
        Thread.sleep(200);
      } while (SystemClock.elapsedRealtime() < deadline);
      require(before.getInt("attached") > 0); phase = "before"; emit(before);
      if (mode.equals("stall")) {
        require(ready(before));
        final Object react = main(() -> {
          Object host = type("com.facebook.react.ReactApplication").getMethod("getReactHost").invoke(application);
          return type("com.facebook.react.ReactHost").getMethod("getCurrentReactContext").invoke(host);
        });
        require(react != null);
        Runnable stall = () -> {
          try {
            jsThreadVerified = Boolean.TRUE.equals(type("com.facebook.react.bridge.ReactContext").getMethod("isOnJSQueueThread").invoke(react));
            jsEnteredNs = SystemClock.elapsedRealtimeNanos();
            entered.countDown();
            release.await(12000, TimeUnit.MILLISECONDS);
          } catch (Exception ignored) { entered.countDown(); }
          finally { jsExitedNs = SystemClock.elapsedRealtimeNanos(); exited.countDown(); }
        };
        posted = Boolean.TRUE.equals(type("com.facebook.react.bridge.ReactContext").getMethod("runOnJSQueueThread", Runnable.class).invoke(react, stall));
        require(posted && entered.await(2, TimeUnit.SECONDS) && jsThreadVerified);
        phase = "js-stalled";
        JSONObject stalled = snapshot(); require(ready(stalled)); emit(stalled);
        UiAutomation ui = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        require(ui != null);
        long now = SystemClock.uptimeMillis();
        require(ui.injectInputEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_HOME, 0), true));
        require(ui.injectInputEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_HOME, 0), true));
        Thread.sleep(600); phase = "home"; closed(snapshot());
        reopen(); Thread.sleep(900); phase = "reopened";
        JSONObject after = snapshot(); closed(after);
        require(after.getBoolean("focused") && after.getBoolean("requiresAuthentication"));
        AccessibilityNodeInfo root = ui.getRootInActiveWindow();
        try { require(root != null && TARGET.contentEquals(root.getPackageName())); }
        finally { if (root != null) root.recycle(); }
        require(exited.getCount() == 1); // All closed observations preceded JS release/timeout.
      }
      passed = true;
    } catch (Exception | AssertionError failure) {
      result.putString("failureClass", failure.getClass().getSimpleName()); // Never exception messages or app content.
    } finally {
      release.countDown();
      try {
        if (posted) require(exited.await(2, TimeUnit.SECONDS));
        if (application != null) main(() -> { application.unregisterActivityLifecycleCallbacks(callbacks); return null; });
      } catch (Exception | AssertionError failure) { passed = false; result.putString("cleanup", "unconfirmed"); }
      result.putString("runId", runId); result.putString("lastPhase", phase);
      result.putBoolean("passed", passed); result.putBoolean("jsPosted", posted); result.putBoolean("jsExited", posted && exited.getCount() == 0);
      result.putLong("jsEnteredNs", jsEnteredNs); result.putLong("jsExitedNs", jsExitedNs);
      finish(passed ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
    }
  }

  private void reopen() {
    Intent intent = getTargetContext().getPackageManager().getLaunchIntentForPackage(TARGET);
    require(intent != null && TARGET.equals(intent.getComponent().getPackageName()));
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    getTargetContext().startActivity(intent);
  }

  private JSONObject snapshot() throws Exception {
    return main(() -> {
      Class<?> coordinator = type("com.merh.unsaid.protection.ProtectionCoordinator");
      Object instance = coordinator.getField("INSTANCE").get(null);
      Map<?, ?> state = (Map<?, ?>) coordinator.getMethod("snapshot").invoke(instance);
      JSONObject safe = new JSONObject().put("scope", "REDACTED").put("elapsedNs", SystemClock.elapsedRealtimeNanos());
      Object scope = state.get("scope");
      safe.put("authenticatedScope", scope instanceof String && ((String) scope).matches("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]+"));
      safe.put("protectionEnabled", field(coordinator, "policyEnabled").getBoolean(instance));
      for (String key : new String[]{"epoch", "cycle", "active", "open", "requiresAuthentication"}) safe.put(key, state.get(key));
      int attached = 0, sealed = 0, axHidden = 0, unsealedVisible = 0;
      for (Object surface : (Set<?>) field(coordinator, "surfaces").get(instance)) {
        View view = (View) surface;
        if (!view.isAttachedToWindow()) continue;
        attached++;
        boolean isSealed = field(view.getClass(), "sealed").getBoolean(view);
        boolean isAxHidden = view.getImportantForAccessibility() == View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS;
        if (isSealed) sealed++;
        if (isAxHidden) axHidden++;
        if (!isSealed && !isAxHidden && view.isShown()) unsealedVisible++;
      }
      return safe.put("attached", attached).put("sealed", sealed).put("axHidden", axHidden).put("unsealedVisible", unsealedVisible)
          .put("focused", activity != null && activity.hasWindowFocus())
          .put("secure", activity != null && (activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0);
    });
  }

  private void closed(JSONObject state) throws Exception {
    emit(state);
    require(!state.getBoolean("open") && state.getInt("attached") > 0);
    require(state.getInt("sealed") == state.getInt("attached") && state.getInt("axHidden") == state.getInt("attached"));
    require(exited.getCount() == 1);
  }
  private boolean ready(JSONObject state) throws Exception {
    return state.getInt("unsealedVisible") > 0 && state.getBoolean("authenticatedScope") && state.getBoolean("protectionEnabled")
        && state.getBoolean("open") && state.getBoolean("focused") && state.getBoolean("secure");
  }
  private void emit(JSONObject state) {
    Bundle status = new Bundle(); status.putString("runId", runId); status.putString("phase", phase);
    status.putBoolean("jsThreadVerified", jsThreadVerified); status.putLong("jsEnteredNs", jsEnteredNs);
    if (state != null) status.putString("nativeSnapshot", state.toString());
    sendStatus(0, status);
  }
  private void verifySigner(String name) throws Exception {
    android.content.pm.Signature[] signatures = getTargetContext().getPackageManager()
        .getPackageInfo(name, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo.getApkContentsSigners();
    require(signatures.length == 1);
    byte[] digest = MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray());
    StringBuilder hex = new StringBuilder(); for (byte b : digest) hex.append(String.format("%02x", b & 255));
    require(CERT.contentEquals(hex));
  }
  private Class<?> type(String name) throws ClassNotFoundException { return Class.forName(name, true, getTargetContext().getClassLoader()); }
  private static Field field(Class<?> type, String name) throws Exception { Field f = type.getDeclaredField(name); f.setAccessible(true); return f; }
  private static void require(boolean condition) { if (!condition) throw new AssertionError(); }
  private static <T> T main(Callable<T> read) throws Exception {
    FutureTask<T> task = new FutureTask<>(read);
    require(new Handler(Looper.getMainLooper()).post(task));
    return task.get(2, TimeUnit.SECONDS);
  }
}
