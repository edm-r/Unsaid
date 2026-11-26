# Release Android privacy harness

Standalone, Android-API-only instrumentation APK targeting **only** `com.merh.unsaid`. It adds no shipped API, dependency, permission, exported Activity/service/receiver/provider, or production configuration change. The test APK is `testOnly`, non-debuggable and has no network permission. The release APK retains `FLAG_SECURE` and its signing identity. Instrumentation runs code in the target process with access to that process; keep this operator tool outside delivery artifacts and uninstall it after testing.

This is native-state evidence while the actual React Native JS queue is blocked. It does **not** establish a physical zero-frame guarantee, actual acoustic timing, screenshots of protected content, or iPhone protection. A secure/black screenshot proves neither native coverage nor absence of a physical flash. Human observation of Home/reopen remains necessary and must be recorded separately.

## Compile and verify, without Gradle

Use Node 22, the already prepared JDK 17 and Android SDK 37. Java compilation/dex/packaging each have a 256 MiB heap cap and each external command has a 60-second timeout. This helper never downloads tools, signs, installs, contacts a device or changes the target APK. Choose a new output directory outside Git; preserve it as an immutable candidate compilation record.

```sh
source /Users/apple/.codex/tmp/unsaid/v3/local-toolchain/env.sh
node --max-old-space-size=256 infrastructure/native-validation/android-protection/build.mjs --out /absolute/new/external/run-directory --android-jar /absolute/prepared/sdk37/android.jar
node --test infrastructure/native-validation/android-protection/certificate.test.mjs
```

Without `--android-jar`, the helper detects `platforms/android-37.0/android.jar`, then `platforms/android-37/android.jar`; both name layouts represent compile SDK 37. A missing JAR stops compilation explicitly. An explicit external JAR must come from the verified SDK 37 source; the receipt records its SHA-256. Success produces an aligned **unsigned** APK plus a receipt with source hashes, current Git revision and APK hash. Dirty-source hashes remain authoritative; this receipt does not claim an exact clean commit. Signing is a separate authorized operator action using the historical key, outside this helper; use interactive/file password input outside Git and chat. Never place passwords, key content, or credential environment variables into command arguments or logs. Do not substitute a debug key or change production `debuggable` to bypass a signature failure.

After external signing, verify **both** the harness and exact release APK before following installation instructions:

```sh
node infrastructure/native-validation/android-protection/build.mjs --verify-signed /absolute/signed-harness.apk --target-apk /absolute/exact-release.apk
```

The verifier checks each APK package and actual cryptographic signature against pinned SHA-256 `56241e908758432ee13d954a7a34bd69980b0047079a96e8c80b4fa66d1ac628`. The runner independently checks both installed signers and rejects a debuggable target. Preserve the two printed APK hashes and exact installed revision/versionCode. Do not install an older target, clear data, replace the historical key, or change Android users. Install only the verified harness (`adb -s SERIAL install -t SIGNED_HARNESS.apk`) beside the already verified release app. This does not replace the release app or its persistent session.

## Bounded operator run

Instrumentation starts the target process and can restart an existing process. It preserves disk data but is not an attachment to a pre-existing live JS runtime. Avoid unsent drafts, capture/playback or pending logout. No PIN/biometric input, prompt automation, screenshot, text dump, account ID, scope token, note, chat content or secret is captured. Credentials stay with the human operator.

Each invocation requires a fresh immutable UUID `runId`. `snapshot` launches only Unsaid and reads the native whitelist on the main thread once surfaces attach; it may naturally cause normal startup/lifecycle events. `stall` waits at most 60 seconds for an operator to unlock and reveal an ordinary protected screen with protection enabled and a verified account scope. At least one attached surface must initially be both unsealed and not accessibility-hidden; an open coordinator with already sealed surfaces cannot satisfy this prerequisite. The `unsealedVisible` counter reflects these two native flags, not a physical visibility measurement. Public/sign-in screens cannot satisfy that prerequisite. Only booleans/counters for these checks are retained; the account scope stays redacted. It does not bypass authentication. Start the command, then unlock manually during `awaiting-operator`:

```sh
adb -s SERIAL shell am instrument -w -r -e mode snapshot -e runId NEW_UUID com.merh.unsaid.protection.harness/com.merh.unsaid.protection.harness.PrivacyInstrumentation
adb -s SERIAL shell am instrument -w -r -e mode stall -e runId DIFFERENT_NEW_UUID com.merh.unsaid.protection.harness/com.merh.unsaid.protection.harness.PrivacyInstrumentation
```

The stall runnable is posted using installed RN **0.88.1** `ReactApplication.getReactHost()` → `ReactHost.getCurrentReactContext()` → `ReactContext.runOnJSQueueThread(Runnable)`. It verifies `isOnJSQueueThread()` from inside the runnable. It waits on a latch for **at most 12 seconds**, even if instrumentation fails; `finally` releases it immediately and waits two seconds for exit. Main-thread probes each time out after two seconds. Only Home key down/up and the pinned app launch are automated; no unrelated app UI is inspected or changed. A missing RN/coordinator reflection symbol is a failed prerequisite, never permission to weaken the release build.

The runner emits only whitelisted booleans/counters, native monotonic timestamps and `scope=REDACTED`. It records before, actual JS-entry, Home and reopen phases. The initial authenticated/open/focused/secure state and an unsealed, accessibility-available surface with `View.isShown()` are required again after actual JS entry, immediately before Home. `isShown()` rejects explicit native invisibility but does not prove physical pixels. While JS is still blocked, Home/reopen require `open=false`, at least one attached privacy surface, all attached surfaces `sealed=true` and `IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS`. Reopen also requires target focus, authentication required, and an accessibility root belonging to Unsaid; the tree's text and descendants are never read. This tests native descendant-hiding state, not a comprehensive accessibility-content audit. In stall mode, `passed=true` additionally requires confirmed JS exit and lifecycle-observer cleanup; snapshot mode reports `jsPosted=false` and claims no JS stall. Preserve failures, missing observations and external human visual evidence separately. Remove the harness after the run (`adb -s SERIAL uninstall com.merh.unsaid.protection.harness`); do not uninstall `com.merh.unsaid`.

References: [Android Instrumentation](https://developer.android.com/reference/android/app/Instrumentation), [UiAutomation](https://developer.android.com/reference/android/app/UiAutomation), [instrumentation manifest](https://developer.android.com/guide/topics/manifest/instrumentation-element), [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/). RN reflection signatures were checked against this repository's installed `react-native/ReactAndroid` sources, including `ReactHost.kt`, `ReactApplication.kt` and `bridge/ReactContext.java`; Java compilation cannot prove release-symbol retention or device runtime behavior.
