import ExpoModulesCore
import UIKit

// 私钥展示 view（ADR-0213）：凭导出会话 id 从 `BackupSessionStore` 取整串 `0x…`，在截屏防护容器里单块等宽渲染。
// 纯 UILabel、不可选中——复制只走模块的 `copyKeyExportSession`（原生写剪贴板），私钥不进 JS。
// 版式定死两行（66 字符对半折），JS 用同一组常量给 view 定高（RN 不会量原生内容）。
enum PrivateKeyLayout {
  static let lineHeight: CGFloat = 22
  static let lines = 2
  static let fontSize: CGFloat = 15
}

final class PrivateKeyDisplayView: ExpoView {
  let onSessionError = EventDispatcher()

  var sessionId: String? { didSet { if sessionId != oldValue { render() } } }
  var textColor: UIColor = .label { didSet { label.textColor = textColor } }

  private let container = SecureContainerView()
  private let label = UILabel()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    label.numberOfLines = PrivateKeyLayout.lines
    label.adjustsFontSizeToFitWidth = true
    label.minimumScaleFactor = 0.7
    label.isAccessibilityElement = true
    label.accessibilityIdentifier = "private-key-text"
    addSubview(container)
    container.translatesAutoresizingMaskIntoConstraints = false
    label.translatesAutoresizingMaskIntoConstraints = false
    container.contentView.addSubview(label)
    NSLayoutConstraint.activate([
      container.topAnchor.constraint(equalTo: topAnchor),
      container.bottomAnchor.constraint(equalTo: bottomAnchor),
      container.leadingAnchor.constraint(equalTo: leadingAnchor),
      container.trailingAnchor.constraint(equalTo: trailingAnchor),
      label.topAnchor.constraint(equalTo: container.contentView.topAnchor),
      label.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor),
      label.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor),
    ])
  }

  private func render() {
    label.attributedText = nil
    label.accessibilityLabel = nil
    guard let sessionId else { return }
    let hex: String
    do {
      hex = try BackupSessionStore.shared.privateKeyHex(sessionId)
    } catch {
      onSessionError(["code": VaultException.wrap(error).code])
      return
    }
    // 对半折成两行：每行 33 字符，窄屏靠 adjustsFontSizeToFitWidth 缩字而不是第三行（JS 定高按两行算）。
    let half = hex.index(hex.startIndex, offsetBy: hex.count / 2)
    let text = String(hex[..<half]) + "\n" + String(hex[half...])
    let style = NSMutableParagraphStyle()
    style.minimumLineHeight = PrivateKeyLayout.lineHeight
    style.maximumLineHeight = PrivateKeyLayout.lineHeight
    style.lineBreakMode = .byClipping
    label.attributedText = NSAttributedString(
      string: text,
      attributes: [
        .font: UIFont.monospacedSystemFont(ofSize: PrivateKeyLayout.fontSize, weight: .regular),
        .foregroundColor: textColor,
        .paragraphStyle: style,
      ])
    // 读屏逐字念十六进制（不念成单词）。
    label.accessibilityLabel = hex.map(String.init).joined(separator: " ")
  }
}
