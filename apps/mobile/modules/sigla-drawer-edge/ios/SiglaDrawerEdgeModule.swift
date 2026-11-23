import ExpoModulesCore

// 全局抽屉左边缘手势（SIGLA-2352，ADR-0286 §6 第 1 条）：一个宿主 view，无方法。
public final class SiglaDrawerEdgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SiglaDrawerEdge")

    View(DrawerEdgeHostView.self) {
      Events("onEdgePan")
      Prop("enabled") { (view: DrawerEdgeHostView, enabled: Bool) in view.edgeEnabled = enabled }
      Prop("kind") { (view: DrawerEdgeHostView, kind: String) in view.kind = kind }
    }
  }
}
