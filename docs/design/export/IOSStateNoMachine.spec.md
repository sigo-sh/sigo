<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 状态 · 还没有电脑（IOSStateNoMachine）

- 源码：[IOSStateNoMachine.dc.html](../IOSStateNoMachine.dc.html)
- 源码哈希：`sha256:7de0c41d1993edb2`
- 分组：iOS 状态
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
| — | ios | implemented | 0 |

状态截图（`docs/design/export/IOSStateNoMachine/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | [default.dark.png](./IOSStateNoMachine/default.dark.png) |
| 默认 | light | [default.light.png](./IOSStateNoMachine/default.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--accent-foreground`、`--background`、`--card`、`--foreground`、`--hair`、`--key`、`--muted-foreground`、`--text-3`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--accent-dim`、`--accent-foreground`、`--background`、`--card`、`--foreground`、`--hair`、`--key`、`--muted-foreground`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- button aria-label=“设置” type=“button”
  - svg
- svg
- h1 “还没有电脑”
- p
  - “在电脑上装 Sigo，用 alex-chen 登录。”
  - “电脑上线后会自动出现在这里。”
- a
  - svg
  - “把下载链接发到电脑”
  - “macOS · Windows · Linux 桌面版”
- svg
- “服务器没有图形界面”
- “sigo login”
- button aria-label=“复制命令” type=“button”
  - svg
- p “命令行登录会显示一个短码，在这台 iPhone 上确认即可。”
- div role=“status”
  - svg
  - “等待电脑上线…”

## 文案

### 模板

- “设置”
- “还没有电脑”
- “在电脑上装 Sigo，用 alex-chen 登录。”
- “电脑上线后会自动出现在这里。”
- “把下载链接发到电脑”
- “macOS · Windows · Linux 桌面版”
- “服务器没有图形界面”
- “sigo login”
- “复制命令”
- “命令行登录会显示一个短码，在这台 iPhone 上确认即可。”
- “等待电脑上线…”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
