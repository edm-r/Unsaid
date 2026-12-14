import CryptoKit
import Darwin
import Foundation
import Security

struct VoiceScope: Codable, Equatable {
  let accountId: String
  let coupleId: String
  let discussionId: String
  func validate() throws {
    for id in [accountId, coupleId, discussionId] {
      guard let uuid = UUID(uuidString: id), uuid.uuidString.lowercased() == id.lowercased() else { throw VoiceFailure.scope }
    }
  }
}
struct VoiceChunk: Codable { let index: Int; let byteSize: Int; let sha256: String }
struct VoiceDescriptor: Codable {
  let token: String
  let operationId: String
  let accountId: String
  let coupleId: String
  let discussionId: String
  let byteSize: Int
  let sha256: String
  let durationMs: Int
  let mime: String
  let codec: String
  let channels: Int
  let chunks: [VoiceChunk]
  var scope: VoiceScope { VoiceScope(accountId: accountId, coupleId: coupleId, discussionId: discussionId) }
}
struct VoiceRecord: Codable { let offset: UInt64; let plainOffset: Int; let plainSize: Int; let sealedSize: Int }
struct VoiceManifest: Codable { let voice: VoiceDescriptor; let records: [VoiceRecord]; let commitOrder: Int64 }

func voiceSHA(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
func voiceJSON<T: Encodable>(_ value: T) throws -> String { String(decoding: try JSONEncoder().encode(value), as: UTF8.self) }
func voiceDecode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T { try JSONDecoder().decode(type, from: Data(json.utf8)) }

func voiceHasRequiredFileProtection(_ value: Any?) -> Bool {
  #if targetEnvironment(simulator)
  // Simulator Foundation omits this device-only attribute. A present value
  // remains subject to the same strict protection check as a physical device.
  if value == nil { return true }
  #endif
  return value as? FileProtectionType == .complete
}

/// Every payload record is independently authenticated; no plaintext file is created.
final class VoiceStore {
  static let chunkBytes = 262_144
  static let maxBytes = 5 * 1024 * 1024
  let root: URL
  private let manager = FileManager.default
  private let counterLock = NSLock()
  private var deniedMarkers = Set<String>()

  init() throws {
    let parent = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    root = parent.resolvingSymlinksInPath().appendingPathComponent("com.merh.unsaid.voice", isDirectory: true)
    try protectDirectory(root)
    // Interrupted captures were never submitted. Durable files await SQLCipher reconciliation.
    for account in try manager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
      guard account.lastPathComponent.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw VoiceFailure.storage }
      try verifyDirectory(account)
      for path in try manager.contentsOfDirectory(at: account, includingPropertiesForKeys: nil) where path.pathExtension == "stage" {
        try verifyDirectory(path)
        try manager.removeItem(at: path)
      }
      // A known failed discard is never recovered. Retry its physical cleanup without reading its audio.
      try? cleanupDiscarded(accountDirectory: account, requested: nil)
    }
  }

  func protectDirectory(_ url: URL) throws {
    try manager.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
    var directory = url
    var values = URLResourceValues(); values.isExcludedFromBackup = true
    try directory.setResourceValues(values)
    try verifyDirectory(directory)
    let protection = try manager.attributesOfItem(atPath: directory.path)[.protectionKey]
    guard voiceHasRequiredFileProtection(protection) else { throw VoiceFailure.storage }
    for path in [directory, directory.deletingLastPathComponent()] {
      let descriptor = open(path.path, O_RDONLY)
      guard descriptor >= 0 else { throw VoiceFailure.storage }
      let result = fsync(descriptor); close(descriptor)
      guard result == 0 else { throw VoiceFailure.storage }
    }
  }

  private func verifyDirectory(_ url: URL) throws {
    let values = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isExcludedFromBackupKey])
    guard values.isDirectory == true, values.isSymbolicLink != true,
      (url == root ? values.isExcludedFromBackup == true : true),
      url.resolvingSymlinksInPath().path == url.standardizedFileURL.path else { throw VoiceFailure.storage }
  }

  func accountDirectory(_ account: String, create: Bool) throws -> URL {
    guard UUID(uuidString: account) != nil else { throw VoiceFailure.scope }
    let path = root.appendingPathComponent(voiceSHA(Data(account.lowercased().utf8)), isDirectory: true)
    if create { try protectDirectory(path) } else { try verifyDirectory(path) }
    return path
  }

  func key(_ account: String, create: Bool) throws -> SymmetricKey {
    let tag = voiceSHA(Data(account.lowercased().utf8))
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "com.merh.unsaid.voice.v1", kSecAttrAccount as String: tag,
      kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecSuccess, let data = result as? Data, data.count == 32 { return SymmetricKey(data: data) }
    guard status == errSecItemNotFound, create else { throw VoiceFailure.storage }
    var bytes = Data(count: 32)
    guard bytes.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess else { throw VoiceFailure.storage }
    var insertion = query
    insertion.removeValue(forKey: kSecReturnData as String); insertion.removeValue(forKey: kSecMatchLimit as String)
    insertion[kSecValueData as String] = bytes
    insertion[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(insertion as CFDictionary, nil) == errSecSuccess else { throw VoiceFailure.storage }
    return SymmetricKey(data: bytes)
  }

  func path(_ scope: VoiceScope, _ token: String) throws -> URL {
    try scope.validate()
    guard token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw VoiceFailure.invalid }
    let value = try accountDirectory(scope.accountId, create: false).appendingPathComponent(token, isDirectory: true)
    try verifyDirectory(value)
    return value
  }

  private func discardMarker(_ account: String, _ token: String) -> URL {
    root.appendingPathComponent(voiceSHA(Data(account.lowercased().utf8)), isDirectory: true).appendingPathComponent(".discard-" + token)
  }

  private func scopeHash(_ scope: VoiceScope) -> Data {
    voiceDiscardScope(account: scope.accountId, couple: scope.coupleId, discussion: scope.discussionId)
  }

  private func cleanupDiscarded(accountDirectory: URL, requested: [String: String]?) throws {
    for marker in try manager.contentsOfDirectory(at: accountDirectory, includingPropertiesForKeys: nil) where marker.lastPathComponent.hasPrefix(".discard-") {
      let token = String(marker.lastPathComponent.dropFirst(9))
      guard token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw VoiceFailure.invalid }
      let values = try marker.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
      guard values.isRegularFile == true, values.isSymbolicLink != true, values.fileSize == 194 else { throw VoiceFailure.invalid }
      let data = try Data(contentsOf: marker)
      guard String(data: data, encoding: .utf8)?.hasPrefix(accountDirectory.lastPathComponent + "|") == true else { throw VoiceFailure.scope }
      if let requested, !voiceDiscardMatches(data, account: requested["accountId"]!, couple: requested["coupleId"], discussion: requested["discussionId"]) { continue }
      let target = accountDirectory.appendingPathComponent(token, isDirectory: true)
      if manager.fileExists(atPath: target.path) { try verifyDirectory(target); try manager.removeItem(at: target) }
    }
  }

  private func syncFileAndDirectory(_ file: URL) throws {
    let handle = try FileHandle(forWritingTo: file); try handle.synchronize(); try handle.close()
    let descriptor = open(file.deletingLastPathComponent().path, O_RDONLY)
    guard descriptor >= 0 else { throw VoiceFailure.storage }
    let result = fsync(descriptor); close(descriptor)
    guard result == 0 else { throw VoiceFailure.storage }
  }

  /// Consumed sequence values may have crash gaps; they never derive ordering from a changeable clock.
  func nextCommitOrder(_ account: String) throws -> Int64 {
    counterLock.lock(); defer { counterLock.unlock() }
    let directory = try accountDirectory(account, create: true)
    let counter = directory.appendingPathComponent(".commit-sequence.gcm")
    let key = try self.key(account, create: true)
    let aad = Data(("voice-sequence-v1|" + account.lowercased()).utf8)
    var previous: Int64 = 0
    if manager.fileExists(atPath: counter.path) {
      let values = try counter.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
      guard values.isRegularFile == true, values.isSymbolicLink != true, (values.fileSize ?? 257) <= 256 else { throw VoiceFailure.storage }
      previous = try JSONDecoder().decode(Int64.self, from: voiceOpen(Data(contentsOf: counter), key: key, aad: aad))
    }
    guard previous >= 0, previous < Int64.max else { throw VoiceFailure.storage }
    let next = previous + 1
    try voiceSeal(JSONEncoder().encode(next), key: key, aad: aad).write(to: counter, options: [.atomic, .completeFileProtection])
    try syncFileAndDirectory(counter)
    return next
  }

  private func markerName(_ requested: [String: String]) -> String {
    ".revoked-" + voiceSHA(Data([requested["accountId"] ?? "", requested["coupleId"] ?? "", requested["discussionId"] ?? ""].map { $0.lowercased() }.joined(separator: "|").utf8))
  }

  func checkAllowed(_ scope: VoiceScope) throws {
    try scope.validate()
    let directory = root.appendingPathComponent(voiceSHA(Data(scope.accountId.lowercased().utf8)), isDirectory: true)
    guard manager.fileExists(atPath: directory.path) else { return }
    try verifyDirectory(directory)
    for partial in [["accountId": scope.accountId], ["accountId": scope.accountId, "coupleId": scope.coupleId],
      ["accountId": scope.accountId, "coupleId": scope.coupleId, "discussionId": scope.discussionId]] {
      let marker = directory.appendingPathComponent(markerName(partial))
      if deniedMarkers.contains(marker.path) || manager.fileExists(atPath: marker.path) { throw VoiceFailure.revoked }
    }
  }

  private func invalidate(_ requested: [String: String]) throws {
    guard let account = requested["accountId"] else { throw VoiceFailure.scope }
    let directory = try accountDirectory(account, create: true)
    let marker = directory.appendingPathComponent(markerName(requested))
    deniedMarkers.insert(marker.path)
    try Data().write(to: marker, options: [.atomic, .completeFileProtection])
    let handle = try FileHandle(forWritingTo: marker); try handle.synchronize(); try handle.close()
    let descriptor = open(directory.path, O_RDONLY)
    guard descriptor >= 0 else { throw VoiceFailure.storage }
    let result = fsync(descriptor); close(descriptor)
    guard result == 0 else { throw VoiceFailure.storage }
  }

  func manifest(_ scope: VoiceScope, _ token: String, allowRevoked: Bool = false) throws -> VoiceManifest {
    if !allowRevoked { try checkAllowed(scope) }
    if manager.fileExists(atPath: discardMarker(scope.accountId, token).path) { throw VoiceFailure.revoked }
    let path = try self.path(scope, token)
    let encrypted = try Data(contentsOf: path.appendingPathComponent("manifest.gcm"))
    let clear = try voiceOpen(encrypted, key: key(scope.accountId, create: false), aad: Data(("voice-meta-v1|" + token).utf8))
    let manifest = try JSONDecoder().decode(VoiceManifest.self, from: clear)
    guard manifest.voice.scope == scope, manifest.voice.token == token,
      manifest.voice.byteSize > 0, manifest.voice.byteSize <= Self.maxBytes,
      manifest.voice.mime == "audio/ogg", manifest.voice.codec == "opus", manifest.voice.channels == 1 else { throw VoiceFailure.scope }
    return manifest
  }

  static func aad(_ voice: VoiceDescriptor, _ index: Int) -> Data {
    voiceRecordAAD(account: voice.accountId, couple: voice.coupleId, discussion: voice.discussionId, operationId: voice.operationId, token: voice.token, index: index)
  }

  func read(_ scope: VoiceScope, _ token: String, offset: Int, length: Int) throws -> Data {
    let reader = try VoiceFileReader(store: self, scope: scope, token: token)
    defer { reader.close() }
    return try reader.read(offset: offset, length: length)
  }

  func remove(_ scope: VoiceScope, _ token: String, allowRevoked: Bool = false) throws {
    try scope.validate()
    guard token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw VoiceFailure.invalid }
    let directory = root.appendingPathComponent(voiceSHA(Data(scope.accountId.lowercased().utf8)), isDirectory: true)
    guard manager.fileExists(atPath: directory.path) else { return }
    try verifyDirectory(directory)
    let target = directory.appendingPathComponent(token, isDirectory: true)
    let marker = discardMarker(scope.accountId, token)
    if manager.fileExists(atPath: marker.path) {
      let values = try marker.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
      guard values.isRegularFile == true, values.isSymbolicLink != true, values.fileSize == 194,
        try Data(contentsOf: marker) == scopeHash(scope) else { throw VoiceFailure.scope }
    } else {
      guard manager.fileExists(atPath: target.path) else { return }
      // Validate ownership before installing a token-only denial marker.
      _ = try manifest(scope, token, allowRevoked: allowRevoked)
      do {
        try scopeHash(scope).write(to: marker, options: [.atomic, .completeFileProtection])
        try syncFileAndDirectory(marker)
      } catch { throw VoiceFailure.recovery }
    }
    // A durable marker is the persistent cleanup job. Logical discard succeeds even if unlink must be retried.
    do { try syncFileAndDirectory(marker) } catch { throw VoiceFailure.recovery }
    if manager.fileExists(atPath: target.path) {
      do { try verifyDirectory(target); try manager.removeItem(at: target) }
      catch { /* The fsynced marker denies recovery and retains the native cleanup job. */ }
    }
  }

  func list(_ requested: [String: String], includeRevoked: Bool = false) throws -> [VoiceDescriptor] {
    guard let account = requested["accountId"], UUID(uuidString: account) != nil else { throw VoiceFailure.scope }
    let accountPath = root.appendingPathComponent(voiceSHA(Data(account.lowercased().utf8)), isDirectory: true)
    guard manager.fileExists(atPath: accountPath.path) else { return [] }
    try verifyDirectory(accountPath)
    try? cleanupDiscarded(accountDirectory: accountPath, requested: requested)
    var voices: [(VoiceDescriptor, Int64)] = []
    for path in try manager.contentsOfDirectory(at: accountPath, includingPropertiesForKeys: nil) where path.lastPathComponent.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil {
      if manager.fileExists(atPath: discardMarker(account, path.lastPathComponent).path) { continue }
      try verifyDirectory(path)
      let encrypted = try Data(contentsOf: path.appendingPathComponent("manifest.gcm"))
      let clear = try voiceOpen(encrypted, key: key(account, create: false), aad: Data(("voice-meta-v1|" + path.lastPathComponent).utf8))
      let manifest = try JSONDecoder().decode(VoiceManifest.self, from: clear)
      let voice = manifest.voice
      guard manifest.commitOrder > 0 else { throw VoiceFailure.invalid }
      guard voice.accountId == account, voice.token == path.lastPathComponent else { throw VoiceFailure.scope }
      if let couple = requested["coupleId"], voice.coupleId != couple { continue }
      if let discussion = requested["discussionId"], voice.discussionId != discussion { continue }
      if !includeRevoked {
        do { try checkAllowed(voice.scope) } catch VoiceFailure.revoked { continue }
      }
      voices.append((voice, manifest.commitOrder))
    }
    guard Set(voices.map { $0.1 }).count == voices.count else { throw VoiceFailure.invalid }
    return voices.sorted { $0.1 < $1.1 }.map { $0.0 }
  }

  func purge(_ requested: [String: String]) throws {
    guard let account = requested["accountId"], UUID(uuidString: account) != nil else { throw VoiceFailure.scope }
    try invalidate(requested)
    if requested["coupleId"] == nil && requested["discussionId"] == nil {
      let directory = root.appendingPathComponent(voiceSHA(Data(account.lowercased().utf8)), isDirectory: true)
      try verifyDirectory(directory)
      // Keep immutable couple/discussion denials across logout and later login to the same account.
      for child in try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) where !child.lastPathComponent.hasPrefix(".revoked-") {
        try manager.removeItem(at: child)
      }
      let query = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.merh.unsaid.voice.v1", kSecAttrAccount as String: voiceSHA(Data(account.lowercased().utf8))] as [String: Any]
      let result = SecItemDelete(query as CFDictionary)
      guard result == errSecSuccess || result == errSecItemNotFound else { throw VoiceFailure.storage }
      let accountMarker = directory.appendingPathComponent(markerName(requested))
      try syncFileAndDirectory(accountMarker)
      try manager.removeItem(at: accountMarker)
      let descriptor = open(directory.path, O_RDONLY)
      guard descriptor >= 0 else { throw VoiceFailure.storage }
      let sync = fsync(descriptor); close(descriptor)
      guard sync == 0 else { throw VoiceFailure.storage }
      deniedMarkers.remove(accountMarker.path)
    } else {
      for voice in try list(requested, includeRevoked: true) { try remove(voice.scope, voice.token, allowRevoked: true) }
      try cleanupDiscarded(accountDirectory: accountDirectory(account, create: false), requested: requested)
    }
  }
}

/// One scoped playback keeps its authenticated index open instead of re-reading it per decoder callback.
final class VoiceFileReader {
  let byteSize: Int
  private let manifest: VoiceManifest
  private let handle: FileHandle
  private var key: SymmetricKey?
  private let lock = NSLock()
  private var closed = false

  init(store: VoiceStore, scope: VoiceScope, token: String) throws {
    manifest = try store.manifest(scope, token)
    byteSize = manifest.voice.byteSize
    key = try store.key(scope.accountId, create: false)
    let file = try store.path(scope, token).appendingPathComponent("payload.gcm")
    let values = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard values.isRegularFile == true, values.isSymbolicLink != true,
      let storedSize = values.fileSize, storedSize > 0, storedSize <= VoiceStore.maxBytes + 28 * 15000 else { throw VoiceFailure.invalid }
    handle = try FileHandle(forReadingFrom: file)
  }

  func read(offset: Int, length: Int) throws -> Data {
    lock.lock(); defer { lock.unlock() }
    guard !closed, let key else { throw VoiceFailure.revoked }
    guard offset >= 0, length > 0, length <= VoiceStore.chunkBytes, offset <= byteSize - length else { throw VoiceFailure.invalid }
    var output = Data(); output.reserveCapacity(length)
    for (index, record) in manifest.records.enumerated() {
      let end = record.plainOffset + record.plainSize
      if end <= offset || record.plainOffset >= offset + length { continue }
      guard record.plainSize > 0, record.plainSize <= 65536, record.sealedSize == record.plainSize + 28 else { throw VoiceFailure.invalid }
      try handle.seek(toOffset: record.offset)
      guard let sealed = try handle.read(upToCount: record.sealedSize), sealed.count == record.sealedSize else { throw VoiceFailure.invalid }
      let page = try voiceOpen(sealed, key: key, aad: VoiceStore.aad(manifest.voice, index))
      let lower = max(offset, record.plainOffset) - record.plainOffset
      let upper = min(offset + length, end) - record.plainOffset
      output.append(page.subdata(in: lower..<upper))
    }
    guard output.count == length else { throw VoiceFailure.invalid }
    return output
  }

  func close() { lock.lock(); defer { lock.unlock() }; if !closed { closed = true; key = nil; try? handle.close() } }
  deinit { close() }
}

final class VoiceWriter {
  let scope: VoiceScope
  let operationId: String
  let token: String
  let directory: URL
  private let store: VoiceStore
  private let key: SymmetricKey
  private let handle: FileHandle
  private var records: [VoiceRecord] = []
  private var chunks: [VoiceChunk] = []
  private var chunk = Data()
  private var digest = SHA256()
  private(set) var byteSize = 0
  private var sealedOffset: UInt64 = 0
  private var finalized = false

  init(store: VoiceStore, scope: VoiceScope, operationId: String) throws {
    try scope.validate(); guard UUID(uuidString: operationId) != nil else { throw VoiceFailure.scope }
    try store.checkAllowed(scope)
    self.store = store; self.scope = scope; self.operationId = operationId
    var random = Data(count: 32)
    guard random.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess else { throw VoiceFailure.storage }
    token = random.map { String(format: "%02x", $0) }.joined()
    key = try store.key(scope.accountId, create: true)
    directory = try store.accountDirectory(scope.accountId, create: true).appendingPathComponent(token + ".stage", isDirectory: true)
    try store.protectDirectory(directory)
    let file = directory.appendingPathComponent("payload.gcm")
    guard FileManager.default.createFile(atPath: file.path, contents: nil, attributes: [.protectionKey: FileProtectionType.complete]) else { throw VoiceFailure.storage }
    handle = try FileHandle(forWritingTo: file)
  }

  func append(_ page: Data) throws {
    guard !finalized, !page.isEmpty, page.count <= 65536, byteSize <= VoiceStore.maxBytes - page.count else { throw VoiceFailure.storage }
    let draft = descriptor(durationMs: 1)
    let sealed = try voiceSeal(page, key: key, aad: VoiceStore.aad(draft, records.count))
    try handle.write(contentsOf: sealed)
    records.append(VoiceRecord(offset: sealedOffset, plainOffset: byteSize, plainSize: page.count, sealedSize: sealed.count))
    sealedOffset += UInt64(sealed.count); byteSize += page.count; digest.update(data: page)
    chunk.append(page)
    while chunk.count >= VoiceStore.chunkBytes {
      let bytes = chunk.prefix(VoiceStore.chunkBytes)
      chunks.append(VoiceChunk(index: chunks.count, byteSize: bytes.count, sha256: voiceSHA(Data(bytes))))
      chunk.removeFirst(VoiceStore.chunkBytes)
    }
  }

  private func descriptor(durationMs: Int, hash: String = "") -> VoiceDescriptor {
    VoiceDescriptor(token: token, operationId: operationId, accountId: scope.accountId, coupleId: scope.coupleId,
      discussionId: scope.discussionId, byteSize: byteSize, sha256: hash, durationMs: durationMs,
      mime: "audio/ogg", codec: "opus", channels: 1, chunks: chunks)
  }

  func commit(durationMs: Int) throws -> VoiceDescriptor {
    guard !finalized, byteSize > 0, durationMs > 0, durationMs <= 900000 else { throw VoiceFailure.empty }
    if !chunk.isEmpty { chunks.append(VoiceChunk(index: chunks.count, byteSize: chunk.count, sha256: voiceSHA(chunk))); chunk.removeAll(keepingCapacity: false) }
    let voice = descriptor(durationMs: durationMs, hash: digest.finalize().map { String(format: "%02x", $0) }.joined())
    let order = try store.nextCommitOrder(scope.accountId)
    let manifest = try JSONEncoder().encode(VoiceManifest(voice: voice, records: records, commitOrder: order))
    let encrypted = try voiceSeal(manifest, key: key, aad: Data(("voice-meta-v1|" + token).utf8))
    try encrypted.write(to: directory.appendingPathComponent("manifest.gcm"), options: [.atomic, .completeFileProtection])
    try handle.synchronize(); try handle.close()
    let metadata = try FileHandle(forWritingTo: directory.appendingPathComponent("manifest.gcm")); try metadata.synchronize(); try metadata.close()
    let stageHandle = open(directory.path, O_RDONLY)
    guard stageHandle >= 0 else { throw VoiceFailure.storage }
    let stageSynced = fsync(stageHandle); close(stageHandle)
    guard stageSynced == 0 else { throw VoiceFailure.storage }
    let target = directory.deletingLastPathComponent().appendingPathComponent(token, isDirectory: true)
    var renamed = false
    do {
      try FileManager.default.moveItem(at: directory, to: target); renamed = true
      let directoryHandle = open(target.deletingLastPathComponent().path, O_RDONLY)
      guard directoryHandle >= 0 else { throw VoiceFailure.storage }
      let synced = fsync(directoryHandle); close(directoryHandle)
      guard synced == 0 else { throw VoiceFailure.storage }
      finalized = true
      return voice
    } catch {
      if renamed {
        finalized = true
        do { try store.remove(scope, token, allowRevoked: true) }
        catch { throw VoiceFailure.recovery }
      }
      throw VoiceFailure.storage
    }
  }

  func cancel() { guard !finalized else { return }; try? handle.close(); try? FileManager.default.removeItem(at: directory); chunk.removeAll(keepingCapacity: false); finalized = true }
  deinit { cancel() }
}
