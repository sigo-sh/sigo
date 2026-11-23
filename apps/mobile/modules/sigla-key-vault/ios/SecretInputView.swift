import ExpoModulesCore
import UIKit

// 导入助记词 / 私钥的原生输入 view（SIGLA-1485）：秘密只在这只文本框与 `SecretInputStore` 里，JS 只收两个布尔
// （空 / 格式合法），提交时调视图函数 `stage` 换一次性句柄。
// - 关掉一切会把输入送出 App 进程或留痕的通道：自动纠错 / 拼写检查 / 自动大写 / 智能标点 / 联想与内联预测 /
//   Writing Tools、拖拽；编辑菜单只留「粘贴」（无复制 / 剪切 / 全选 / 查询 / 共享）。
// - 截屏 / 录屏只得空白：与助记词展示 view 同一个安全画布容器（`SecureContainerView`）。
// - `stage` 把文字转成 `Data` 交给暂存后立即清空文本框。UIKit 的文本存储是 Swift / ObjC 字符串、无法可靠清零——与
//   UniFFI 的 String 入参同一处已知限制（ADR-0177：秘密最终由 Rust 持有，这里尽量缩短驻留时间）。
// 第三方键盘（SIGLA-1494，审计包 L-7）：文本框**恒为** `isSecureTextEntry`——iOS 对 secure 输入对象只给系统键盘，
// 每次聚焦都按当下的 trait 判。显示 / 隐藏**不能**靠关 secure 实现：关掉后用户切到别的框再回来，第三方键盘就回来了
// （docs/spikes/ios-secure-entry-keyboard/FINDINGS.md 实测）。secure `UITextView` 本就明文显示、不清空、可粘贴，
// 所以「显示」就是它自己，「隐藏」由一只叠在上面的遮罩副本画圆点，原文字色置透明。切换按钮在原生里，JS 不知道当前态。
// 不走 App 级拒绝（`shouldAllowExtensionPointIdentifier`）：那会让全 App 的普通输入失去中日韩第三方输入法。
final class SecretInputView: ExpoView, UITextViewDelegate {
  let onInputState = EventDispatcher()

  var kind: SecretInputStore.Kind = .mnemonic { didSet { if kind != oldValue { reset() } } }
  /// 占位文案兼作读屏名（输入框没有可见 label）。
  var placeholder: String = "" {
    didSet {
      placeholderLabel.text = placeholder
      textView.accessibilityLabel = placeholder
    }
  }
  var textColor: UIColor = .label { didSet { applyConcealment() } }
  /// 显示 / 隐藏按钮的读屏名（随 App 语言，由 JS 传入）。
  var revealLabel: String = "" { didSet { applyConcealment() } }
  var concealLabel: String = "" { didSet { applyConcealment() } }
  var placeholderColor: UIColor = .tertiaryLabel {
    didSet {
      placeholderLabel.textColor = placeholderColor
      toggleButton.tintColor = placeholderColor
    }
  }
  var surfaceColor: UIColor = .secondarySystemBackground { didSet { container.backgroundColor = surfaceColor } }

  private let container = SecureContainerView()
  private let textView = PasteOnlyTextView()
  private let placeholderLabel = UILabel()
  /// 隐藏态下叠在文本框上的遮罩副本：同字体、同内边距、同换行，非空白字符换成圆点（等宽字体 ⇒ 折行与原文逐字对齐）。
  private let concealView = UITextView()
  private let toggleButton = UIButton(type: .system)
  private var concealed = false
  private var lastState: (empty: Bool, valid: Bool)?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    container.layer.cornerRadius = 12
    container.clipsToBounds = true
    addSubview(container)
    container.translatesAutoresizingMaskIntoConstraints = false

    textView.backgroundColor = .clear
    textView.font = .monospacedSystemFont(ofSize: 15, weight: .regular)
    textView.textContainerInset = Self.textInsets
    textView.autocorrectionType = .no
    textView.spellCheckingType = .no
    textView.autocapitalizationType = .none
    textView.smartQuotesType = .no
    textView.smartDashesType = .no
    textView.smartInsertDeleteType = .no
    textView.keyboardType = .asciiCapable
    textView.isSecureTextEntry = true
    // 「完成」键收键盘：助记词 / 私钥都不含换行，原生输入框不归 RN 的键盘避让管，不给收起口就会盖住吸底按钮。
    textView.returnKeyType = .done
    textView.textContentType = .none
    textView.dataDetectorTypes = []
    textView.allowsEditingTextAttributes = false
    if #available(iOS 17.0, *) { textView.inlinePredictionType = .no }
    if #available(iOS 18.0, *) { textView.writingToolsBehavior = .none }
    textView.textDragInteraction?.isEnabled = false
    textView.delegate = self
    textView.accessibilityIdentifier = "secret-input-field"

    concealView.backgroundColor = .clear
    concealView.font = textView.font
    concealView.textContainerInset = Self.textInsets
    concealView.isEditable = false
    concealView.isSelectable = false
    concealView.isUserInteractionEnabled = false
    concealView.isAccessibilityElement = false
    concealView.isHidden = true

    toggleButton.addTarget(self, action: #selector(toggleConcealment), for: .touchUpInside)
    toggleButton.accessibilityIdentifier = "secret-input-reveal-toggle"

    placeholderLabel.numberOfLines = 0
    placeholderLabel.font = .systemFont(ofSize: 15)
    placeholderLabel.isAccessibilityElement = false

    for child in [textView, concealView, placeholderLabel, toggleButton] {
      child.translatesAutoresizingMaskIntoConstraints = false
      container.contentView.addSubview(child)
    }
    NSLayoutConstraint.activate([
      container.topAnchor.constraint(equalTo: topAnchor),
      container.bottomAnchor.constraint(equalTo: bottomAnchor),
      container.leadingAnchor.constraint(equalTo: leadingAnchor),
      container.trailingAnchor.constraint(equalTo: trailingAnchor),
      textView.topAnchor.constraint(equalTo: container.contentView.topAnchor),
      textView.bottomAnchor.constraint(equalTo: container.contentView.bottomAnchor),
      textView.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor),
      textView.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor),
      concealView.topAnchor.constraint(equalTo: textView.topAnchor),
      concealView.bottomAnchor.constraint(equalTo: textView.bottomAnchor),
      concealView.leadingAnchor.constraint(equalTo: textView.leadingAnchor),
      concealView.trailingAnchor.constraint(equalTo: textView.trailingAnchor),
      placeholderLabel.topAnchor.constraint(equalTo: container.contentView.topAnchor, constant: 14),
      placeholderLabel.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor, constant: 15),
      placeholderLabel.trailingAnchor.constraint(equalTo: toggleButton.leadingAnchor, constant: -4),
      toggleButton.topAnchor.constraint(equalTo: container.contentView.topAnchor, constant: 4),
      toggleButton.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor, constant: -4),
      toggleButton.widthAnchor.constraint(equalToConstant: 44),
      toggleButton.heightAnchor.constraint(equalToConstant: 44),
    ])
    container.backgroundColor = surfaceColor
    applyConcealment()
  }

  /// 右侧留出切换按钮的位置，文字不钻到按钮底下。
  private static let textInsets = UIEdgeInsets(top: 14, left: 10, bottom: 14, right: 44)

  @objc private func toggleConcealment() {
    concealed.toggle()
    applyConcealment()
  }

  private func applyConcealment() {
    // 隐藏态把原文画成透明（光标 / 选区仍由 tintColor 画），遮罩副本接管可见文字；secure trait 两态都不动。
    textView.textColor = concealed ? .clear : textColor
    concealView.textColor = textColor
    concealView.isHidden = !concealed
    syncMask()
    toggleButton.setImage(UIImage(systemName: concealed ? "eye" : "eye.slash"), for: .normal)
    toggleButton.tintColor = placeholderColor
    toggleButton.accessibilityLabel = concealed ? revealLabel : concealLabel
  }

  private func syncMask() {
    guard concealed else { return }
    concealView.text = String((textView.text ?? "").map { $0.isWhitespace ? $0 : "•" })
    concealView.contentOffset = textView.contentOffset
  }

  /// RN 原生键盘避让回调（`KeyboardAvoidanceFocus`）：整只输入框露到键盘上方。
  @objc(reactUpdateResponderOffsetForScrollView:)
  func reactUpdateResponderOffset(forScrollView scrollView: UIView) {
    KeyboardAvoidanceFocus.report(self, isFocused: textView.isFirstResponder, to: scrollView)
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if scrollView === textView { concealView.contentOffset = textView.contentOffset }
  }

  func textViewDidChange(_ textView: UITextView) {
    publishState()
  }

  func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
    guard text == "\n" else { return true }
    textView.resignFirstResponder()
    return false
  }

  /// 视图函数：当前输入 → 一次性句柄，并清空文本框。格式不合法 ⇒ 对应的 invalid 错误码（不回显输入）。
  func stage() throws -> String {
    var input = Data((textView.text ?? "").utf8)
    defer { input.wipe() }
    guard KeyVaultService.isWellFormed(kind, input: input) else {
      throw kind == .mnemonic
        ? VaultException(.invalidMnemonic, "invalid mnemonic")
        : VaultException(.invalidPrivateKey, "invalid private key")
    }
    let handle = SecretInputStore.shared.stage(kind, secret: Data(input))
    reset()
    return handle
  }

  func reset() {
    textView.text = ""
    publishState()
  }

  private func publishState() {
    let text = textView.text ?? ""
    placeholderLabel.isHidden = !text.isEmpty
    syncMask()
    var input = Data(text.utf8)
    let state = (empty: text.isEmpty, valid: KeyVaultService.isWellFormed(kind, input: input))
    input.wipe()
    if let lastState, lastState == state { return }
    lastState = state
    onInputState(["empty": state.empty, "valid": state.valid])
  }
}

/// 编辑菜单只留「粘贴」：没有复制 / 剪切 / 全选 / 查询 / 共享 / 翻译，输入不会被选出去。
private final class PasteOnlyTextView: UITextView {
  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    action == #selector(paste(_:)) && super.canPerformAction(action, withSender: sender)
  }
}
