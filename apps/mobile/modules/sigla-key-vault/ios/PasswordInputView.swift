import ExpoModulesCore
import UIKit

// 云备份密码的原生输入 view（SIGLA-1486）：密码只在这两只文本框与 `SecretInputStore` 里，JS 只收强度档与布尔，
// 提交时调视图函数 `stage` 换一次性句柄（再交给 enableCloudBackup / restoreCloudBackups）。
// - `create` 模式：密码 + 确认两框；强度由 Rust（≥ 9 字符 + zxcvbn ≥ 3，同封装时的判官）逐键评估，两框一致才算合法。
// - `enter` 模式：一框，非空即可提交（对错只有打开信封时才知道，且不区分原因）。
// - 安全文本框：系统自带截屏遮挡、禁复制；关掉自动填充与「存储密码」联想（`textContentType = nil`、无用户名框），
//   免得系统密码管理器把密码另存一份——「密码不落盘、忘了即作废」（ADR-0177 决策 5）。粘贴保留（密码管理器取用）。
// - `stage` 后两框立即清空。UIKit 文本存储无法可靠清零，同 SecretInputView 的已知限制。
final class PasswordInputView: ExpoView, UITextFieldDelegate {
  enum Mode: String {
    case create
    case enter
  }

  let onPasswordState = EventDispatcher()

  var mode: Mode = .enter {
    didSet {
      guard mode != oldValue else { return }
      confirmField.isHidden = mode != .create
      reset()
    }
  }
  var placeholder: String = "" {
    didSet {
      passwordField.placeholder = placeholder
      passwordField.accessibilityLabel = placeholder
      applyPlaceholderColor()
    }
  }
  var confirmPlaceholder: String = "" {
    didSet {
      confirmField.placeholder = confirmPlaceholder
      confirmField.accessibilityLabel = confirmPlaceholder
      applyPlaceholderColor()
    }
  }
  var textColor: UIColor = .label {
    didSet { [passwordField, confirmField].forEach { $0.textColor = textColor } }
  }
  var placeholderColor: UIColor = .tertiaryLabel { didSet { applyPlaceholderColor() } }
  var surfaceColor: UIColor = .secondarySystemBackground {
    didSet { [passwordField, confirmField].forEach { $0.backgroundColor = surfaceColor } }
  }

  private let stack = UIStackView()
  private let passwordField = PasswordField()
  private let confirmField = PasswordField()
  private var lastState: [String: AnyHashable]?

  static let fieldHeight: CGFloat = 52
  static let gap: CGFloat = 12

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    stack.axis = .vertical
    stack.spacing = Self.gap
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: topAnchor),
      stack.leadingAnchor.constraint(equalTo: leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    for (field, id) in [(passwordField, "password-input-field"), (confirmField, "password-confirm-field")] {
      field.isSecureTextEntry = true
      field.textContentType = nil
      field.autocorrectionType = .no
      field.spellCheckingType = .no
      field.autocapitalizationType = .none
      field.smartQuotesType = .no
      field.smartDashesType = .no
      field.smartInsertDeleteType = .no
      if #available(iOS 17.0, *) { field.inlinePredictionType = .no }
      field.font = .systemFont(ofSize: 16)
      field.layer.cornerRadius = 12
      field.clipsToBounds = true
      field.backgroundColor = surfaceColor
      field.textColor = textColor
      field.accessibilityIdentifier = id
      field.delegate = self
      field.addTarget(self, action: #selector(textChanged), for: .editingChanged)
      field.heightAnchor.constraint(equalToConstant: Self.fieldHeight).isActive = true
      stack.addArrangedSubview(field)
    }
    passwordField.returnKeyType = .next
    confirmField.returnKeyType = .done
    confirmField.isHidden = true
  }

  /// RN 原生键盘避让回调（`KeyboardAvoidanceFocus`）：露出聚焦的那一格（密码 / 确认）。
  @objc(reactUpdateResponderOffsetForScrollView:)
  func reactUpdateResponderOffset(forScrollView scrollView: UIView) {
    let focused = [passwordField, confirmField].first { $0.isFirstResponder }
    guard let focused else { return }
    KeyboardAvoidanceFocus.report(focused, isFocused: true, to: scrollView)
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    if textField === passwordField, mode == .create {
      confirmField.becomeFirstResponder()
    } else {
      textField.resignFirstResponder()
    }
    return false
  }

  @objc private func textChanged() {
    publishState()
  }

  /// 视图函数：当前密码 → 一次性句柄，并清空输入框。不合法（create：不够强 / 两次不一致；enter：空）⇒ 抛错，不留句柄。
  func stage() throws -> String {
    var password = Data((passwordField.text ?? "").utf8)
    defer { password.wipe() }
    switch mode {
    case .create:
      var confirm = Data((confirmField.text ?? "").utf8)
      defer { confirm.wipe() }
      guard assessBackupPassword(password: String(decoding: password, as: UTF8.self)).acceptable else {
        throw VaultException(.weakPassword, "backup password too weak")
      }
      guard password == confirm else {
        throw VaultException(.invalidRequest, "passwords do not match", detail: "PasswordMismatch")
      }
    case .enter:
      guard !password.isEmpty else {
        throw VaultException(.invalidRequest, "password is empty", detail: "EmptyPassword")
      }
    }
    let handle = SecretInputStore.shared.stage(.backupPassword, secret: Data(password))
    reset()
    return handle
  }

  func reset() {
    passwordField.text = ""
    confirmField.text = ""
    publishState()
  }

  private func applyPlaceholderColor() {
    for field in [passwordField, confirmField] {
      field.attributedPlaceholder = NSAttributedString(
        string: field.placeholder ?? "", attributes: [.foregroundColor: placeholderColor])
    }
  }

  private func publishState() {
    let password = passwordField.text ?? ""
    let state: [String: AnyHashable]
    switch mode {
    case .create:
      let assessment = assessBackupPassword(password: password)
      let confirm = confirmField.text ?? ""
      state = [
        "empty": password.isEmpty,
        "longEnough": assessment.longEnough,
        "score": Int(assessment.score),
        "strong": assessment.acceptable,
        "confirmEmpty": confirm.isEmpty,
        "matches": !confirm.isEmpty && confirm == password,
        "valid": assessment.acceptable && confirm == password,
      ]
    case .enter:
      state = ["empty": password.isEmpty, "valid": !password.isEmpty]
    }
    if let lastState, lastState == state { return }
    lastState = state
    onPasswordState(state)
  }
}

/// 带内边距的安全文本框；编辑菜单只留「粘贴」。
private final class PasswordField: UITextField {
  private let inset = UIEdgeInsets(top: 0, left: 14, bottom: 0, right: 14)

  override func textRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: inset) }
  override func editingRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: inset) }
  override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: inset) }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    action == #selector(paste(_:)) && super.canPerformAction(action, withSender: sender)
  }
}
