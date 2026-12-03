<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 终端（IOSTerminal）

- 源码：[IOSTerminal.dc.html](../IOSTerminal.dc.html)
- 源码哈希：`sha256:ce48a846d37fa7c2`
- 页面标题：Sigo iOS 终端
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `mode` | 枚举 | observe / control | "observe" |
| `prompt` | 枚举 | none / jump / unavailable | "none" |
| `interrupted` | 枚举 | none / resume / shellOnly | "none" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| mode=observe / control，prompt=none，interrupted=none | ios | partial | 7 |
| prompt=jump / unavailable | ios | not-started | 0 |
| interrupted=resume / shellOnly | ios | not-started | 0 |

状态截图（运行 `pnpm design:render IOSTerminal` 生成到 `docs/design/export/IOSTerminal/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| mode=observe，prompt=none，interrupted=none | dark | `IOSTerminal/mode-observe__prompt-none__interrupted-none.dark.png` |
| mode=observe，prompt=none，interrupted=none | light | `IOSTerminal/mode-observe__prompt-none__interrupted-none.light.png` |
| mode=control，prompt=none，interrupted=none | dark | `IOSTerminal/mode-control__prompt-none__interrupted-none.dark.png` |
| mode=control，prompt=none，interrupted=none | light | `IOSTerminal/mode-control__prompt-none__interrupted-none.light.png` |
| prompt=jump | dark | `IOSTerminal/prompt-jump.dark.png` |
| prompt=jump | light | `IOSTerminal/prompt-jump.light.png` |
| prompt=unavailable | dark | `IOSTerminal/prompt-unavailable.dark.png` |
| prompt=unavailable | light | `IOSTerminal/prompt-unavailable.light.png` |
| interrupted=resume | dark | `IOSTerminal/interrupted-resume.dark.png` |
| interrupted=resume | light | `IOSTerminal/interrupted-resume.light.png` |
| interrupted=shellOnly | dark | `IOSTerminal/interrupted-shellOnly.dark.png` |
| interrupted=shellOnly | light | `IOSTerminal/interrupted-shellOnly.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--elevation-overlay`、`--fg`、`--fg-disabled`、`--fg-muted`、`--fg-on-accent`、`--fg-on-tooltip`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-key`、`--fill-key-active`、`--line-glass`、`--line-glass-highlight`、`--status-attention`、`--status-done`、`--surface-card`、`--surface-glass`、`--surface-terminal`、`--surface-tooltip`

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
- 若 `{{showPeerNote}}` “MacBook Pro 刚输入过”
- 若 `{{observing}}`
  - pre aria-label=“{{frameLabel}}”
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
- 若 `{{agentFrame}}`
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
- 若 `{{shellFrame}}`
  - pre
    - 逐项 `{{shellLines}}` 为 `l`
      - “{{l.prompt}}”
      - “{{l.text}}”
- 若 `{{showToast}}`
  - div role=“status”
    - svg
    - “这个 shell 没有上报命令位置”
- 若 `{{showKeysPage1}}`
  - div role=“toolbar” aria-label=“终端按键，第 1 页，共 3 页”
    - 逐项 `{{keys}}` 为 `k`
      - button type=“button” “{{k.glyph}}”
    - button aria-label=“方向键，按住拖动” type=“button”
      - svg
  - button aria-label=“回车” type=“button”
    - svg
- 若 `{{showKeysPage2}}`
  - div role=“toolbar” aria-label=“终端按键，第 2 页，共 3 页”
    - 逐项 `{{navKeys}}` 为 `k`
      - button type=“button” “{{k.glyph}}”
    - button aria-label=“上一条命令” type=“button”
      - svg
    - button aria-label=“下一条命令” type=“button”
      - svg
  - button aria-label=“回车” type=“button”
    - svg
- 若 `{{showInterrupted}}`
  - section
    - svg
    - h2 “{{interruptedTitle}}”
    - “{{interruptedMeta}}”
    - 若 `{{noResume}}` “没找到可续接的对话”
    - 若 `{{canResume}}`
      - button type=“button” “续接 Claude 对话”
      - button type=“button” “在原目录打开 shell”
    - 若 `{{noResume}}`
      - button type=“button” “在原目录打开 shell”
- 若 `{{showInput}}`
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
- “这个 shell 没有上报命令位置”
- “终端按键，第 1 页，共 3 页”
- “方向键，按住拖动”
- “回车”
- “终端按键，第 2 页，共 3 页”
- “上一条命令”
- “下一条命令”
- “没找到可续接的对话”
- “续接 Claude 对话”
- “在原目录打开 shell”
- “附加图片或粘贴截图”
- “回复”
- “显示终端按键”
- “听写”
- “发送”

### 脚本（默认数据与按状态切换的文案）

- “⇧tab”
- “~/repos/sigo (main) ❯”
- “tests 412 passed · 0 fail”
- “Done in 48.2s”
- “git status --short”
- “M GLOSSARY.md”
- “M docs/design/IOSTerminal.dc.html”
- “git diff --stat”
- “GLOSSARY.md \| 6 ++++--”
- “docs/design/IOSTerminal.dc.html \| 41 ++++++++++++++++------”
- “pnpm design:check”
- “design:check 通过”
- “终端最后一帧（已中断）”
- “终端画面”
- “已中断 · 电脑重启”
- “今天 09:12 · ~/repos/sigo”
- “回复，⏎ 发送”
