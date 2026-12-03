<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Web · 终端搜索（TerminalSearch）

- 源码：[TerminalSearch.dc.html](../TerminalSearch.dc.html)
- 源码哈希：`sha256:fc1647fa03b3434b`
- 页面标题：Web · 终端搜索
- 分组：Desktop / Web
- 预览尺寸：720 × 360
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `state` | 枚举 | empty / loading / matches / caseSensitive / noMatch / error / unavailable / truncated / largeResults / pageLoading / pageError / waitingForScreen / refreshed / refreshError / returned | "matches" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| state=empty / loading / matches / caseSensitive / noMatch / error / unavailable / truncated / returned | web | partial | 3 |
| state=matches | desktop | partial | 2 |
| state=empty / loading / caseSensitive / noMatch / error / unavailable / truncated / returned | desktop | partial | 2 |
| state=largeResults / pageLoading / pageError | web | partial | 2 |
| state=waitingForScreen / refreshed | web | partial | 2 |
| state=refreshError | web | partial | 2 |
| state=largeResults | desktop | partial | 2 |
| state=pageLoading / pageError / waitingForScreen / refreshed / refreshError | desktop | partial | 2 |

状态截图（运行 `pnpm design:render TerminalSearch` 生成到 `docs/design/export/TerminalSearch/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| state=empty | dark | `TerminalSearch/state-empty.dark.png` |
| state=empty | light | `TerminalSearch/state-empty.light.png` |
| state=loading | dark | `TerminalSearch/state-loading.dark.png` |
| state=loading | light | `TerminalSearch/state-loading.light.png` |
| state=matches | dark | `TerminalSearch/state-matches.dark.png` |
| state=matches | light | `TerminalSearch/state-matches.light.png` |
| state=caseSensitive | dark | `TerminalSearch/state-caseSensitive.dark.png` |
| state=caseSensitive | light | `TerminalSearch/state-caseSensitive.light.png` |
| state=noMatch | dark | `TerminalSearch/state-noMatch.dark.png` |
| state=noMatch | light | `TerminalSearch/state-noMatch.light.png` |
| state=error | dark | `TerminalSearch/state-error.dark.png` |
| state=error | light | `TerminalSearch/state-error.light.png` |
| state=unavailable | dark | `TerminalSearch/state-unavailable.dark.png` |
| state=unavailable | light | `TerminalSearch/state-unavailable.light.png` |
| state=truncated | dark | `TerminalSearch/state-truncated.dark.png` |
| state=truncated | light | `TerminalSearch/state-truncated.light.png` |
| state=returned | dark | `TerminalSearch/state-returned.dark.png` |
| state=returned | light | `TerminalSearch/state-returned.light.png` |
| state=largeResults | dark | `TerminalSearch/state-largeResults.dark.png` |
| state=largeResults | light | `TerminalSearch/state-largeResults.light.png` |
| state=pageLoading | dark | `TerminalSearch/state-pageLoading.dark.png` |
| state=pageLoading | light | `TerminalSearch/state-pageLoading.light.png` |
| state=pageError | dark | `TerminalSearch/state-pageError.dark.png` |
| state=pageError | light | `TerminalSearch/state-pageError.light.png` |
| state=waitingForScreen | dark | `TerminalSearch/state-waitingForScreen.dark.png` |
| state=waitingForScreen | light | `TerminalSearch/state-waitingForScreen.light.png` |
| state=refreshed | dark | `TerminalSearch/state-refreshed.dark.png` |
| state=refreshed | light | `TerminalSearch/state-refreshed.light.png` |
| state=refreshError | dark | `TerminalSearch/state-refreshError.dark.png` |
| state=refreshError | light | `TerminalSearch/state-refreshError.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--fg`、`--fg-muted`、`--fg-on-accent-dim`、`--fg-subtle`、`--fg-terminal`、`--fill-regular`、`--font-mono`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--surface-card`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“终端视口”
  - 若 `{{open}}`
    - section role=“search” aria-label=“搜索当前终端”
      - input aria-label=“查找终端内容” type=“search” placeholder=“查找终端内容”
      - button aria-pressed=“{{caseSensitive}}” type=“button” “区分大小写”
      - button type=“button” “上一个匹配”
      - button type=“button” “下一个匹配”
      - button type=“button” “关闭搜索”
      - p role=“status” “{{status}}”
      - 若 `{{retry}}`
        - button type=“button” “{{retryLabel}}”
  - div role=“region” aria-label=“终端画面”
    - 若 `{{highlighted}}`
      - 若 `{{showAllCases}}`
        - p
          - mark “error”
          - “loading settings”
      - 若 `{{caseSensitive}}`
        - p “error loading settings”
      - p
        - mark aria-current=“true” “ERROR”
        - “unable to open cache”
    - 若 `{{plain}}`
      - p “error loading settings”
      - p “ERROR unable to open cache”
    - p “$”

## 文案

### 模板

- “终端视口”
- “搜索当前终端”
- “查找终端内容”
- “区分大小写”
- “上一个匹配”
- “下一个匹配”
- “关闭搜索”
- “终端画面”
- “error”
- “loading settings”
- “error loading settings”
- “ERROR”
- “unable to open cache”
- “ERROR unable to open cache”
- “$”

### 脚本（默认数据与按状态切换的文案）

- “搜索当前终端的屏幕与已加载历史”
- “正在搜索…”
- “第 1 项，共 2 项”
- “第 1 项，共 1 项”
- “没有匹配”
- “搜索失败，请重试。”
- “当前终端暂不支持搜索。”
- “第 1 项，可遍历 1000 项，共 1004 项，结果已截断。”
- “第 1 项，共 1004 项，当前页已加载 1000 项。”
- “正在加载第 1001 项…当前第 1000 项，共 1004 项。”
- “第 1001 项加载失败。当前第 1000 项，共 1004 项。”
- “正在等待终端画面更新…”
- “终端输出已变化，已从第 1 项重新开始。第 1 项，共 2 项”
- “终端画面仍在变化，请重试搜索。”
- “ERROR”
- “重试加载匹配”
- “重试搜索”
