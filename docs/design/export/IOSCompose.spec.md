<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 长文本编辑（IOSCompose）

- 源码：[IOSCompose.dc.html](../IOSCompose.dc.html)
- 源码哈希：`sha256:de3022ce50f6526b`
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | ios | not-started | 0 |

状态截图（`docs/design/export/IOSCompose/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | [default.dark.png](./IOSCompose/default.dark.png) |
| 默认 | light | [default.light.png](./IOSCompose/default.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-foreground`、`--card`、`--foreground`、`--grab`、`--hair`、`--key`、`--modal`、`--muted-foreground`、`--scrim`、`--status-done`、`--terminal-background`、`--text-3`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--accent-foreground`、`--card`、`--foreground`、`--grab`、`--hair`、`--key`、`--modal`、`--muted-foreground`、`--scrim`、`--status-done`、`--switch-track-off`、`--terminal-background`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“写给 SIGO-13 收尾”
  - button aria-label=“收起，保留草稿” type=“button”
    - svg
  - “写给 SIGO-13 收尾”
  - “草稿已保存，断线也不会丢”
  - button aria-label=“发送” type=“button”
    - svg
  - label “回复内容”
  - textarea “先别推进 done。 我晚上在 Pixel 上补测这三项： 1. 只读查看时 PTY 尺寸不变 2. 接管后中文输入候选确认再发送 3. 系统返回键不会断开终端 测完我把截图贴到 SIGO-13，你再按结果勾验收。”
  - “截图 1”
  - “[配对页]”
  - button aria-label=“移除截图 1” type=“button”
    - svg
  - button aria-label=“添加图片” type=“button”
    - svg
  - p “图片先上传到电脑，以文件路径附在正文后面。”
  - “发送后按回车”
  - “整段作为一次粘贴送入，再按 ⏎”
  - button role=“switch” aria-label=“发送后按回车” aria-checked=“true” type=“button”
  - button aria-label=“粘贴” type=“button”
    - svg
  - button aria-label=“照片” type=“button”
    - svg
  - button aria-label=“插入常用片段” type=“button”
    - svg
  - “108 字”
  - button aria-label=“听写” type=“button”
    - svg
    - “听写”

## 文案

### 模板

- “写给 SIGO-13 收尾”
- “收起，保留草稿”
- “草稿已保存，断线也不会丢”
- “发送”
- “回复内容”
- “先别推进 done。 我晚上在 Pixel 上补测这三项： 1. 只读查看时 PTY 尺寸不变 2. 接管后中文输入候选确认再发送 3. 系统返回键不会断开终端 测完我把截图贴到 SIGO-13，你再按结果勾验收。”
- “截图 1”
- “[配对页]”
- “移除截图 1”
- “添加图片”
- “图片先上传到电脑，以文件路径附在正文后面。”
- “发送后按回车”
- “整段作为一次粘贴送入，再按 ⏎”
- “粘贴”
- “照片”
- “插入常用片段”
- “108 字”
- “听写”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
