# Sigo

所有回复、提问和代码注释用简体中文，称呼用户「大佬」；套用英文 skill 模板时，标题和问题也译成中文，术语、命令、代码保留原文。

Sigo 让开发者从浏览器查看 herdr-core 终端，并逐步接续工作。

- 命名按 [GLOSSARY.md](./GLOSSARY.md)。决定状态归属或跨 context 入口前，读 [领域模型](./docs/domain-model.md)。core 持有终端生命周期，Access 管设备与会话。
- `apps/` 装配可运行应用，`contexts/` 持有领域约束或投影，`packages/` 提供通用能力，`tooling/` 放质量门、测试配置和开发工作流工具（如 `tooling/ticket` 票务 CLI）。
- 跨包依赖只经声明的 `exports`。Context 的 `/contract` 发布线上结构，`/server` 发布 React-free 服务，`/client` 发布客户端共用的 React-free 流程（access、accounts、relay）。React 渲染在客户端壳内，context 共享 hook 进入 `src/headless/`。
- 域和基础设施保持 React-free。TypeScript 使用严格检查、具名导出与明确的外部输入校验。React Compiler 管理渲染优化。
- 实现或修改界面前，先在 [设计稿索引](./docs/design/README.md) 找对应画板。找到就 `pnpm design:render <Board>` 渲染状态 PNG，按 PNG（观感）、`spec.md`（清单）、`.dc.html` 源码（精确值）和设计决策实现结构、状态、文案与交互，视觉值经 `packages/design-tokens` 和组件库落地；与设计稿不一致处记在 `docs/design/manifest.json` 对应条目的偏差里并带票号。没有对应画板时沿用设计决策和现有组件库。
- 终端协议改动以隔离 core 验证。用临时 HOME、XDG 目录及显式 `HC_SOCKET`，结束时停止该 core。
- 日常开发入口是 `pnpm dev`：Companion + Vite 热更新，浏览器里开发。默认连日常 core（真实终端数据，布局与 Space 会写进去）；agent 在 worktree 里自行起实例时加 `--dev-core` 连共享开发 core（`pnpm dev:core status|stop`），不碰大佬的日常 core；用法见 `worktree` skill。只有改标题栏、菜单快捷键、托盘这类原生壳能力时才用 `pnpm dev:desktop`（同一套 Companion + Vite，再开一个热更新的桌面窗口；见 `verify-desktop` skill）。验收仍用隔离 core。
- 质量门：本地日常跑 `pnpm check`（格式、lint、类型、构建、单测，不含 Playwright），改到界面或协议时补相关的 `playwright test <spec>`；全量 Web e2e 由 CI 的 `e2e` job 负责，本地不要主动跑 `pnpm check:full`。收票、合入、推送的现有闸口仍按票务工具为准；只有需要本地复现整轮时才手动跑 `pnpm check:full`。验收场景和启动步骤见 [README.md](./README.md)。
- Sigo 票在 [Multica](https://multica.sigla.pro/sigo/issues)，用 `node tooling/ticket/cli.mjs show SIGO-<n>` 读取（自动解析 `sigo` 工作区）。票的开工、收尾、合入用 `node tooling/ticket/cli.mjs start|close|land|cleanup`，它负责勾验收、发证据、推状态；不手敲 tracker 写命令。

## 项目 skill

任务开始前按触发条件加载 `.agents/skills/<name>/SKILL.md`；`.claude/skills` 是同一目录的符号链接。`architecture-to-tickets`、`ticket-pipeline`、`implement-ticket` 以及插件的 `/to-spec`、`/to-tickets` 带 `disable-model-invocation: true`，只能由用户显式点名或调用，agent 不因触发词自行加载；其余 skill 按触发条件加载。验收共用约定见 [docs/agents/acceptance.md](./docs/agents/acceptance.md)。

| 任务                                                                      | skill                      |
| ------------------------------------------------------------------------- | -------------------------- |
| 写或改 TypeScript / React，判断分层、输入校验、包边界，对照设计稿实现界面 | `coding-standards`         |
| 出画板、改画板，导出 spec.md 与状态 PNG，更新 manifest                    | `design-board`             |
| 改 token、新增或修改组件库组件，写组件规格，更新 Gallery 基线             | `design-system`            |
| 交付界面前跑 Gallery 回归与 axe，出实现与画板的并排对照                   | `design-review`            |
| 根据改动和验收项选择平台、组织定向验收并汇总证据                          | `verify`                   |
| 启动 Companion + Web，验收账号接入、查看、接管、探针输入与尺寸            | `verify-web`               |
| 启动桌面工作台，验收本机 core 发现与终端交互                              | `verify-desktop`           |
| 在 iOS / Android 模拟器或真机验收账号接入、接管、中文输入、旋转、系统返回 | `verify-mobile`            |
| 编写或审查 Playwright 验收，选择测试层与断言目标                          | `e2e`                      |
| 在限定范围探索式巡检，复现并分类未知问题                                  | `dogfood`                  |
| 创建、列出、清理隔离 worktree；多 worktree 各跑 `pnpm dev` 并行调试       | `worktree`                 |
| 提交指定任务变更并检查敏感内容                                            | `commit`                   |
| 按实际远端和 `pnpm check:full` 推送当前分支                               | `push`                     |
| 把 grill 定型的方案写成 spec 父票，再拆成带 stage 的子票                  | `/to-spec` → `/to-tickets` |
| 把一批架构、review 或诊断候选核实分档后开成 SIGO 票                       | `architecture-to-tickets`  |
| 批量分诊 SIGO 票                                                          | `triage-batch`             |
| 编排父票：每张子票开独立会话，核对、交接、统一 review、收口               | `ticket-pipeline`          |
| 在独立会话里实现一张票（单票，或编排者开子会话时的首条 prompt）           | `implement-ticket`         |
| 部署 Web 静态站与 Relay Worker，做上线核验和回退                          | `deploy`                   |
| 出 Android APK、iOS 真机构建、评估 TestFlight                             | `ship-mobile`              |
| 评估和准备桌面 dmg、签名、公证、分发                                      | `package-desktop`          |

## 其他 agent 文档

- [Multica 约定](./docs/agents/multica.md)：项目、状态、标签和 tracker 命令约定，票务 skill 共用。
- [模型路由](./docs/agents/model-routing.md)：`/implement-spec` 派 subagent、`ticket-pipeline` 开子会话前必读；给每张子票选 opus 或 sonnet 并先列路由表。
- [React 诊断评估](./docs/agents/react-diagnostics.md)：为何暂不接入 react-doctor，手工试用的固定版本和重评条件。
- [存储数据字典](./docs/agents/storage-dictionary.md)：持久化文件、key 形状、删除时机，以及改 schema 时必须同步更新的位置。

## Agent skills

### Issue tracker

SIGO 票在 Multica，父票 + 带 stage 的子票。See `docs/agents/issue-tracker.md`.

### Triage labels

五个默认分诊角色，标签名与角色同名，配套状态按 Multica 约定。See `docs/agents/triage-labels.md`.

### Domain docs

单 context：根目录 `GLOSSARY.md` + `docs/adr/`，上下文图见 `docs/domain-model.md`。See `docs/agents/domain.md`.
