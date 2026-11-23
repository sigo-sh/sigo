import ExpoModulesCore
import UIKit

// 助记词展示 view（SIGLA-1483）：凭备份会话 id 从 `BackupSessionStore` 取词，在截屏防护容器里排成两列编号格。
// 纯 UILabel、不可选中、无复制入口——词不进剪贴板、不进 JS。会话无效时发 `onSessionError`（JS 退回重开会话）。
// 版式定死：每行高 `MnemonicLayout.rowHeight`、行距 `rowSpacing`，JS 按词数算出 view 高度（RN 不会量原生内容）。
enum MnemonicLayout {
  static let rowHeight: CGFloat = 44
  static let rowSpacing: CGFloat = 8
  static let columnSpacing: CGFloat = 8
  static let cornerRadius: CGFloat = 10
}

final class MnemonicDisplayView: ExpoView {
  let onSessionError = EventDispatcher()

  var sessionId: String? { didSet { if sessionId != oldValue { render() } } }
  // 换色只重着色、不重取词（取词要过 Rust 且会对过期会话报错）。
  var textColor: UIColor = .label { didSet { restyle() } }
  var mutedColor: UIColor = .secondaryLabel { didSet { restyle() } }
  var surfaceColor: UIColor = .secondarySystemBackground { didSet { restyle() } }

  private var cells: [(box: UIView, number: UILabel, word: UILabel)] = []

  private let container = SecureContainerView()
  private let grid = UIStackView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    grid.axis = .vertical
    grid.spacing = MnemonicLayout.rowSpacing
    grid.alignment = .fill
    grid.distribution = .fill
    addSubview(container)
    container.translatesAutoresizingMaskIntoConstraints = false
    grid.translatesAutoresizingMaskIntoConstraints = false
    container.contentView.addSubview(grid)
    NSLayoutConstraint.activate([
      container.topAnchor.constraint(equalTo: topAnchor),
      container.bottomAnchor.constraint(equalTo: bottomAnchor),
      container.leadingAnchor.constraint(equalTo: leadingAnchor),
      container.trailingAnchor.constraint(equalTo: trailingAnchor),
      grid.topAnchor.constraint(equalTo: container.contentView.topAnchor),
      grid.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor),
      grid.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor),
    ])
  }

  private func render() {
    grid.arrangedSubviews.forEach { $0.removeFromSuperview() }
    cells = []
    guard let sessionId else { return }
    let words: [String]
    do {
      words = try BackupSessionStore.shared.words(sessionId)
    } catch {
      onSessionError(["code": VaultException.wrap(error).code])
      return
    }
    let rows = (words.count + 1) / 2
    for row in 0..<rows {
      let line = UIStackView()
      line.axis = .horizontal
      line.spacing = MnemonicLayout.columnSpacing
      line.distribution = .fillEqually
      line.heightAnchor.constraint(equalToConstant: MnemonicLayout.rowHeight).isActive = true
      // 先列后行：左列 1…n/2、右列 n/2+1…n，与纸面抄写顺序一致。
      for column in 0..<2 {
        let index = column * rows + row
        line.addArrangedSubview(index < words.count ? cell(number: index + 1, word: words[index]) : UIView())
      }
      grid.addArrangedSubview(line)
    }
    restyle()
  }

  private func restyle() {
    for cell in cells {
      cell.box.backgroundColor = surfaceColor
      cell.number.textColor = mutedColor
      cell.word.textColor = textColor
    }
  }

  private func cell(number: Int, word: String) -> UIView {
    let box = UIView()
    box.layer.cornerRadius = MnemonicLayout.cornerRadius
    let numberLabel = UILabel()
    numberLabel.text = "\(number)"
    numberLabel.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
    numberLabel.textAlignment = .right
    let wordLabel = UILabel()
    wordLabel.text = word
    wordLabel.font = .monospacedSystemFont(ofSize: 15, weight: .semibold)
    wordLabel.adjustsFontSizeToFitWidth = true
    wordLabel.minimumScaleFactor = 0.7
    // 读屏用户也要能抄下助记词：合成一个无障碍元素念「序号 词」。
    box.isAccessibilityElement = true
    box.accessibilityLabel = "\(number). \(word)"
    box.accessibilityIdentifier = "mnemonic-word-\(number)"
    for label in [numberLabel, wordLabel] {
      label.translatesAutoresizingMaskIntoConstraints = false
      box.addSubview(label)
    }
    NSLayoutConstraint.activate([
      numberLabel.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 8),
      numberLabel.widthAnchor.constraint(equalToConstant: 22),
      numberLabel.centerYAnchor.constraint(equalTo: box.centerYAnchor),
      wordLabel.leadingAnchor.constraint(equalTo: numberLabel.trailingAnchor, constant: 8),
      wordLabel.trailingAnchor.constraint(lessThanOrEqualTo: box.trailingAnchor, constant: -8),
      wordLabel.centerYAnchor.constraint(equalTo: box.centerYAnchor),
    ])
    cells.append((box, numberLabel, wordLabel))
    return box
  }
}
