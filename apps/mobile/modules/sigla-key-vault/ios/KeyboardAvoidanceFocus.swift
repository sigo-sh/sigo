import UIKit

// 接 RN 原生键盘避让（SIGLA-2153）：`ScrollView automaticallyAdjustKeyboardInsets` 在键盘帧变化时沿响应链发
// `reactUpdateResponderOffsetForScrollView:`，由聚焦输入回填「要露出来的区域」（窗口坐标）到 `firstResponderFocus`。
// RN 自带 TextInput 实现了它；本模块的原生输入框不实现就只拿到底部 inset、不会被滚到键盘上方。
// 响应链从聚焦的 UITextView / UITextField 起：它们的 `canPerformAction` 只放行粘贴，`targetForAction` 会越过它们
// 落到外层的 ExpoView，故方法挂在外层 view 上。
// 用 KVC 写 `firstResponderFocus`（RCTScrollViewComponentView.h 的公开 property），免得本 pod 依赖 React 头文件。
enum KeyboardAvoidanceFocus {
  /// 输入框下沿与键盘顶边之间的呼吸位，与 JS 侧 `KEYBOARD_BOTTOM_OFFSET` 同值。
  static let bottomOffset: CGFloat = 16

  /// `view` 是整只输入框（含外框）；整框露出来而不只是光标行，用户看得到自己输了什么。
  static func report(_ view: UIView, isFocused: Bool, to scrollView: UIView) {
    // 每只开了开关的 ScrollView 都会发这条；只回应真正包着自己的那一只。
    guard isFocused, view.isDescendant(of: scrollView) else { return }
    var rect = view.convert(view.bounds, to: nil)
    rect.size.height += bottomOffset
    scrollView.setValue(NSValue(cgRect: rect), forKey: "firstResponderFocus")
  }
}
