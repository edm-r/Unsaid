package com.merh.unsaid.protection

import android.app.Activity
import android.content.Context
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

class UnsaidProtectionPackage: Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> = listOf(
    object: ReactActivityLifecycleListener {
      override fun onUserLeaveHint(activity: Activity) {
        // This observable departure also invalidates any already-issued native receipt.
        // A pending OS credential Activity still owns its own result; no background is ignored.
        ProtectionCoordinator.background()
      }
    }
  )
}
