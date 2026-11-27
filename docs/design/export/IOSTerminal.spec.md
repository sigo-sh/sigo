<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 终端（IOSTerminal）

- 源码：[IOSTerminal.dc.html](../IOSTerminal.dc.html)
- 源码哈希：`sha256:bb88012f394072d2`
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `mode` | 枚举 | observe / control | "observe" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| mode=observe / control | ios | implemented | 0 |

状态截图（`docs/design/export/IOSTerminal/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| mode=observe | dark | [mode-observe.dark.png](./IOSTerminal/mode-observe.dark.png) |
| mode=observe | light | [mode-observe.light.png](./IOSTerminal/mode-observe.light.png) |
| mode=control | dark | [mode-control.dark.png](./IOSTerminal/mode-control.dark.png) |
| mode=control | light | [mode-control.light.png](./IOSTerminal/mode-control.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-foreground`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--key`、`--key-active`、`--muted-foreground`、`--status-attention`、`--status-done`、`--terminal-background`、`--terminal-dim`、`--terminal-foreground`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- a aria-label=“返回 Inbox” → IOSInbox
  - svg
- “SIGO-13 收尾”
- “sigo · sigo-13”
- span aria-label=“第 1 个窗格，共 3 个”
- button aria-label=“标签内的窗格：3 个，当前是左侧” type=“button”
- button aria-label=“更多” type=“button”
  - svg
- div role=“group” aria-label=“视图”
  - “终端”
  - a → IOSChat “对话”
- 若 `{{observing}}` “MacBook Pro 刚输入过”
- 若 `{{observing}}`
  - pre
    - “SIGO-22 已合入集成分支”
    - “5a993123”
    - “，Standards 与 Spec 两路 review 并”
    - “●”
    - “pnpm check”
    - “lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 fail”
    - “●”
    - “子票状态”
    - “SIGO-19 mobile forms done merged 9ff0c9f7 2 day”
    - “SIGO-20 mobile overlays done merged bdadb3f1 2 day”
    - “SIGO-21 mobile display done merged abca62a0 1 day”
    - “SIGO-22 completeness done merged 5d1375e7 4 hou”
    - “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页， 只读 / 接管 / 输入未在真机实测。”
    - “?”
    - “把它们记为「未验证项」并推进 done 吗？”
    - “❯ 1 记为未验证，推进 done”
    - “2 先等我在 Android 上测完”
    - “3 其他回复…”
  - div aria-label=“视口位置：左侧，共 148 列”
- 若 `{{controlling}}`
  - pre
    - “SIGO-21 display done”
    - “SIGO-22 complete done”
    - “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
    - “?”
    - “把它们记为「未验证项」并推进 done 吗？”
    - “❯ 1 记为未验证，推进 done”
    - “2 先等我在 Android 上测完”
    - “3 其他回复…”
    - “⏎ 确认 · esc 取消”
- 若 `{{controlling}}`
  - div role=“toolbar” aria-label=“终端按键，第 1 页，共 3 页”
    - 逐项 `{{keys}}` 为 `k`
      - button type=“button” “{{k.glyph}}”
    - button aria-label=“方向键，按住拖动” type=“button”
      - svg
  - button aria-label=“回车” type=“button”
    - svg
- button aria-label=“附加图片或粘贴截图” type=“button”
  - svg
- label “回复”
- input type=“text” placeholder=“{{placeholder}}”
- 若 `{{observing}}`
  - button aria-label=“显示终端按键” type=“button”
    - svg
- button aria-label=“听写” type=“button”
  - svg
- button aria-label=“发送” type=“button”
  - svg

## 文案

### 模板

- “返回 Inbox”
- “SIGO-13 收尾”
- “sigo · sigo-13”
- “第 1 个窗格，共 3 个”
- “标签内的窗格：3 个，当前是左侧”
- “更多”
- “视图”
- “终端”
- “对话”
- “MacBook Pro 刚输入过”
- “SIGO-22 已合入集成分支”
- “5a993123”
- “，Standards 与 Spec 两路 review 并”
- “●”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 fail”
- “子票状态”
- “SIGO-19 mobile forms done merged 9ff0c9f7 2 day”
- “SIGO-20 mobile overlays done merged bdadb3f1 2 day”
- “SIGO-21 mobile display done merged abca62a0 1 day”
- “SIGO-22 completeness done merged 5d1375e7 4 hou”
- “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页， 只读 / 接管 / 输入未在真机实测。”
- “?”
- “把它们记为「未验证项」并推进 done 吗？”
- “❯ 1 记为未验证，推进 done”
- “2 先等我在 Android 上测完”
- “3 其他回复…”
- “视口位置：左侧，共 148 列”
- “SIGO-21 display done”
- “SIGO-22 complete done”
- “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- “⏎ 确认 · esc 取消”
- “终端按键，第 1 页，共 3 页”
- “方向键，按住拖动”
- “回车”
- “附加图片或粘贴截图”
- “回复”
- “显示终端按键”
- “听写”
- “发送”

### 脚本（默认数据与按状态切换的文案）

- “⇧tab”
- “回复，⏎ 发送”
