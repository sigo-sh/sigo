<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 窗格异常（DeskStatePanes）

- 源码：[DeskStatePanes.dc.html](../DeskStatePanes.dc.html)
- 源码哈希：`sha256:d7499ffaa00929de`
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | web / desktop | "web" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desktop | desktop | partial | 4 |
| platform=web | web | partial | 5 |
| — | ios | partial | 1 |

状态截图（`docs/design/export/DeskStatePanes/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desktop | dark | [platform-desktop.dark.png](./DeskStatePanes/platform-desktop.dark.png) |
| platform=desktop | light | [platform-desktop.light.png](./DeskStatePanes/platform-desktop.light.png) |
| platform=web | dark | [platform-web.dark.png](./DeskStatePanes/platform-web.dark.png) |
| platform=web | light | [platform-web.light.png](./DeskStatePanes/platform-web.light.png) |
| 默认 | dark | [default.dark.png](./DeskStatePanes/default.dark.png) |
| 默认 | light | [default.light.png](./DeskStatePanes/default.light.png) |

## 共享组件

- **DeskShell**（theme={{theme}}，platform={{platform}}，focus=claude，panes={{panes}}，offline-machine={{offlineMachine}}，offline-for=失联 3 分钟）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “准备在 Multica 勾选 SIGO-13”
- “验收。Android 只验到配对页，只读”
- “/ 接管 / 输入未在真机实测。”
- “把它们记为「未验证项」并推进”
- “done 吗？”
- “1 记为未验证，推进 done”
- “❯ 2 先等我在 Android 上测完”
- “3 其他回复…”
- “Running 24 tests using 4 workers”
- “pairing › invite once only”
- “observe › keeps PTY size”
- “takeover › generation race”
- “· 23 passed (41s)”
- “go test ./metrics/...”
- “ok metrics/collector 0.42s”
- “ok metrics/export 1.08s”
- “正在补 /v1/metrics 的分页参数…”
- “SIGO-13 收尾”
- “claude · sigo-13 · feat/sigo-13”
- “等你回复 · 4 分钟”
- “iPhone 刚输入过”
- “iPhone 17 Pro 刚在这个终端输入”
- “画面现在按对方的尺寸排版，在这里继续输入就切回本机尺寸。”
- “pnpm test:e2e”
- “进程已退出 · 代码 1 · 2 分钟前”
- “指标接口”
- “claude · service-api · vps-tokyo”
- “vps-tokyo 失联 3 分钟 · 这是失联前的画面，agent 照常在跑”
