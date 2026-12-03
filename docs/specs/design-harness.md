# 设计 harness：分层单一来源与视觉闭环

本文件记录设计相关 AI harness 的目标架构、已定决策、分阶段顺序和验收方式。父票 SIGO-129，子票 SIGO-130 至 SIGO-139（4 个 stage）。相关文档：[设计稿索引](../design/README.md)、[设计基础与组件库](../design-system/README.md)、[ADR-0010 动效](../adr/0010-motion-system.md)。

## 原则（2026-11-27 大佬授权按最佳实践拍板）

不背历史包袱，改动大也做。每类设计信息只有一个来源，其余全部从它生成；每条能机检的规则都进质量门；agent 读生成的 Markdown 和图片，不读画布源码猜样子。

## 现状差距（2026-11-27 核对）

| 问题                | 现状                                                                                                                                                                                   | 后果                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 值有两份来源        | 画板的 `docs/design/sigo-desk.css`、`sigo-ios.css` 手写；代码的 `theme.css` 由 `packages/design-tokens` 生成                                                                           | 画板和实现靠自觉对齐，必然漂移           |
| 命名两套            | 画板写 `--attention`、`--fg2`、`--fg3`；代码写 `--status-attention`、`muted`、`text3`                                                                                                  | agent 每次都要人肉翻译                   |
| 卡片方案 token 悬空 | `ground`、`card-dim`、`lift`、`rest`、`seg-bg`、`seg-on`、`needs-ring` 只在画板里                                                                                                      | 实现窗格卡片时无 token 可用              |
| 规格分散五处        | 设计准则与决策在 `docs/design/README.md`，组件流程在 `docs/design-system/README.md`，实现约束在 `coding-standards`「设计稿优先」，memory 复述了卡片方案，偏差一半在 README、一半在票里 | 改一处漏一处；agent 上下文被重复内容占满 |
| 画板不可见          | `.dc.html` 依赖画布运行时，离开画布不渲染；仓库没有导出图                                                                                                                              | agent 只能读 HTML 源码推断视觉           |
| 画板与代码无映射    | README 画板索引只列文件名，不指向路由、组件、状态                                                                                                                                      | 实现某画板时要自己找落点；无法统计覆盖率 |
| 视觉无回归门        | lint 只拦壳里的字面值；没有组件截图回归、没有画面对照、没有 axe                                                                                                                        | 组件被改坏、实现不像画板，都要人眼发现   |
| 出画板无流程        | 画板结构约定、状态矩阵、复用共享组件、发布步骤只存在于会话口述和 memory                                                                                                                | 每张画板写法不一；新会话从零摸索         |

## 目标架构

五层，每层一个来源：

| 层      | 内容                                                                   | 唯一来源                                                        | 生成物                                                 |
| ------- | ---------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------ |
| L0 意图 | 设计准则、设计决策及理由                                               | `docs/design/principles.md` + `docs/design/decisions/NNNN-*.md` | README 决策目录                                        |
| L1 值   | primitive → semantic → component 三级 token，platform × scheme 共 6 档 | `packages/design-tokens`（TS）                                  | web CSS、mobile 主题、画板 CSS、DTCG JSON、`tokens.md` |
| L2 组件 | 结构、变体、状态、用到的 token、可访问语义                             | web / mobile `ui/` 源码 + 同目录 `<component>.spec.md`          | Gallery 页面与截图基线                                 |
| L3 画面 | 画板 = 组件组合 × 状态矩阵                                             | 画布源码 `.dc.html`                                             | 每组状态一张 PNG、`<Board>.spec.md`                    |
| L4 对应 | 画板 × 状态 × 平台 ↔ 路由 / 组件 ↔ fixture ↔ 实现状态 ↔ 偏差           | `docs/design/manifest.json`                                     | README 画板索引、偏差表、覆盖率                        |

agent 入口只有 `docs/design/README.md`，它只做导航，正文全部来自上面五层或由它们生成。

## 已定决策（2026-11-27）

**L1 值**

- token 继续用 TS 编写：有类型、派生函数（同心圆角、胶囊圆角）、对比度元数据和单测，这些 DTCG JSON 表达不了。DTCG JSON 作为互通产物输出，不作为来源。
- 只保留一套语义名，画板、web CSS、mobile 主题共用。名字按用途起：`status-attention`、`surface-card`、`fg-muted`。旧名在同一张票里全量改掉，不留别名。
- `pnpm tokens:generate` 一次产出：web `theme.css`、mobile 主题、画板 `sigo-desk.css` / `sigo-ios.css`、DTCG JSON、`tokens.md`。生成物文件头写「生成产物，勿手改」。
- `tokens.md` 是给 agent 的精简参考：每个 token 一行，写名字、各档值、用途、什么时候不用。
- 卡片方案的 token 按上面的流程进 TS，删掉画板里的手写值。
- `tokens:check` 新增：画板引用的每个 `var(--x)` 都必须存在；没有被任何壳、组件或画板引用的 token 报错；所有声明了承载面的前景 token 跑对比度（`contrast.ts` 已有元数据，扩成全量）；每档 mode 槽位齐全，缺的必须是 `absent(原因)`。

**L0 意图**

- 设计准则单独成文，只写原则，不写值。
- 每条设计决策一个文件，格式仿 ADR：背景、决定、理由、被替代的旧决定。现在 README「已定的设计决策」各小节拆进去。
- 能机检的决策（蓝色只表示进行中、未读不用彩色圆点、非焦点卡片内容不降不透明度、图标不用 emoji）在决策文件里注明对应的 lint 规则或 Gallery 断言。
- memory 里 `design-principles`、`pane-card-style` 改成指向决策文件的一行指针，或删除。

**L2 组件**

- 每个组件旁边一份短规格：结构、变体、状态、token、可访问语义、禁止事项。新增组件时一起写。
- Gallery：web 开发路由、mobile 开发屏，渲染每个组件 × 每个状态 × 深浅两套主题，数据只用固定 fixture，不连 core、不连网。生产构建不包含 Gallery。
- 画板共享组件与代码组件同名、同 props（PaneCard、RequestCard、DeskShell 等），一一对应。画板改共享组件的 props 时，代码组件同票跟进或记偏差。

**L3 画面**

- 画板只能引用生成的 token CSS 和共享组件，不写字面值；导出脚本顺带检查。
- 画板的 `data-props` 就是状态矩阵，每组取值对应 manifest 里的一个状态和一个 fixture。
- 导出两样产物并提交：每组状态一张 PNG；一份 `<Board>.spec.md`，含结构树、全部文案、状态表、用到的组件和 token。`spec.md` 由 Node 脚本解析 `.dc.html` 源码生成；PNG 由内置浏览器打开画布、按状态逐个截图生成，流程写进 `design-board` skill。
- 画布外不能渲染这一点不改：PNG 和 `spec.md` 就是给仓库和 agent 的可读形态。
- 导出物同步检查（SIGO-135，2026-12-03 改）：`spec.md` 能离线重新生成，过期或手改报 error；状态 PNG 改为 `pnpm design:render` 本地渲染的构建产物，不提交、不登记，`design:check` 的 `render` 项只校验每个状态都能展开。画板字面色值的存量记在 `docs/design/literal-colors.baseline.json`，只许变少。目录、命名和截图步骤见 `docs/design/export/README.md`。

**L4 对应**

- `manifest.json` 每条记录：

  ```ts
  type BoardEntry = {
    board: string; // 画板文件名，不带扩展名
    state: Record<string, string>; // data-props 取值
    platform: "desktop" | "web" | "ios" | "ipad" | "android";
    target: { route?: string; component?: string };
    fixture?: string; // Gallery / Playwright 用的固定数据
    status: "implemented" | "partial" | "not-started";
    deviations: { what: string; why: string; ticket: string }[];
  };
  ```

- 输入用 zod 校验。README 的画板索引和「实现与画板的偏差」从 manifest 生成，不再手写；偏差只记在 manifest 一处，票里引用条目。
- 检查项：每张画板每组状态都有记录；`target` 指向的路由或组件真实存在；每条偏差都带票号；PNG 和 `spec.md` 与画板源码同步（按源码哈希）。

**L5 验证**

| 门                                                    | 拦什么                     | 质量门归属                            |
| ----------------------------------------------------- | -------------------------- | ------------------------------------- |
| lint `sigo/shell-visual-literal`                      | 壳代码写字面值             | 进（已有）                            |
| `tokens:check`                                        | 值漂移、对比度、缺槽、悬空 | 进                                    |
| `design:check`（manifest、导出物同步、画板无字面值）  | 映射缺失、导出过期         | 进                                    |
| web Gallery 截图回归（Playwright `toHaveScreenshot`） | 组件视觉被意外改动         | `pnpm check:full`                     |
| web Gallery axe 扫描                                  | 可访问性回退               | `pnpm check:full`                     |
| mobile Gallery 截图                                   | 同上                       | 不进，按 `verify-mobile` skill 按需跑 |
| 画面对照（实现截图与画板 PNG 同尺寸、同状态并排）     | 实现不像画板               | 不进；界面类票交付时必附              |

- 截图回归只截 Gallery，不截真实终端内容，避免不稳定。
- 画面对照不做像素 diff，由 agent 和大佬判断，证据进票。

**L6 harness**

| skill                                    | 管什么                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| `design-board`（新）                     | 出画板、改画板：结构约定、状态矩阵、复用共享组件、导出 PNG 和 `spec.md`、更新 manifest、发布 |
| `design-system`（新）                    | 改 token、加组件：改 TS → 生成 → 检查 → 写组件规格 → 进 Gallery → 更新截图基线               |
| `coding-standards`「设计稿优先」（精简） | 三步：查 manifest → 读 `spec.md` 和 PNG → 只用组件和 token；交付前走 `design-review`         |
| `design-review`（新）                    | 交付界面前跑 Gallery 回归和 axe，生成实现与画板的对照图，产出证据                            |

- `docs/design-system/README.md` 的流程内容迁进 `design-system` skill，README 只留目录说明。
- AGENTS.md 的 skill 表同步新增三项。

**DESIGN.md**

- 不引入为来源。它是 Google Stitch 提出的纯 Markdown 格式，没有 schema、校验和导出；Sigo 已有带类型和测试的 token、生成链和 lint，手写一份 DESIGN.md 只会多一份漂移源。
- 将来要接 Stitch 或其他只认根目录 `DESIGN.md` 的工具时，由 `tokens:generate` 生成一份只读兼容视图（原则摘自 L0，值来自 L1）。

## 阶段

| 阶段 | 内容                                                                                                                                  | 验收                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| P0   | 统一语义名；画板 CSS 改为生成；卡片方案 token 进 TS；`tokens:check` 加四项；生成 `tokens.md` 和 DTCG JSON                             | 手改画板 CSS 后 `tokens:check` 失败；画板引用不存在的变量时失败；全部画板改用新名后渲染不变（画布内截图前后对比）      |
| P1   | 拆出 L0 准则与决策文件；建 manifest 与 zod 校验；画板导出脚本（PNG、`spec.md`）；README 索引和偏差表改为生成；`design:check` 进质量门 | 删掉 manifest 一条记录或让偏差缺票号时 `design:check` 失败；README 两节与 manifest 一致；每张画板都有 PNG 和 `spec.md` |
| P2   | web Gallery、截图回归、axe；组件规格补齐共享组件；mobile Gallery 屏                                                                   | 改一个组件的 token 引用后截图回归失败；axe 在 Gallery 全部通过；mobile Gallery 在 iOS 模拟器可打开                     |
| P3   | 新建 `design-board`、`design-system`、`design-review` skill；精简 coding-standards；更新 AGENTS.md；清理 memory                       | 新会话只按 skill 完成一次「改 token + 改画板 + 实现 + 对照」演练，证据齐全                                             |
| P4   | 按需：DTCG 与 Figma 变量互通；生成兼容 `DESIGN.md`                                                                                    | 有实际消费方时再开票                                                                                                   |

P0 是其余阶段的前提。P1 和 P2 互不依赖，可并行。P3 依赖 P1、P2 的产物。

## 不做

- 不换 token 的编写语言，不引入 Style Dictionary 作为来源。
- 不做实现与画板的像素 diff。
- 不把 mobile 截图回归放进 `pnpm check`。
- 不改画布本身（Claude Design 运行时），只在仓库侧消费它的源码和截图。
