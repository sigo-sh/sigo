import ExpoModulesCore
import UIKit

// 主滚动容器的锚（SIGLA-1721）：把子树首子链上的 UIScrollView 显式登记成所属 VC 的 top content scroll view。
// 经典 native-stack（RNSScreen）从不调 `setContentScrollView(_:for:)`，只靠 UIKit 沿 VC 根视图首子链自己猜；
// RN 屏外多包一层 View（如 `Screen`）UIKit 就找不到，导航栏不跟踪滚动——原生大标题不折叠（设备实测：裸 ScrollView
// 折叠，套一层 `Screen` 即不折叠）。rn-screens 5.x 新 stack 的 `ScrollViewMarker` 走的也是显式登记。
// 锚直接包滚动容器：滚动容器换代（加载态 → 列表）时锚随之挂载 / 卸载，各自登记、各自撤销。锚只感知直接子视图的
// 增删；更深处换掉滚动容器要等下一次 layoutSubviews 才补登记，所以调用方让锚紧贴滚动容器。
final class ContentScrollAnchorView: ExpoView {
  private weak var boundScrollView: UIScrollView?
  private weak var boundController: UIViewController?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // 被 push 屏盖住 / 切走 tab 时离开 window：撤销登记，回来时重新登记。
    if window == nil {
      unbind()
    } else {
      bind()
    }
  }

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    // Fabric 先插子视图、再往里挂孙子：下一轮 runloop 首子链才到得了 UIScrollView。
    DispatchQueue.main.async { [weak self] in self?.bind() }
  }

  override func willRemoveSubview(_ subview: UIView) {
    super.willRemoveSubview(subview)
    if let scrollView = boundScrollView, scrollView.isDescendant(of: subview) {
      unbind()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    bind()
  }

  private func bind() {
    guard window != nil, let scrollView = firstScrollView(), let controller = owningController() else {
      return
    }
    // 同屏另一只锚登记后又撤销（置 nil）时，这里要能补登记回来：除了记账，还比对 VC 当前登记的是不是自己这只。
    if scrollView === boundScrollView && controller === boundController
      && controller.contentScrollView(for: .top) === scrollView
    {
      return
    }
    unbind()
    controller.setContentScrollView(scrollView, for: .top)
    boundScrollView = scrollView
    boundController = controller
  }

  private func unbind() {
    // 只撤自己登记的那只：同屏另一只锚可能已登记了新的滚动容器。
    if let controller = boundController, let scrollView = boundScrollView,
      controller.contentScrollView(for: .top) === scrollView
    {
      controller.setContentScrollView(nil, for: .top)
    }
    boundScrollView = nil
    boundController = nil
  }

  /// 与 rn-screens `RNSScrollViewFinder` 同口径：只沿每层第 0 个子视图往下找。
  private func firstScrollView() -> UIScrollView? {
    var current = subviews.first
    while let view = current {
      if let scrollView = view as? UIScrollView {
        return scrollView
      }
      current = view.subviews.first
    }
    return nil
  }

  /// responder 链上最近的 VC = 所在屏的 RNSScreen（其根视图即屏视图）。
  private func owningController() -> UIViewController? {
    var responder: UIResponder? = next
    while let current = responder {
      if let controller = current as? UIViewController {
        return controller
      }
      responder = current.next
    }
    return nil
  }
}
