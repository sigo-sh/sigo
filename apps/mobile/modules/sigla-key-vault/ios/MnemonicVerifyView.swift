import ExpoModulesCore
import UIKit

// 抽查校验 view（SIGLA-1483）：JS 给出要抽的位置（0 起，非秘密）与对应的本地化提示句，本 view 凭备份会话 id 取词，
// 每个位置列 4 个候选（正确词 + 同一助记词里另外 3 个不同的词，随机顺序）——不弹键盘（输入法学习与第三方键盘
// 都碰不到助记词）、不进剪贴板。三个位置都选完即发 `onResult { passed }`，之后锁定，JS 据此记账或退回重抄。
// 版式定死（见 `VerifyLayout`），JS 按位置数算 view 高度。
enum VerifyLayout {
  static let promptHeight: CGFloat = 20
  static let promptSpacing: CGFloat = 8
  static let chipHeight: CGFloat = 44
  static let sectionSpacing: CGFloat = 20
  static let choicesPerPosition = 4
}

final class MnemonicVerifyView: ExpoView {
  let onResult = EventDispatcher()
  let onSessionError = EventDispatcher()

  var sessionId: String? { didSet { if sessionId != oldValue { rebuild() } } }
  var positions: [Int] = [] { didSet { if positions != oldValue { rebuild() } } }
  var prompts: [String] = [] { didSet { if prompts != oldValue { rebuild() } } }
  var textColor: UIColor = .label { didSet { restyle() } }
  var mutedColor: UIColor = .secondaryLabel { didSet { restyle() } }
  var surfaceColor: UIColor = .secondarySystemBackground { didSet { restyle() } }
  var accentColor: UIColor = .systemBlue { didSet { restyle() } }
  var accentTextColor: UIColor = .white { didSet { restyle() } }

  private struct Question {
    let position: Int
    let choices: [String]
    let answer: String
    var selected: Int?
  }

  private let container = SecureContainerView()
  private let stack = UIStackView()
  private var questions: [Question] = []
  private var chips: [[UIButton]] = []
  private var promptLabels: [UILabel] = []
  private var finished = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    stack.axis = .vertical
    stack.spacing = VerifyLayout.sectionSpacing
    addSubview(container)
    container.translatesAutoresizingMaskIntoConstraints = false
    stack.translatesAutoresizingMaskIntoConstraints = false
    container.contentView.addSubview(stack)
    NSLayoutConstraint.activate([
      container.topAnchor.constraint(equalTo: topAnchor),
      container.bottomAnchor.constraint(equalTo: bottomAnchor),
      container.leadingAnchor.constraint(equalTo: leadingAnchor),
      container.trailingAnchor.constraint(equalTo: trailingAnchor),
      stack.topAnchor.constraint(equalTo: container.contentView.topAnchor),
      stack.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor),
    ])
  }

  private func rebuild() {
    stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
    questions = []
    chips = []
    promptLabels = []
    finished = false
    guard let sessionId, !positions.isEmpty, prompts.count == positions.count else { return }
    let words: [String]
    do {
      words = try BackupSessionStore.shared.words(sessionId)
    } catch {
      onSessionError(["code": VaultException.wrap(error).code])
      return
    }
    guard positions.allSatisfy({ words.indices.contains($0) }) else {
      onSessionError(["code": VaultErrorCode.invalidRequest.rawValue])
      return
    }
    for (offset, position) in positions.enumerated() {
      let answer = words[position]
      let decoys = Array(Set(words.filter { $0 != answer }).shuffled().prefix(VerifyLayout.choicesPerPosition - 1))
      let choices = (decoys + [answer]).shuffled()
      questions.append(Question(position: position, choices: choices, answer: answer, selected: nil))
      stack.addArrangedSubview(section(index: offset, prompt: prompts[offset], choices: choices))
    }
    restyle()
  }

  private func section(index: Int, prompt: String, choices: [String]) -> UIView {
    let column = UIStackView()
    column.axis = .vertical
    column.spacing = VerifyLayout.promptSpacing
    let label = UILabel()
    label.text = prompt
    label.font = .systemFont(ofSize: 13, weight: .medium)
    label.heightAnchor.constraint(equalToConstant: VerifyLayout.promptHeight).isActive = true
    promptLabels.append(label)
    column.addArrangedSubview(label)
    let row = UIStackView()
    row.axis = .horizontal
    row.spacing = 8
    row.distribution = .fillEqually
    row.heightAnchor.constraint(equalToConstant: VerifyLayout.chipHeight).isActive = true
    var buttons: [UIButton] = []
    for (choiceIndex, word) in choices.enumerated() {
      let button = UIButton(type: .custom)
      button.setTitle(word, for: .normal)
      button.titleLabel?.font = .monospacedSystemFont(ofSize: 14, weight: .semibold)
      button.titleLabel?.adjustsFontSizeToFitWidth = true
      button.titleLabel?.minimumScaleFactor = 0.7
      button.layer.cornerRadius = MnemonicLayout.cornerRadius
      button.tag = index * 100 + choiceIndex
      button.accessibilityIdentifier = "mnemonic-verify-choice-\(index)-\(choiceIndex)"
      button.addTarget(self, action: #selector(choose(_:)), for: .touchUpInside)
      buttons.append(button)
      row.addArrangedSubview(button)
    }
    chips.append(buttons)
    column.addArrangedSubview(row)
    return column
  }

  @objc private func choose(_ sender: UIButton) {
    guard !finished else { return }
    let questionIndex = sender.tag / 100
    let choiceIndex = sender.tag % 100
    guard questions.indices.contains(questionIndex) else { return }
    questions[questionIndex].selected = choiceIndex
    restyle()
    guard questions.allSatisfy({ $0.selected != nil }) else { return }
    finished = true
    let passed = questions.allSatisfy { question in
      question.selected.map { question.choices[$0] == question.answer } ?? false
    }
    onResult(["passed": passed])
  }

  private func restyle() {
    promptLabels.forEach { $0.textColor = mutedColor }
    for (questionIndex, buttons) in chips.enumerated() {
      let selected = questions.indices.contains(questionIndex) ? questions[questionIndex].selected : nil
      for (choiceIndex, button) in buttons.enumerated() {
        let isSelected = selected == choiceIndex
        button.backgroundColor = isSelected ? accentColor : surfaceColor
        button.setTitleColor(isSelected ? accentTextColor : textColor, for: .normal)
        button.isSelected = isSelected
      }
    }
  }
}
