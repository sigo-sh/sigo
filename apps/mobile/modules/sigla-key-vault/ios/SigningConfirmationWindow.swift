import LocalAuthentication
import UIKit

// 原生 WYSIWYS 确认面（SIGLA-1502，父票 SIGLA-1492 决策 1 / 9 / 16）：确认档整批签名的唯一放行口。
// - 独立 `UIWindow`，`windowLevel` 高于 RN 窗口与系统 alert 层：RN 的 Modal / 视图都画在自己的窗口里，够不到这里；
//   根控制器拒绝任何外来 `present`（RN `Alert` 等会挑 key window 的顶层控制器弹出），JS 无从遮挡、裁切或叠加。
// - 内容只来自 `ConfirmationContent`（Rust preview × 编译期文案）。通用样式（ADR-0250）先显示意图摘要：问句标题 / 主数额 /
//   流向 / 目的地址 / 能·不能·期限 / 警示 / 批次步骤，原始字段全部收在默认折叠的「Signature details」里；电脑发来的请求多一张
//   标「Reported by the computer」的发起方卡。配对登录批（ADR-0208 §3）换配对样式一屏，账户 / 范围由 Rust 摘要推出。
// - 按钮：主操作全宽在上，Cancel（ghost）在下；防误触等待期在主按钮底部用进度条示意；认证进行中 Cancel 置灰。
// - 确认按钮出现 1 s 后才可点（每次回到前台重新计时），防止上一屏的点按落进来。
// - user presence 由这个 view 发起：点确认 ⇒ `LAContext.evaluatePolicy`，成功后把这个已认证 context 交回调用方读 Keychain。
// - 截屏 / 录屏 / 镜像得到空白（`SecureContainerView`，与 Android `FLAG_SECURE` 对齐）。
// - 呈现不了（无前台 scene / 已有一个在亮）⇒ 抛错，失败关闭，无任何回落。
enum SigningConfirmationWindow {
  private static let lock = NSLock()
  private static var presenting = false
  /// 呈现期间持有窗口（UIWindow 不被 scene 强引用）。只在主线程读写。
  private static var window: UIWindow?

  /// 阻塞调用线程直到用户确认并通过 user presence（返回已认证 context，调用方用完 `invalidate`）或取消 / 认证失败（抛错）。
  /// 必须在后台线程调用（expo AsyncFunction 的队列）：呈现与认证都在主线程进行。
  static func confirm(_ content: ConfirmationContent) throws -> LAContext {
    guard !Thread.isMainThread else {
      throw VaultException(.internalError, "confirmation must not block the main thread", detail: "ConfirmationThread")
    }
    lock.lock()
    guard !presenting else {
      lock.unlock()
      throw VaultException(.invalidRequest, "another signing confirmation is in progress", detail: "ConfirmationBusy")
    }
    presenting = true
    lock.unlock()
    defer {
      lock.lock()
      presenting = false
      lock.unlock()
    }

    let done = DispatchSemaphore(value: 0)
    var outcome: Result<LAContext, VaultException> = .failure(unavailable())
    DispatchQueue.main.async {
      guard let scene = foregroundScene() else {
        done.signal()
        return
      }
      let previousKey = scene.windows.first(where: \.isKeyWindow)
      let overlay = UIWindow(windowScene: scene)
      overlay.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 1)
      overlay.rootViewController = SigningConfirmationViewController(content: content) { result in
        overlay.isHidden = true
        window = nil
        previousKey?.makeKey()
        outcome = result
        done.signal()
      }
      window = overlay
      overlay.makeKeyAndVisible()
    }
    done.wait()
    return try outcome.get()
  }

  private static func foregroundScene() -> UIWindowScene? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.first { $0.activationState == .foregroundActive }
      ?? scenes.first { $0.activationState == .foregroundInactive }
  }

  private static func unavailable() -> VaultException {
    VaultException(.internalError, "signing confirmation could not be presented", detail: "ConfirmationUnavailable")
  }
}

private final class SigningConfirmationViewController: UIViewController {
  /// 确认按钮出现后多久才可点。
  private static let armDelay: TimeInterval = 1.0
  /// 与 Rust `PREPARED_BATCH_TTL_MS`（5 min）同值：到点句柄已签不出，确认面自行收回，调用线程不会无限阻塞。
  private static let lifetime: TimeInterval = 5 * 60

  private let content: ConfirmationContent
  private var finish: ((Result<LAContext, VaultException>) -> Void)?
  private let confirmButton = UIButton(type: .system)
  private let cancelButton = UIButton(type: .system)
  private var armWork: DispatchWorkItem?
  /// 防误触进度条：主按钮底部 3pt，宽度在 `armDelay` 内线性涨满。
  private let armFill = UIView()
  private var armFillWidth: NSLayoutConstraint?
  private weak var armTrack: UIView?
  private let countdownLabel = UILabel()
  private var countdownTimer: Timer?
  private let shownAt = Date()

  init(content: ConfirmationContent, finish: @escaping (Result<LAContext, VaultException>) -> Void) {
    self.content = content
    self.finish = finish
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  // 外来呈现一律丢弃：RN `Alert` / 第三方 SDK 会对 key window 的顶层控制器 `present`，盖在确认面上就是覆盖攻击面。
  // 本控制器自己从不 present（系统认证面在系统进程里，不经这里）。completion 刻意不调：被拦下的呈现没有发生。
  override func present(
    _ viewControllerToPresent: UIViewController, animated flag: Bool, completion: (() -> Void)? = nil
  ) {}

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    view.accessibilityViewIsModal = true
    buildUI()
    registerLifecycleObservers()
  }

  /// 窗口开着时用户改了系统字号：版式（轴向 / 行高）全是构建期按字号定的，原地重建一遍才不会截断。
  /// 按钮实例与状态（禁用 / 认证中置灰）保留；非认证中重新计 1s 防误触。
  override func traitCollectionDidChange(_ previous: UITraitCollection?) {
    super.traitCollectionDidChange(previous)
    guard isViewLoaded,
      previous?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory
    else { return }
    buildUI()
    if finish != nil, cancelButton.isEnabled { rearm() }
  }

  private func buildUI() {
    view.subviews.forEach { $0.removeFromSuperview() }
    confirmButton.removeTarget(nil, action: nil, for: .allEvents)
    cancelButton.removeTarget(nil, action: nil, for: .allEvents)

    let secure = SecureContainerView()
    secure.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(secure)
    let guide = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      secure.topAnchor.constraint(equalTo: guide.topAnchor),
      secure.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
      secure.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      secure.trailingAnchor.constraint(equalTo: view.trailingAnchor),
    ])
    secure.contentView.backgroundColor = .systemBackground

    let scroll = UIScrollView()
    scroll.alwaysBounceVertical = true
    let body = UIStackView()
    body.axis = .vertical
    body.spacing = 20
    body.translatesAutoresizingMaskIntoConstraints = false
    scroll.addSubview(body)

    let title = Self.label(content.title, style: .title2, weight: .bold)
    title.accessibilityTraits = .header
    title.accessibilityIdentifier = "signing-confirmation-title"
    if let pairing = content.pairing {
      body.addArrangedSubview(title)
      addPairing(pairing, to: body)
    } else if let intent = content.intent {
      addIntent(intent, title: title, to: body)
    }

    let danger = content.intent?.risk == .grantOrIrreversible
    Self.styleConfirm(confirmButton, title: content.confirm, danger: danger)
    confirmButton.accessibilityIdentifier = "signing-confirm"
    confirmButton.addTarget(self, action: #selector(confirmTapped), for: .touchUpInside)
    Self.styleCancel(cancelButton, title: content.cancel)
    cancelButton.accessibilityIdentifier = "signing-cancel"
    cancelButton.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

    // 主按钮在上、全宽；进度条画在按钮底边（按钮是胶囊，裁到圆角里）
    let confirmHost = UIView()
    confirmHost.clipsToBounds = true
    confirmHost.layer.cornerRadius = 25
    confirmButton.translatesAutoresizingMaskIntoConstraints = false
    armFill.translatesAutoresizingMaskIntoConstraints = false
    armFill.backgroundColor = (danger ? Self.shortText : UIColor.systemBackground).withAlphaComponent(0.85)
    armFill.isUserInteractionEnabled = false
    armFill.isAccessibilityElement = false
    confirmHost.addSubview(confirmButton)
    confirmHost.addSubview(armFill)
    let fillWidth = armFill.widthAnchor.constraint(equalToConstant: 0)
    armFillWidth = fillWidth
    armTrack = confirmHost
    NSLayoutConstraint.activate([
      confirmButton.topAnchor.constraint(equalTo: confirmHost.topAnchor),
      confirmButton.bottomAnchor.constraint(equalTo: confirmHost.bottomAnchor),
      confirmButton.leadingAnchor.constraint(equalTo: confirmHost.leadingAnchor),
      confirmButton.trailingAnchor.constraint(equalTo: confirmHost.trailingAnchor),
      confirmButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 50),
      armFill.leadingAnchor.constraint(equalTo: confirmHost.leadingAnchor),
      armFill.bottomAnchor.constraint(equalTo: confirmHost.bottomAnchor),
      armFill.heightAnchor.constraint(equalToConstant: 3),
      fillWidth,
    ])
    let buttons = UIStackView(arrangedSubviews: [confirmHost, cancelButton])
    buttons.axis = .vertical
    buttons.spacing = 6

    let column = UIStackView(arrangedSubviews: [scroll, buttons])
    column.axis = .vertical
    column.spacing = 12
    column.translatesAutoresizingMaskIntoConstraints = false
    secure.contentView.addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: secure.contentView.topAnchor, constant: 16),
      column.bottomAnchor.constraint(equalTo: secure.contentView.bottomAnchor, constant: -12),
      column.leadingAnchor.constraint(equalTo: secure.contentView.leadingAnchor, constant: 20),
      column.trailingAnchor.constraint(equalTo: secure.contentView.trailingAnchor, constant: -20),
      body.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
      body.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
      body.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
      body.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
      body.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
    ])
    // 内容放不下时让滚动区收缩，按钮区永远整块在屏内（大字号下也不被挤出）
    scroll.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
    scroll.setContentHuggingPriority(.defaultLow, for: .vertical)
    buttons.setContentCompressionResistancePriority(.required, for: .vertical)
    // 重建发生在 trait 回调里，不立刻布局会沿用旧字号时的尺寸（滚动区与按钮区停在旧高度）
    view.setNeedsLayout()
    view.layoutIfNeeded()
  }

  private func registerLifecycleObservers() {
    NotificationCenter.default.addObserver(
      self, selector: #selector(rearm), name: UIApplication.didBecomeActiveNotification, object: nil)
    NotificationCenter.default.addObserver(
      self, selector: #selector(sceneGone), name: UIScene.didDisconnectNotification, object: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.lifetime) { [weak self] in
      self?.complete(.failure(VaultException(.invalidRequest, "prepared batch expired", detail: "BatchExpired")))
    }
    NotificationCenter.default.addObserver(
      self, selector: #selector(disarm), name: UIApplication.willResignActiveNotification, object: nil)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    rearm()
  }

  /// 禁用确认键并在 `armDelay` 后重新放开；进度条在这段时间内线性涨满。认证进行中（finish 已交出前按钮已禁用）不重新放开。
  @objc private func rearm() {
    disarm()
    armFill.alpha = 1
    armTrack?.layoutIfNeeded()
    armFillWidth?.constant = armTrack?.bounds.width ?? 0
    UIView.animate(withDuration: Self.armDelay, delay: 0, options: [.curveLinear, .beginFromCurrentState]) {
      self.armTrack?.layoutIfNeeded()
    }
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.finish != nil, self.cancelButton.isEnabled else { return }
      self.confirmButton.isEnabled = true
      self.confirmButton.alpha = 1
      self.armFill.alpha = 0
    }
    armWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.armDelay, execute: work)
  }

  @objc private func disarm() {
    armWork?.cancel()
    armWork = nil
    confirmButton.isEnabled = false
    confirmButton.alpha = 0.4
    // 归零：回到前台重新计时时进度条从头走
    armFill.layer.removeAllAnimations()
    armFillWidth?.constant = 0
    armTrack?.layoutIfNeeded()
  }

  /// scene 被系统收走（窗口随之失效）：按呈现失败收尾，不让调用线程挂着。
  @objc private func sceneGone(_ note: Notification) {
    guard note.object as? UIScene === view.window?.windowScene else { return }
    complete(.failure(VaultException(
      .internalError, "signing confirmation scene disconnected", detail: "ConfirmationUnavailable")))
  }

  @objc private func cancelTapped() {
    complete(.failure(VaultException(.userCanceled, "user canceled signing")))
  }

  @objc private func confirmTapped() {
    guard confirmButton.isEnabled else { return }
    disarm()
    armFill.alpha = 0
    cancelButton.isEnabled = false
    cancelButton.alpha = 0.4
    KeychainStore.evaluateUserPresence(reason: content.presenceReason) { [weak self] result in
      DispatchQueue.main.async { self?.complete(result) }
    }
  }

  private func complete(_ result: Result<LAContext, VaultException>) {
    guard let finish else { return }
    self.finish = nil
    NotificationCenter.default.removeObserver(self)
    armWork?.cancel()
    countdownTimer?.invalidate()
    finish(result)
  }

  // ───────── 布局 ─────────

  /// 签名详情（配对 / Bot 授权样式）：默认折叠，点标题行展开全部步骤的签名字段。
  private var details: UIStackView?
  private var detailsChevron: UIImageView?

  // ───────── 通用意图样式（ADR-0250） ─────────

  private func addIntent(_ intent: IntentScreen, title: UILabel, to body: UIStackView) {
    let danger = intent.risk == .grantOrIrreversible
    body.addArrangedSubview(vaultHeader(intent))

    // 意图区：图标底（danger 红底）→ 问句标题 → 主数额 → 流向
    let hero = UIStackView()
    hero.axis = .vertical
    hero.alignment = .center
    hero.spacing = 10
    let badge = UIView()
    badge.backgroundColor = danger ? UIColor.systemRed.withAlphaComponent(0.14) : .secondarySystemFill
    badge.layer.cornerRadius = 26
    badge.translatesAutoresizingMaskIntoConstraints = false
    let glyph = UIImageView(image: UIImage(systemName: intent.icon))
    glyph.tintColor = danger ? .systemRed : .label
    glyph.contentMode = .scaleAspectFit
    glyph.translatesAutoresizingMaskIntoConstraints = false
    glyph.isAccessibilityElement = false
    badge.addSubview(glyph)
    NSLayoutConstraint.activate([
      badge.widthAnchor.constraint(equalToConstant: 52), badge.heightAnchor.constraint(equalToConstant: 52),
      glyph.centerXAnchor.constraint(equalTo: badge.centerXAnchor),
      glyph.centerYAnchor.constraint(equalTo: badge.centerYAnchor),
      glyph.widthAnchor.constraint(equalToConstant: 24), glyph.heightAnchor.constraint(equalToConstant: 24),
    ])
    hero.addArrangedSubview(badge)
    title.textAlignment = .center
    hero.addArrangedSubview(title)
    if let amount = intent.amount {
      let value = Self.label(amount.value, style: .largeTitle, weight: .bold)
      value.accessibilityIdentifier = "signing-intent-amount"
      value.setContentCompressionResistancePriority(.required, for: .horizontal)
      let unit = Self.label(amount.unit, style: .title3, weight: .semibold)
      unit.textColor = .secondaryLabel
      unit.accessibilityIdentifier = "signing-intent-unit"
      let row = UIStackView(arrangedSubviews: [value, unit])
      row.alignment = .lastBaseline
      row.spacing = 6
      // 辅助功能字号下数额与单位上下排，不挤截断
      if traitCollection.preferredContentSizeCategory.isAccessibilityCategory {
        row.axis = .vertical
        row.alignment = .center
      }
      hero.addArrangedSubview(row)
    }
    if let flow = intent.flow {
      let from = Self.label(flow.from, style: .footnote, weight: .semibold)
      let arrow = UIImageView(image: UIImage(systemName: "chevron.right"))
      arrow.tintColor = .tertiaryLabel
      arrow.setContentHuggingPriority(.required, for: .horizontal)
      let to = Self.label(flow.to, style: .footnote, weight: .semibold)
      let pill = UIStackView(arrangedSubviews: [from, arrow, to])
      pill.alignment = .center
      pill.spacing = 8
      pill.isLayoutMarginsRelativeArrangement = true
      pill.layoutMargins = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)
      pill.backgroundColor = .secondarySystemFill
      pill.layer.cornerRadius = 14
      pill.accessibilityIdentifier = "signing-intent-flow"
      hero.addArrangedSubview(pill)
    }
    body.addArrangedSubview(hero)

    if let requester = intent.requester {
      let computer = Self.label(requester.computer, style: .headline, weight: .bold)
      computer.accessibilityIdentifier = "signing-requester-computer"
      let location = Self.label(requester.location, style: .subheadline, weight: .regular)
      location.textColor = requester.locationIsWarning ? .systemOrange : .secondaryLabel
      location.accessibilityIdentifier = "signing-requester-location"
      let reported = Self.label(requester.reportedBy, style: .caption1, weight: .regular)
      reported.textColor = .tertiaryLabel
      reported.accessibilityIdentifier = "signing-requester-reported"
      body.addArrangedSubview(Self.card([Self.cardSection([computer, location, reported], spacing: 2)]))
    }

    if let destination = intent.destination {
      let label = Self.label(destination.label, style: .caption1, weight: .regular)
      label.textColor = .secondaryLabel
      let address = UILabel()
      address.numberOfLines = 0
      address.lineBreakMode = .byWordWrapping
      address.adjustsFontForContentSizeCategory = true
      address.accessibilityIdentifier = "signing-intent-destination"
      // 组间是空格，按组换行；首末组加重
      let font = UIFontMetrics(forTextStyle: .body).scaledFont(
        for: .monospacedSystemFont(ofSize: 17, weight: .regular))
      let bold = UIFontMetrics(forTextStyle: .body).scaledFont(
        for: .monospacedSystemFont(ofSize: 17, weight: .bold))
      let text = NSMutableAttributedString()
      for (index, group) in destination.groups.enumerated() {
        let strong = index == 0 || index == destination.groups.count - 1
        text.append(
          NSAttributedString(
            string: group + (index < destination.groups.count - 1 ? " " : ""),
            attributes: [.font: strong ? bold : font, .foregroundColor: strong ? UIColor.label : UIColor.secondaryLabel]))
      }
      address.attributedText = text
      address.accessibilityLabel = destination.groups.joined(separator: " ")
      let card = Self.card([Self.cardSection([label, address], spacing: 8)])
      if danger {
        card.layer.borderWidth = 1
        card.layer.borderColor = UIColor.systemRed.withAlphaComponent(0.4).cgColor
      }
      body.addArrangedSubview(card)
    }

    if !intent.facts.isEmpty {
      let rows = intent.facts.enumerated().map { index, fact -> UIView in
        let key = Self.label(fact.label, style: .subheadline, weight: .regular)
        key.textColor = .secondaryLabel
        let value = Self.label(fact.value, style: .callout, weight: .semibold)
        value.textAlignment = .right
        value.accessibilityIdentifier = "signing-intent-fact-\(index)"
        let row = UIStackView(arrangedSubviews: [key, value])
        row.spacing = 12
        row.alignment = .firstBaseline
        if traitCollection.preferredContentSizeCategory.isAccessibilityCategory {
          row.axis = .vertical
          row.alignment = .leading
          value.textAlignment = .natural
        }
        return Self.cardSection([row], spacing: 0)
      }
      body.addArrangedSubview(Self.card(rows))
    }

    if !intent.scope.isEmpty {
      body.addArrangedSubview(scopeCard(intent.scope, idPrefix: "signing-intent-scope"))
    }

    if let warning = intent.warning {
      let tint: UIColor = warning.isDanger ? .systemRed : .systemOrange
      let title = Self.label(warning.title, style: .subheadline, weight: .semibold)
      title.textColor = tint
      title.accessibilityIdentifier = "signing-intent-warning"
      var lines: [UIView] = [title]
      if let body = warning.body {
        let text = Self.label(body, style: .footnote, weight: .regular)
        text.textColor = .secondaryLabel
        text.accessibilityIdentifier = "signing-intent-warning-body"
        lines.append(text)
      }
      let callout = Self.cardSection(lines, spacing: 2)
      callout.backgroundColor = tint.withAlphaComponent(0.12)
      callout.layer.cornerRadius = 12
      callout.clipsToBounds = true
      body.addArrangedSubview(callout)
    }

    if let batch = intent.batch {
      let header = Self.label(batch.title, style: .footnote, weight: .semibold)
      header.textColor = .secondaryLabel
      let count = Self.label(batch.count, style: .footnote, weight: .semibold)
      count.textColor = .secondaryLabel
      count.accessibilityIdentifier = "signing-batch-count"
      let caption = Self.label(batch.caption, style: .footnote, weight: .regular)
      caption.textColor = .secondaryLabel
      let headerRow = UIStackView(arrangedSubviews: [header, count, UIView(), caption])
      headerRow.spacing = 6
      headerRow.alignment = .firstBaseline
      if traitCollection.preferredContentSizeCategory.isAccessibilityCategory { headerRow.axis = .vertical }
      let rows = batch.steps.enumerated().map { index, step -> UIView in
        let number = Self.label(String(index + 1), style: .caption1, weight: .bold)
        number.textAlignment = .center
        number.backgroundColor = .secondarySystemFill
        number.layer.cornerRadius = 11
        number.clipsToBounds = true
        number.setContentHuggingPriority(.required, for: .horizontal)
        number.widthAnchor.constraint(greaterThanOrEqualToConstant: 22).isActive = true
        number.heightAnchor.constraint(greaterThanOrEqualToConstant: 22).isActive = true
        let text = Self.label(step, style: .subheadline, weight: .regular)
        text.accessibilityIdentifier = "signing-batch-step-\(index)"
        let row = UIStackView(arrangedSubviews: [number, text])
        row.spacing = 12
        row.alignment = .center
        return Self.cardSection([row], spacing: 0)
      }
      let wrapper = UIStackView(arrangedSubviews: [headerRow, Self.card(rows)])
      wrapper.axis = .vertical
      wrapper.spacing = 8
      body.addArrangedSubview(wrapper)
    }

    addDetails(title: intent.detailsTitle, identifier: "signing-intent-details", to: body)
  }

  /// 金库标识 + 本批剩余有效时间（与 Rust `PREPARED_BATCH_TTL_MS` 同值，到点确认面自行收回）。
  private func vaultHeader(_ intent: IntentScreen) -> UIView {
    let lock = UIImageView(image: UIImage(systemName: "lock.fill"))
    lock.tintColor = .secondaryLabel
    lock.contentMode = .scaleAspectFit
    lock.setContentHuggingPriority(.required, for: .horizontal)
    lock.isAccessibilityElement = false
    let name = Self.label(intent.vaultName, style: .caption1, weight: .semibold)
    name.textColor = .secondaryLabel
    name.accessibilityIdentifier = "signing-vault-name"
    let expires = Self.label(intent.expiresIn, style: .caption1, weight: .regular)
    expires.textColor = .tertiaryLabel
    expires.setContentHuggingPriority(.required, for: .horizontal)
    countdownLabel.font = UIFont.monospacedDigitSystemFont(
      ofSize: UIFont.preferredFont(forTextStyle: .caption1).pointSize, weight: .regular)
    countdownLabel.adjustsFontForContentSizeCategory = true
    countdownLabel.textColor = .tertiaryLabel
    countdownLabel.setContentHuggingPriority(.required, for: .horizontal)
    countdownLabel.accessibilityIdentifier = "signing-expires-in"
    updateCountdown()
    // 字号变化会重建版式再走到这里：先停旧计时器，避免重复 repeating Timer 泄漏
    countdownTimer?.invalidate()
    let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.updateCountdown() }
    RunLoop.main.add(timer, forMode: .common)
    countdownTimer = timer
    let row = UIStackView(arrangedSubviews: [lock, name, expires, countdownLabel])
    row.spacing = 6
    row.alignment = .firstBaseline
    if traitCollection.preferredContentSizeCategory.isAccessibilityCategory { row.axis = .vertical; row.alignment = .leading }
    return row
  }

  private func updateCountdown() {
    let remaining = max(0, Int((Self.lifetime - Date().timeIntervalSince(shownAt)).rounded(.up)))
    countdownLabel.text = String(format: "%d:%02d", remaining / 60, remaining % 60)
  }

  private func addPairing(_ pairing: PairingConfirmation, to body: UIStackView) {
    // 电脑卡（非签名上下文）+ 账户行（Rust 地址）+ 顶替行
    var request: [UIView] = []
    let computer = Self.label(pairing.computer, style: .headline, weight: .bold)
    computer.accessibilityIdentifier = "signing-pairing-computer"
    let location = Self.label(pairing.location, style: .subheadline, weight: .regular)
    location.textColor = pairing.locationIsWarning ? .systemOrange : .secondaryLabel
    location.accessibilityIdentifier = "signing-pairing-location"
    var computerLines: [UIView] = [computer, location]
    if let check = pairing.checkComputer {
      let text = Self.label(check, style: .footnote, weight: .semibold)
      text.textColor = .systemOrange
      text.accessibilityIdentifier = "signing-pairing-check-computer"
      computerLines.append(text)
    }
    let reported = Self.label(pairing.reportedBy, style: .caption1, weight: .regular)
    reported.textColor = .tertiaryLabel
    computerLines.append(reported)
    request.append(Self.cardSection(computerLines, spacing: 2))

    // 账户名（本机标签）与地址（Rust）分两行，不混排
    let accountLabel = Self.label(pairing.accountLabel, style: .caption1, weight: .regular)
    accountLabel.textColor = .secondaryLabel
    var accountLines: [UIView] = [accountLabel]
    if let name = pairing.accountName {
      let text = Self.label(name, style: .body, weight: .semibold)
      text.accessibilityIdentifier = "signing-pairing-account-name"
      accountLines.append(text)
    }
    let address = UILabel()
    address.text = pairing.accountAddress
    address.numberOfLines = 0
    address.adjustsFontForContentSizeCategory = true
    address.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(
      for: .monospacedSystemFont(ofSize: UIFont.preferredFont(forTextStyle: .footnote).pointSize, weight: .regular))
    address.textColor = .secondaryLabel
    address.accessibilityIdentifier = "signing-pairing-account"
    accountLines.append(address)
    request.append(Self.cardSection(accountLines, spacing: 2))

    if let replacement = pairing.replacement {
      let label = Self.label(replacement.label, style: .caption1, weight: .semibold)
      label.textColor = .systemOrange
      let computer = Self.label(replacement.computer, style: .body, weight: .semibold)
      computer.accessibilityIdentifier = "signing-pairing-replaced"
      let reason = Self.label(replacement.reason, style: .caption1, weight: .regular)
      reason.textColor = .secondaryLabel
      request.append(Self.cardSection([label, computer, reason], spacing: 2))
    }
    body.addArrangedSubview(Self.card(request))

    // 范围卡（Rust 摘要推出）
    body.addArrangedSubview(scopeCard(pairing.scope, idPrefix: "signing-pairing-scope"))
    addDetails(title: pairing.detailsTitle, identifier: "signing-pairing-details", to: body)
  }

  /// 范围卡：每行一个 SF 符号（允许 / 不允许 / 期限）+ 文案。
  private func scopeCard(_ lines: [PairingScopeLine], idPrefix: String) -> UIView {
    let scope = lines.enumerated().map { index, line -> UIView in
      let (symbol, tint): (String, UIColor) =
        switch line.kind {
        case .allowed: ("checkmark", .systemGreen)
        case .denied: ("xmark", .systemRed)
        case .duration: ("clock", .secondaryLabel)
        }
      let icon = UIImageView(image: UIImage(systemName: symbol))
      icon.tintColor = tint
      icon.contentMode = .scaleAspectFit
      icon.setContentHuggingPriority(.required, for: .horizontal)
      icon.widthAnchor.constraint(equalToConstant: 16).isActive = true
      let text = Self.label(line.text, style: .subheadline, weight: .regular)
      text.accessibilityIdentifier = "\(idPrefix)-\(index)"
      let row = UIStackView(arrangedSubviews: [icon, text])
      row.spacing = 10
      row.alignment = .center
      return row
    }
    return Self.card([Self.cardSection(scope, spacing: 10)])
  }

  /// 签名详情：默认折叠，点标题行展开全部步骤的签名字段。
  private func addDetails(title detailsTitle: String, identifier: String, to body: UIStackView) {
    // 建号确认面没有签名内容（SIG-232）：不出空的「签名详情」
    guard !content.steps.isEmpty else { return }
    let toggle = UIButton(type: .system)
    toggle.accessibilityIdentifier = identifier
    toggle.addTarget(self, action: #selector(toggleDetails), for: .touchUpInside)
    let title = Self.label(detailsTitle, style: .subheadline, weight: .semibold)
    title.isUserInteractionEnabled = false
    let chevron = UIImageView(image: UIImage(systemName: "chevron.right"))
    chevron.tintColor = .tertiaryLabel
    chevron.setContentHuggingPriority(.required, for: .horizontal)
    let header = UIStackView(arrangedSubviews: [title, chevron])
    header.alignment = .center
    header.isUserInteractionEnabled = false
    header.translatesAutoresizingMaskIntoConstraints = false
    toggle.addSubview(header)
    NSLayoutConstraint.activate([
      header.topAnchor.constraint(equalTo: toggle.topAnchor, constant: 12),
      header.bottomAnchor.constraint(equalTo: toggle.bottomAnchor, constant: -12),
      header.leadingAnchor.constraint(equalTo: toggle.leadingAnchor, constant: 14),
      header.trailingAnchor.constraint(equalTo: toggle.trailingAnchor, constant: -14),
    ])
    toggle.accessibilityLabel = detailsTitle
    let steps = UIStackView(arrangedSubviews: content.steps.enumerated().map { stepView($1, index: $0) })
    steps.axis = .vertical
    steps.spacing = 20
    steps.isLayoutMarginsRelativeArrangement = true
    steps.layoutMargins = UIEdgeInsets(top: 4, left: 14, bottom: 14, right: 14)
    steps.isHidden = true
    details = steps
    detailsChevron = chevron
    body.addArrangedSubview(Self.card([toggle, steps]))
  }

  @objc private func toggleDetails(_ sender: UIButton) {
    guard let details else { return }
    details.isHidden.toggle()
    detailsChevron?.image = UIImage(systemName: details.isHidden ? "chevron.right" : "chevron.down")
    UIAccessibility.post(notification: .layoutChanged, argument: details.isHidden ? sender : details)
  }

  /// 圆角卡片：分节之间一条细线。
  private static func card(_ sections: [UIView]) -> UIView {
    let stack = UIStackView()
    stack.axis = .vertical
    for (index, section) in sections.enumerated() {
      if index > 0 {
        let line = UIView()
        line.backgroundColor = .separator
        line.heightAnchor.constraint(equalToConstant: 1 / max(UITraitCollection.current.displayScale, 1)).isActive = true
        stack.addArrangedSubview(line)
      }
      stack.addArrangedSubview(section)
    }
    stack.backgroundColor = .secondarySystemBackground
    stack.layer.cornerRadius = 12
    stack.clipsToBounds = true
    return stack
  }

  private static func cardSection(_ views: [UIView], spacing: CGFloat) -> UIView {
    let stack = UIStackView(arrangedSubviews: views)
    stack.axis = .vertical
    stack.spacing = spacing
    stack.isLayoutMarginsRelativeArrangement = true
    stack.layoutMargins = UIEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
    return stack
  }

  private func stepView(_ step: ConfirmationStep, index: Int) -> UIView {
    let stack = UIStackView()
    stack.axis = .vertical
    stack.spacing = 12
    let heading =
      content.steps.count > 1
      ? "\(content.stepLabel) \(index + 1) / \(content.steps.count) · \(step.title)" : step.title
    let header = Self.label(heading, style: .headline, weight: .semibold)
    header.accessibilityTraits = .header
    header.accessibilityIdentifier = "signing-step-\(index)-title"
    stack.addArrangedSubview(header)
    for warning in step.warnings {
      let text = Self.label(warning, style: .subheadline, weight: .semibold)
      text.textColor = .systemRed
      text.accessibilityIdentifier = "signing-step-\(index)-warning"
      stack.addArrangedSubview(text)
    }
    for row in step.rows {
      stack.addArrangedSubview(rowView(row, step: index))
    }
    return stack
  }

  private func rowView(_ row: ConfirmationRow, step: Int) -> UIView {
    let stack = UIStackView()
    stack.axis = .vertical
    stack.spacing = 2
    let label = Self.label(row.label, style: .footnote, weight: .regular)
    label.textColor = .secondaryLabel
    stack.addArrangedSubview(label)
    let value = UILabel()
    value.text = row.value
    value.numberOfLines = 0
    // 地址按组换行（组间是空格），不在组中间断开；超宽的无空格串 UILabel 仍会按字符折行
    value.lineBreakMode = .byWordWrapping
    value.adjustsFontForContentSizeCategory = true
    value.font =
      row.monospaced
      ? UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 16, weight: .regular))
      : UIFont.preferredFont(forTextStyle: .body)
    value.accessibilityIdentifier = "signing-step-\(step)-field-\(row.field)"
    stack.addArrangedSubview(value)
    if let caption = row.caption {
      let note = Self.label(caption, style: .footnote, weight: row.captionIsWarning ? .semibold : .regular)
      note.textColor = row.captionIsWarning ? .systemRed : .secondaryLabel
      note.lineBreakMode = .byWordWrapping
      note.accessibilityIdentifier = "signing-step-\(step)-caption-\(row.field)"
      stack.addArrangedSubview(note)
    }
    stack.isAccessibilityElement = false
    return stack
  }

  private static func label(_ text: String, style: UIFont.TextStyle, weight: UIFont.Weight) -> UILabel {
    let label = UILabel()
    label.text = text
    label.numberOfLines = 0
    label.adjustsFontForContentSizeCategory = true
    // 基准取默认字号档再交给 UIFontMetrics 缩放：preferredFont 本身已按当前档放大，再缩放一次会放大两遍
    let base = UIFont.preferredFont(
      forTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large))
    label.font = UIFontMetrics(forTextStyle: style).scaledFont(
      for: .systemFont(ofSize: base.pointSize, weight: weight))
    return label
  }

  /// design-tokens 的 short（暗 #f6465d / 亮 #d62144）与 short-wash（rgba(246,70,93,0.2)，两档同值）。
  private static let shortText = UIColor { trait in
    trait.userInterfaceStyle == .dark
      ? UIColor(red: 0xF6 / 255, green: 0x46 / 255, blue: 0x5D / 255, alpha: 1)
      : UIColor(red: 0xD6 / 255, green: 0x21 / 255, blue: 0x44 / 255, alpha: 1)
  }
  private static let shortWash = UIColor(red: 0xF6 / 255, green: 0x46 / 255, blue: 0x5D / 255, alpha: 0.2)

  /// 主按钮：全宽胶囊；danger 档（授权他人 / 不可撤销）用 short-wash 底 + short 字，其余 accent。字号随 Dynamic Type，放大后可折行不截断。
  private static func styleConfirm(_ button: UIButton, title: String, danger: Bool) {
    var config = UIButton.Configuration.filled()
    config.cornerStyle = .capsule
    // 非 danger：design-tokens 的 primary（label 色）+ primary-foreground（背景色），Sigla 无品牌主色（ADR-0118）
    // danger：short-wash 底 + short 字（同设计稿 MobileButton danger）
    config.baseBackgroundColor = danger ? Self.shortWash : .label
    config.baseForegroundColor = danger ? Self.shortText : .systemBackground
    config.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 20, bottom: 14, trailing: 20)
    config.attributedTitle = AttributedString(
      title, attributes: AttributeContainer([.font: UIFont.preferredFont(forTextStyle: .headline)]))
    config.titleLineBreakMode = .byWordWrapping
    button.configuration = config
    button.titleLabel?.numberOfLines = 0
    button.titleLabel?.textAlignment = .center
    button.titleLabel?.adjustsFontForContentSizeCategory = true
  }

  /// Cancel：ghost（无底色），在主按钮下方。
  private static func styleCancel(_ button: UIButton, title: String) {
    var config = UIButton.Configuration.plain()
    config.baseForegroundColor = .label
    config.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 20, bottom: 10, trailing: 20)
    config.attributedTitle = AttributedString(
      title, attributes: AttributeContainer([.font: UIFont.preferredFont(forTextStyle: .body)]))
    button.configuration = config
    button.titleLabel?.numberOfLines = 0
    button.titleLabel?.textAlignment = .center
    button.titleLabel?.adjustsFontForContentSizeCategory = true
  }
}
