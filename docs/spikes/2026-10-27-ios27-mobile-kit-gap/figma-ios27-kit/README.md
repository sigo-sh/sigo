# Apple「iOS and iPadOS 27」Figma UI Kit 只读取数（2026-10-28）

来源：<https://www.figma.com/design/AjQCdUMgq2d7khyWYs0LtY/Untitled>（Apple iOS 27 UI Kit 社区副本，单页 Page 1，主组件为外部库 remote，本文件只有实例）。

取法：ego-browser 登录态打开文件，页面内 `window.figma` 插件 API 只读遍历（`currentPage.children` 的尺寸 / 圆角 / fills / effects / componentProperties；实例 `getMainComponentAsync()` 读 `componentPropertyDefinitions`）。未调任何写方法。

- `inventory.json`：172 个顶层节点名（15 个 `Examples/*` 整屏 + 组件实例）
- `variants.json`：组件变体属性
- `specs.json`：规格原始值（尺寸、圆角、字号字重、填充、效果）

局限：GLASS 效果只暴露 type 与 radius，折射 / 色散等参数读不到；值多为 light 档 iOS 系统色；mixed 圆角未拆单角；颜色变量与文字样式名未读。

地位（ADR-0203 决策 11 补充）：几何来源排第二——模拟器实测优先，实测未覆盖处取本数据，冲突在模拟器补测裁决。颜色不抄，玻璃叠层不照搬。
