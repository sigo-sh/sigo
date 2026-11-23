import ExpoModulesCore

// SIGLA-1721：JS 侧只用到一个 view，无方法、无 prop。
// SIGLA-2153：模块创建时（App 启动）顺带装 RN ScrollView `scrollTo` 的 adjustedContentInset 修复。
public final class SiglaContentScrollModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SiglaContentScroll")

    OnCreate {
      AdjustedInsetScrollToFix.install()
    }

    View(ContentScrollAnchorView.self) {}
  }
}
