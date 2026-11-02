package com.merh.unsaid.outbox

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

private class OutboxProtectionException : CodedException("OUTBOX_PROTECTION_UNAVAILABLE")

class UnsaidOutboxProtectionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("UnsaidOutboxProtection")

    AsyncFunction("prepareDirectoryAsync") {
      try {
        val context = appContext.reactContext ?: throw OutboxProtectionException()
        // Android excludes this durable location from cloud, D2D and cross-platform backups.
        val parent = context.noBackupFilesDir.canonicalFile
        val directory = File(parent, "UnsaidOutbox")
        if (!directory.exists() && !directory.mkdirs()) throw OutboxProtectionException()
        if (!directory.isDirectory || directory.canonicalFile.parentFile != parent || !directory.canWrite()) {
          throw OutboxProtectionException()
        }
        directory.canonicalPath
      } catch (_: Exception) {
        // Never return the platform error, file paths, or any content to logs.
        throw OutboxProtectionException()
      }
    }
  }
}
