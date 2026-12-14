import Foundation

private final class CaptureOwner {
  let pendingBuffers = DispatchSemaphore(value: 4)
  var consumed = 0
}

@main enum CaptureLifetimeTests {
  static func legacyCrash() {
    let queue = DispatchQueue(label: "unsaid.component.legacy")
    let gate = DispatchSemaphore(value: 0)
    queue.async { gate.wait() }
    var owner: CaptureOwner? = CaptureOwner()
    // The pre-fix production ownership pattern: a borrowed semaphore is owned
    // only by the weak capture, so queued work cannot balance it after deinit.
    precondition(owner!.pendingBuffers.wait(timeout: .now()) == .success)
    queue.async { [weak capture = owner] in
      guard let capture else { return }
      defer { capture.pendingBuffers.signal() }
      capture.consumed += 1
    }
    FileHandle.standardOutput.write(Data("LEGACY_RELEASE_BEGIN\n".utf8))
    owner = nil
    FileHandle.standardOutput.write(Data("LEGACY_RELEASE_SURVIVED\n".utf8))
    gate.signal(); queue.sync {}
    fatalError("LEGACY_PATTERN_DID_NOT_REPRODUCE_SEMAPHORE_DISPOSAL")
  }

  static func releasedBeforeQueuedWork() {
    let queue = DispatchQueue(label: "unsaid.component.cancelled")
    let gate = DispatchSemaphore(value: 0)
    queue.async { gate.wait() }
    var owner: CaptureOwner? = CaptureOwner()
    weak var weakOwner = owner
    weak var weakSemaphore = owner!.pendingBuffers
    for _ in 0..<4 {
      let permit = VoiceCaptureBufferPermit(owner!.pendingBuffers)!
      queue.async { [weak capture = owner, permit] in
        withExtendedLifetime(permit) { capture?.consumed += 1 }
      }
    }
    precondition(VoiceCaptureBufferPermit(owner!.pendingBuffers) == nil)
    owner = nil
    precondition(weakOwner == nil, "Queued work must preserve weak capture cancellation")
    precondition(weakSemaphore != nil, "Queued permits retain their semaphore")
    gate.signal(); queue.sync {}
    precondition(weakSemaphore == nil, "All permits must be returned and released")
  }

  static func normalDelivery() {
    let queue = DispatchQueue(label: "unsaid.component.normal")
    let owner = CaptureOwner()
    for _ in 0..<4 {
      let permit = VoiceCaptureBufferPermit(owner.pendingBuffers)!
      queue.async { [weak owner, permit] in
        withExtendedLifetime(permit) { owner?.consumed += 1 }
      }
    }
    queue.sync {}
    precondition(owner.consumed == 4)
    for _ in 0..<4 { precondition(owner.pendingBuffers.wait(timeout: .now()) == .success) }
    precondition(owner.pendingBuffers.wait(timeout: .now()) == .timedOut)
    for _ in 0..<4 { owner.pendingBuffers.signal() }
  }

  static func copyFailureReturnsPermit() {
    let pool = DispatchSemaphore(value: 4)
    func failedCopy() {
      guard let permit = VoiceCaptureBufferPermit(pool) else { preconditionFailure() }
      withExtendedLifetime(permit) { /* A failed buffer allocation returns here. */ }
    }
    for _ in 0..<100 { failedCopy() }
    for _ in 0..<4 { precondition(pool.wait(timeout: .now()) == .success) }
    precondition(pool.wait(timeout: .now()) == .timedOut)
    for _ in 0..<4 { pool.signal() }
  }

  static func repeatedCancellation() {
    for _ in 0..<100 { releasedBeforeQueuedWork() }
  }

  static func main() {
    if CommandLine.arguments.dropFirst() == ["--legacy-crash"] { legacyCrash(); return }
    precondition(CommandLine.arguments.dropFirst() == ["--run"])
    releasedBeforeQueuedWork()
    normalDelivery()
    copyFailureReturnsPermit()
    repeatedCancellation()
    print("CAPTURE_BUFFER_LIFETIME_COMPONENT_PASS cases=4 cancellationIterations=101")
  }
}
