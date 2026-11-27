<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 连不上 core（DeskStateCoreLost）

- 源码：[DeskStateCoreLost.dc.html](../DeskStateCoreLost.dc.html)
- 源码哈希：`sha256:4dad234f7ab67828`
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | desktop | implemented | 4 |

状态截图（`docs/design/export/DeskStateCoreLost/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | [default.dark.png](./DeskStateCoreLost/default.dark.png) |
| 默认 | light | [default.light.png](./DeskStateCoreLost/default.light.png) |

## 共享组件

- **DeskShell**（theme={{theme}}，dim-main={{ true }}，work-notice={{notice}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “连不上本机 core”
- “~/.local/state/herdr/core.sock 没有响应”
- “已重试 3 次，下次 8 秒后”
- “下面是断开前的画面，不能输入。”
- “立即重连”
- “换一个 socket”
- “终端跑在 core 里。如果 core 进程本身停了，先在终端里用”
- “hc ls”
- “确认终端是否还在。”
- “查看连接日志”
