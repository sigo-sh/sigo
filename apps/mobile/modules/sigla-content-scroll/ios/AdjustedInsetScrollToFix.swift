import ObjectiveC
import UIKit

// RN ScrollView `scrollTo` 的越界夹取改按 adjustedContentInset 算（SIGLA-2153）。
//
// 缺陷：`-[RCTScrollViewComponentView scrollTo:y:animated:]`（RN 0.88，上游 main 同样如此）用 `contentInset` 算可滚范围，
// 漏了 UIKit 按 `contentInsetAdjustmentBehavior="automatic"` 自动加的 safe area / 导航栏 inset。透明玻璃头下静止 offset
// 是 `-adjustedContentInset.top`（实测 -116），任何 `scrollTo(y: -116)` 都被夹成 0，内容钻进头下。RN 原生键盘避让
// （`automaticallyAdjustKeyboardInsets`）与 JS / Reanimated 的 `scrollTo` 命令都走这个方法，所以聚焦输入框必跳。
//
// 为什么在运行时换实现而不是 pnpm patch：iOS 链的是预编译 RN 核心（Podfile `RCT_USE_PREBUILT_RNCORE=1`），改源码
// 不进包；改成从源码编 RN 会与 Expo 预编译模块混用，有 ABI 错配风险（SIGLA-1694）。
// 替换后的语义 = 上游原意，只把夹取边界换成 adjustedContentInset，再交给公开的 `scrollToOffset:animated:`
// （RTL 修正与滚动事件派发都在它里面）。不支持 `scrollToOverflowEnabled`（C++ props 读不到；本仓零使用）。
// 移除条件：上游 `scrollTo:y:animated:` 改用 adjustedContentInset 并随 RN 升级进本仓 ⇒ 删本文件与 `OnCreate` 那一行。
// 方法或类找不到（RN 改名）⇒ 静默不装，退回上游行为，不崩。
enum AdjustedInsetScrollToFix {
  private static var installed = false

  static func install() {
    guard !installed else { return }
    installed = true
    guard
      let componentClass = NSClassFromString("RCTScrollViewComponentView"),
      let method = class_getInstanceMethod(componentClass, NSSelectorFromString("scrollTo:y:animated:")),
      let scrollToOffset = class_getInstanceMethod(
        componentClass, NSSelectorFromString("scrollToOffset:animated:"))
    else { return }

    typealias ScrollToOffset = @convention(c) (AnyObject, Selector, CGPoint, Bool) -> Void
    let scrollToOffsetImp = unsafeBitCast(method_getImplementation(scrollToOffset), to: ScrollToOffset.self)
    let scrollToOffsetSelector = method_getName(scrollToOffset)

    let replacement: @convention(block) (AnyObject, Double, Double, Bool) -> Void = { component, x, y, animated in
      guard let scrollView = (component as? NSObject)?.value(forKey: "scrollView") as? UIScrollView else { return }
      let offset = clamped(CGPoint(x: x, y: y), in: scrollView)
      scrollToOffsetImp(component, scrollToOffsetSelector, offset, animated)
    }
    method_setImplementation(method, imp_implementationWithBlock(replacement))
  }

  /// 与上游同形，只把 contentInset 换成 adjustedContentInset（= contentInset + 系统自动 inset）。
  static func clamped(_ offset: CGPoint, in scrollView: UIScrollView) -> CGPoint {
    let inset = scrollView.adjustedContentInset
    let size = scrollView.contentSize
    let bounds = scrollView.bounds.size
    let minX = min(-inset.left, 0)
    let minY = min(-inset.top, 0)
    let maxX = max(size.width - bounds.width + inset.right, minX)
    let maxY = max(size.height - bounds.height + inset.bottom, minY)
    return CGPoint(x: min(max(offset.x, minX), maxX), y: min(max(offset.y, minY), maxY))
  }
}
