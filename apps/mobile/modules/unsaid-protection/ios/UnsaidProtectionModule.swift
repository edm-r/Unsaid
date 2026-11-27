import ExpoModulesCore
import UIKit
import LocalAuthentication

/** All presentation mutation runs on main; the audio fence is synchronously readable off-main. */
public final class UnsaidPrivacyCoordinator {
  public static let shared = UnsaidPrivacyCoordinator()
  public static let sealedNotification = Notification.Name("com.merh.unsaid.protection.sealed")
  private let gate = NSRecursiveLock()
  private var interactive = false
  private var scope = ""
  private var epoch = 0
  private var cycle = 0
  private var active = false
  private var needsAuthentication = true
  private var policyEnabled = true
  private var authorization = AuthenticationGrant()
  private var safeEpoch = -1
  private let surfaces = NSHashTable<UnsaidPrivacyView>.weakObjects()
  var changed: (([String: Any]) -> Void)?
  public var canInteract: Bool { gate.lock(); defer { gate.unlock() }; return interactive }
  public var interactionEpoch: Int { gate.lock(); defer { gate.unlock() }; return epoch }
  private func setInteractive(_ value: Bool) { gate.lock(); interactive = value; gate.unlock() }
  func snapshot() -> [String: Any] { gate.lock(); defer { gate.unlock() }; return ["scope": scope, "epoch": epoch, "cycle": cycle, "active": active, "open": canInteract, "requiresAuthentication": needsAuthentication] }
  func attach(_ view: UnsaidPrivacyView) { surfaces.add(view); view.applyPrivacy(!canInteract || !view.presentationOpen || view.scopeToken.isEmpty || view.scopeToken != scope) }
  func tag(_ view: UnsaidPrivacyView, _ value: String) {
    view.scopeToken = value
    if value != scope { seal(false) }
    view.applyPrivacy(!canInteract || !view.presentationOpen || value.isEmpty || value != scope)
  }
  func requestPresentation(_ view: UnsaidPrivacyView, _ value: Bool) { view.presentationOpen = value; attach(view) }
  func detach(_ view: UnsaidPrivacyView) { surfaces.remove(view) }
  func configure(_ value: String) -> [String: Any] {
    gate.lock(); defer { gate.unlock() }
    scope = value; cycle += 1; policyEnabled = true; needsAuthentication = true; seal(false)
    active = UIApplication.shared.applicationState == .active
    return snapshot()
  }
  @discardableResult func seal(_ requireAuthentication: Bool) -> [String: Any] {
    gate.lock(); defer { gate.unlock() }
    if requireAuthentication { cycle += 1; needsAuthentication = policyEnabled }
    interactive = false; epoch += 1; safeEpoch = -1; authorization.revoke()
    // Mask every registered window surface before publishing any bridge event.
    for view in surfaces.allObjects { view.applyPrivacy(true) }
    NotificationCenter.default.post(name: Self.sealedNotification, object: nil)
    changed?(snapshot()); return snapshot()
  }
  func inactive() { gate.lock(); defer { gate.unlock() }; active = false; seal(false) }
  func background() { gate.lock(); defer { gate.unlock() }; active = false; seal(true) }
  func foreground() { gate.lock(); defer { gate.unlock() }; active = true; changed?(snapshot()) }
  func setPolicy(_ value: String, _ enabled: Bool) {
    gate.lock(); defer { gate.unlock() }
    guard value == scope else { return }
    policyEnabled = enabled; needsAuthentication = enabled && !interactive
  }
  // Called in LAContext's reply queue, before any dispatch to main or JavaScript.
  fileprivate func stamp(_ promptId: String) -> AuthenticationReceipt {
    gate.lock(); defer { gate.unlock() }
    return AuthenticationReceipt(scope: scope, epoch: epoch, cycle: cycle, promptId: promptId)
  }
  fileprivate func authorize(_ receipt: AuthenticationReceipt) -> Bool {
    gate.lock(); defer { gate.unlock() }
    return authorization.authorize(receipt, scope: scope, epoch: epoch, cycle: cycle)
  }
  func acknowledge(_ value: String, _ expectedEpoch: Int) -> Bool {
    gate.lock(); defer { gate.unlock() }
    guard value == scope, expectedEpoch == epoch, active else { return false }
    safeEpoch = epoch; return true
  }
  func reveal(_ value: String, _ expectedEpoch: Int, _ promptId: String?) -> Bool {
    gate.lock(); defer { gate.unlock() }
    guard value == scope, expectedEpoch == epoch, safeEpoch == epoch, active,
      UIApplication.shared.applicationState == .active else { return false }
    if needsAuthentication || promptId != nil {
      guard authorization.consume(promptId: promptId, scope: scope, epoch: epoch, cycle: cycle) else { return false }
    }
    authorization.revoke()
    needsAuthentication = false; setInteractive(true)
    for view in surfaces.allObjects { view.applyPrivacy(!view.presentationOpen || view.scopeToken.isEmpty || view.scopeToken != scope) }
    return true
  }
}

final class UnsaidPrivacyView: ExpoView {
  var scopeToken = ""
  var presentationOpen = false
  private let curtain = CALayer()
  private var sealed = true
  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    curtain.backgroundColor = UIColor(red: 0.96, green: 0.95, blue: 0.95, alpha: 1).cgColor
    curtain.zPosition = 1_000_000
    layer.addSublayer(curtain)
    applyPrivacy(true)
    UnsaidPrivacyCoordinator.shared.attach(self)
  }
  override func didMoveToWindow() { super.didMoveToWindow(); UnsaidPrivacyCoordinator.shared.attach(self) }
  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin(); CATransaction.setDisableActions(true); curtain.frame = bounds; CATransaction.commit()
  }
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if sealed { return bounds.contains(point) ? self : nil }
    return super.hitTest(point, with: event)
  }
  func applyPrivacy(_ value: Bool) {
    sealed = value
    accessibilityElementsHidden = value
    CATransaction.begin(); CATransaction.setDisableActions(true)
    curtain.isHidden = !value; curtain.frame = bounds
    CATransaction.commit()
    if value { endEditing(true) }
  }
}

public final class UnsaidProtectionModule: Module {
  private var observations: [NSObjectProtocol] = []
  private var context: LAContext?
  private var pending: (id: String, scope: String, promise: Promise)?
  private func cancelAuthentication() {
    let previous = pending; pending = nil
    context?.invalidate(); context = nil
    previous?.promise.resolve(["status": "cancelled"])
  }
  private func authenticate(_ scope: String, _ promise: Promise) {
    guard pending == nil, UnsaidPrivacyCoordinator.shared.snapshot()["scope"] as? String == scope else { promise.resolve(["status": "cancelled"]); return }
    let context = LAContext()
    context.localizedCancelTitle = "Annuler"
    context.localizedFallbackTitle = "Utiliser le code du téléphone"
    context.touchIDAuthenticationAllowableReuseDuration = 0
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { promise.resolve(["status": "unavailable"]); return }
    let id = UUID().uuidString
    pending = (id, scope, promise); self.context = context
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Vérifie ton identité pour accéder à ton espace.") { [weak self] success, error in
      let receipt = UnsaidPrivacyCoordinator.shared.stamp(id)
      let safeStatus: String
      if let code = (error as? LAError)?.code, [.userCancel, .appCancel, .systemCancel, .userFallback].contains(code) { safeStatus = "cancelled" }
      else { safeStatus = "failure" }
      DispatchQueue.main.async {
        guard let self, let pending = self.pending, pending.id == id, pending.scope == scope else { return }
        self.pending = nil; self.context = nil
        if success, receipt.scope == scope, UnsaidPrivacyCoordinator.shared.authorize(receipt) {
          pending.promise.resolve(["status": "success", "receipt": receipt.dictionary])
        } else { pending.promise.resolve(["status": success ? "cancelled" : safeStatus]) }
      }
    }
  }
  public func definition() -> ModuleDefinition {
    Name("UnsaidProtection")
    Events("onPrivacy")
    OnCreate {
      UnsaidPrivacyCoordinator.shared.changed = { [weak self] state in self?.sendEvent("onPrivacy", state) }
      let center = NotificationCenter.default
      self.observations = [
        center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in UnsaidPrivacyCoordinator.shared.inactive() },
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in UnsaidPrivacyCoordinator.shared.background(); self?.cancelAuthentication() },
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in UnsaidPrivacyCoordinator.shared.foreground() }
      ]
    }
    OnDestroy {
      for observation in self.observations { NotificationCenter.default.removeObserver(observation) }
      self.observations.removeAll(); UnsaidPrivacyCoordinator.shared.changed = nil
      DispatchQueue.main.async { self.cancelAuthentication(); UnsaidPrivacyCoordinator.shared.seal(true) }
    }
    AsyncFunction("configureAsync") { (scope: String) in self.cancelAuthentication(); return UnsaidPrivacyCoordinator.shared.configure(scope) }.runOnQueue(.main)
    AsyncFunction("setPolicyAsync") { (scope: String, enabled: Bool) in UnsaidPrivacyCoordinator.shared.setPolicy(scope, enabled) }.runOnQueue(.main)
    AsyncFunction("authenticateAsync") { (scope: String, promise: Promise) in self.authenticate(scope, promise) }.runOnQueue(.main)
    AsyncFunction("cancelAuthenticationAsync") { self.cancelAuthentication() }.runOnQueue(.main)
    AsyncFunction("sealAsync") { (scope: String, required: Bool) in
      guard UnsaidPrivacyCoordinator.shared.snapshot()["scope"] as? String == scope else { return UnsaidPrivacyCoordinator.shared.snapshot() }
      return UnsaidPrivacyCoordinator.shared.seal(required)
    }.runOnQueue(.main)
    AsyncFunction("snapshotAsync") { UnsaidPrivacyCoordinator.shared.snapshot() }.runOnQueue(.main)
    AsyncFunction("acknowledgeSafeFrameAsync") { (scope: String, epoch: Int) in UnsaidPrivacyCoordinator.shared.acknowledge(scope, epoch) }.runOnQueue(.main)
    AsyncFunction("revealAsync") { (scope: String, epoch: Int, promptId: String?) in UnsaidPrivacyCoordinator.shared.reveal(scope, epoch, promptId) }.runOnQueue(.main)
    View(UnsaidPrivacyView.self) {
      Prop("scopeToken") { (view: UnsaidPrivacyView, value: String) in UnsaidPrivacyCoordinator.shared.tag(view, value) }
      Prop("presentationOpen") { (view: UnsaidPrivacyView, value: Bool) in UnsaidPrivacyCoordinator.shared.requestPresentation(view, value) }
    }
  }
}
