package pro.sigla.draweredge

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// 全局抽屉左边缘手势（SIGLA-2357，ADR-0286 §6 第 1 条）：一个宿主 view，无方法。iOS 端见 ios/。
class SiglaDrawerEdgeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SiglaDrawerEdge")

    View(DrawerEdgeHostView::class) {
      Events("onEdgePan")
      Prop("enabled") { view: DrawerEdgeHostView, enabled: Boolean -> view.edgeEnabled = enabled }
    }
  }
}
