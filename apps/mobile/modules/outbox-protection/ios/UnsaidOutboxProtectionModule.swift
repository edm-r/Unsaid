import ExpoModulesCore
import Foundation

private final class OutboxProtectionException: Exception {
  override var reason: String { "OUTBOX_PROTECTION_UNAVAILABLE" }
}

public final class UnsaidOutboxProtectionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("UnsaidOutboxProtection")

    AsyncFunction("prepareDirectoryAsync") { () -> String in
      do {
        let manager = FileManager.default
        let parent = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        var directory = parent.appendingPathComponent("com.merh.unsaid.outbox", isDirectory: true)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: nil)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        let verified = try directory.resourceValues(forKeys: [.isExcludedFromBackupKey, .isDirectoryKey, .isSymbolicLinkKey])
        guard verified.isExcludedFromBackup == true, verified.isDirectory == true, verified.isSymbolicLink != true,
          manager.isWritableFile(atPath: directory.path) else { throw OutboxProtectionException() }
        return directory.path
      } catch {
        // Rejection lets the UI retain its draft; no startup crash or private error text.
        throw OutboxProtectionException()
      }
    }
  }
}
