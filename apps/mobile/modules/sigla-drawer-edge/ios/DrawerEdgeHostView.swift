import ExpoModulesCore
import UIKit
import UIKit.UIGestureRecognizerSubclass

// 全局抽屉的原生左边缘识别器（SIGLA-2352，ADR-0286 §6 第 1 条；spike 见 docs/spikes/mobile-drawer FINDINGS「原生边缘识别器」）。
//
// - 宿主 view 包住整个 tab 容器（NativeTabs），自身挂边缘识别器；二级页是 root-Stack 覆盖层，hit-test 落在覆盖层上，
//   宿主收不到触摸——覆盖层的左缘右滑天然是系统返回。
// - 页内所有 pan（pager-view 的 UICollectionView、ScrollView / FlashList、RNGH 的 Pan）都 require(toFail:) 它：
//   不遍历子树，而是在 delegate `shouldBeRequiredToFailBy` 里按「对方的 view 是我的后代」逐对回答——
//   UIKit 每次识别时现问，动态挂载的列表天然覆盖，卸载也无需撤销。
// - 边缘识别器只在「左缘 20pt 内起手 + 横向右移为主」时成立；其余（竖滚、点击）它很快失败，等它的识别器随即接手。
// - 一旦成立：把 RN 的触摸识别器（RCTSurfaceTouchHandler）关开一次，让 JS 收到 touchCancel，
//   左缘按下的 Pressable 不会在抽屉拖完后误触发（RNGH 激活时也这么做）。
// - 进度以 Fabric 事件 `onEdgePan` 发出；JS 用 Reanimated `useEvent` 在 UI 线程同步消费，不经 JS 线程。
final class DrawerEdgeHostView: ExpoView, UIGestureRecognizerDelegate {
  let onEdgePan = EventDispatcher()

  var edgeEnabled: Bool = true {
    didSet { applyKind() }
  }

  /// "edgeStartPan" = 自定义 pan（宽度精确、模拟器可注入回归，默认）；
  /// "screenEdge" = 系统 UIScreenEdgePanGestureRecognizer，只作真机手感对照（模拟器注入的触摸会被 UIKit 当场判失败）。
  var kind: String = "edgeStartPan" {
    didSet { applyKind() }
  }

  private lazy var edgeStartRecognizer: EdgeStartPanGestureRecognizer = {
    let recognizer = EdgeStartPanGestureRecognizer(
      target: self, action: #selector(handleEdgePan(_:)))
    recognizer.delegate = self
    recognizer.name = "sigla.drawer.edgeStartPan"
    return recognizer
  }()

  private lazy var screenEdgeRecognizer: UIScreenEdgePanGestureRecognizer = {
    let recognizer = UIScreenEdgePanGestureRecognizer(
      target: self, action: #selector(handleEdgePan(_:)))
    recognizer.edges = .left
    recognizer.delegate = self
    recognizer.name = "sigla.drawer.screenEdge"
    return recognizer
  }()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addGestureRecognizer(edgeStartRecognizer)
    addGestureRecognizer(screenEdgeRecognizer)
    applyKind()
  }

  private func applyKind() {
    edgeStartRecognizer.isEnabled = edgeEnabled && kind != "screenEdge"
    screenEdgeRecognizer.isEnabled = edgeEnabled && kind == "screenEdge"
  }

  private func isEdgeRecognizer(_ recognizer: UIGestureRecognizer) -> Bool {
    recognizer === edgeStartRecognizer || recognizer === screenEdgeRecognizer
  }

  @objc private func handleEdgePan(_ recognizer: UIPanGestureRecognizer) {
    let translation = recognizer.translation(in: window)
    let velocity = recognizer.velocity(in: window)
    let state: Int
    switch recognizer.state {
    case .began:
      state = 1
      cancelReactTouches()
    case .changed: state = 2
    case .ended: state = 3
    case .cancelled, .failed: state = 4
    default: return
    }
    #if DEBUG
      if state == 1 || state >= 3 {
        NSLog("[drawer-edge] state=%d tx=%.1f vx=%.1f", state, translation.x, velocity.x)
      }
    #endif
    onEdgePan([
      "state": state,
      "translationX": translation.x,
      "velocityX": velocity.x,
    ])
  }

  /// 让 RN 的触摸识别器取消进行中的触摸（关开一次 = UIKit 对它发 cancel）。
  private func cancelReactTouches() {
    var current: UIView? = superview
    while let view = current {
      for recognizer in view.gestureRecognizers ?? [] where isReactTouchHandler(recognizer) {
        recognizer.isEnabled = false
        recognizer.isEnabled = true
      }
      current = view.superview
    }
  }

  // MARK: UIGestureRecognizerDelegate

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    guard isEdgeRecognizer(gestureRecognizer),
      otherGestureRecognizer is UIPanGestureRecognizer,
      !isEdgeRecognizer(otherGestureRecognizer),
      let otherView = otherGestureRecognizer.view
    else { return false }
    return otherView.isDescendant(of: self)
  }

  // UIView 与 UIGestureRecognizerDelegate 同名方法：本 view 既是宿主也是 delegate，覆写一次两边都走这里。
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === edgeStartRecognizer else {
      return super.gestureRecognizerShouldBegin(gestureRecognizer)
    }
    // 过了 pan 的起动阈值才问：只认横向为主、向右
    let t = edgeStartRecognizer.translation(in: window)
    return t.x > 0 && abs(t.x) > abs(t.y)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    // RN 触摸识别器与边缘识别器并行接收触摸（点击照常），边缘成立后由 cancelReactTouches 取消 JS 触摸。
    isReactTouchHandler(otherGestureRecognizer)
  }
}

/// RN 的触摸识别器（Fabric 下是 `RCTSurfaceTouchHandler`）：私有类，只能按类名认。
private func isReactTouchHandler(_ recognizer: UIGestureRecognizer) -> Bool {
  String(describing: type(of: recognizer)).contains("TouchHandler")
}

/// 起点必须落在窗口左缘 `edgeWidth` 内，否则在 touchesBegan 当场失败（不占用任何等待它的识别器）。
final class EdgeStartPanGestureRecognizer: UIPanGestureRecognizer {
  /// ADR-0286 §6 第 1 条：左缘 20pt。
  var edgeWidth: CGFloat = 20

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesBegan(touches, with: event)
    // 只判起手那一下；已成立后再落第二指交给 UIPanGestureRecognizer 自己处理（.failed 只能从 .possible 进）
    guard state == .possible else { return }
    guard let touch = touches.first, let window = view?.window else {
      state = .failed
      return
    }
    if touch.location(in: window).x > edgeWidth || (event.allTouches?.count ?? 1) > 1 {
      state = .failed
    }
  }
}
