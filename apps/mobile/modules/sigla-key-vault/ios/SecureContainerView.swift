import UIKit

// 截屏 / 录屏防护容器（SIGLA-1483）：iOS 没有「禁止截屏」的公开 API，惯用做法是借 `isSecureTextEntry` 文本框的
// 内部画布——系统截屏、录屏、AirPlay 镜像与 App 切换器快照都会把这一层渲染成空白，而屏幕上照常可见。
// 画布是私有视图层级（`UITextField` 的第一个子视图），找不到时退回普通容器，并在被录屏 / 镜像时整体隐藏内容
// （截屏无法事后拦截，只能尽力而为）。内容一律加到 `contentView` 上。
final class SecureContainerView: UIView {
  let contentView = UIView()
  /// 持有被借走画布的那只文本框：画布的安全属性挂在它的图层树上。
  private let secureField: UITextField
  private let canvas: UIView?

  override init(frame: CGRect) {
    let field = UITextField()
    field.isSecureTextEntry = true
    field.layoutIfNeeded()
    secureField = field
    canvas = field.subviews.first ?? (field.layer.sublayers?.first?.delegate as? UIView)
    super.init(frame: frame)

    let host: UIView
    if let canvas {
      canvas.subviews.forEach { $0.removeFromSuperview() }
      canvas.isUserInteractionEnabled = true
      host = canvas
      Self.pin(canvas, to: self)
    } else {
      host = self
      NotificationCenter.default.addObserver(
        self, selector: #selector(captureChanged), name: UIScreen.capturedDidChangeNotification,
        object: nil)
    }
    Self.pin(contentView, to: host)
    captureChanged()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  @objc private func captureChanged() {
    guard canvas == nil else { return }
    contentView.isHidden = window?.screen.isCaptured ?? UIScreen.main.isCaptured
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    captureChanged()
  }

  private static func pin(_ child: UIView, to parent: UIView) {
    child.translatesAutoresizingMaskIntoConstraints = false
    parent.addSubview(child)
    NSLayoutConstraint.activate([
      child.topAnchor.constraint(equalTo: parent.topAnchor),
      child.bottomAnchor.constraint(equalTo: parent.bottomAnchor),
      child.leadingAnchor.constraint(equalTo: parent.leadingAnchor),
      child.trailingAnchor.constraint(equalTo: parent.trailingAnchor),
    ])
  }
}
