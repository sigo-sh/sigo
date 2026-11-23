---
name: mobile-trade-parity-audit
description: 以 Sigla Web testnet 交易页为能力基准，审计原生 Mobile 交易页的功能缺失与行为偏离，默认执行 testnet 写动作并产出实测证据和落在 Multica 待规划、带 needs-triage 标签的票。参数为交易功能面或 all。
---

# Web → Native Mobile Trade Parity Audit

审计 `apps/mobile` 原生交易面相对 Sigla Web 的能力差异。终点是**逐格实测矩阵、Multica 票（`SIG-<n>`）与审计台账回写**；不改产品代码。

## 基准与边界

- Web 能力基准：`https://testnet.sigla.pro/en-US/trade/ETH`。`>=1001px` 桌面布局定义完整能力集合；`<=1000px` compact 布局只作原生信息架构参考。
- Mobile 审计对象：当前 worktree 构建并运行在 iOS Simulator 的 `apps/mobile`。
- 对齐的是同一用户任务的入口、字段语义、校验、提交结果、反馈与持久化，不要求 DOM 与 RN 像素级一致。表格变卡片、hover 变点击、Dialog 变 Bottom Sheet 都可能是原生等价实现。
- Web 是产品 parity 基准；涉及 HL 协议或金融语义时，Hyperliquid 官方文档和 `/info` / wire 仍是终审。Web 疑似有错时列为「基准存疑」，不要求 Mobile 照错实现。
- 允许写 `.scratch/mobile-trade-parity/` 证据、更新本 skill 台账并创建或评论 Multica 票；除此之外不改仓库实现。

## 参数与执行粒度

调用形态：`$mobile-trade-parity-audit <功能面|all> [live|observe]`。省略模式时按 `live` 执行。

- 默认 `live`：在 Web 与 Mobile 执行 testnet 写动作，验证真实提交、权威回读、客户端回显与账户清理；安全规则见 [`references/maestro-audit-playbook.md`](./references/maestro-audit-playbook.md)。
- `observe`：只有用户显式指定时才启用。两端可以输入、切状态、打开确认界面和读取数据，但不执行最终金融提交；没有确认界面的 Cancel/Modify 等即时写动作停在点击前，标 `blocked-live`。
- `observe` 下含必测写结果的功能面会诚实收口为「部分审」，不是执行失败，也不能标「已审」。
- 一次调用审一个功能面；`all` 按 [`references/mobile-trade-surfaces.md`](./references/mobile-trade-surfaces.md) 的三个批次顺序执行，每面独立收尾并回写。
- 参数不在清单时，列出最接近的候选面让大佬裁决；不静默归并。

## 开工前读取

| 时机 | 文件 |
|---|---|
| 每轮开始，取参数、前缀与必测格 | [`references/mobile-trade-surfaces.md`](./references/mobile-trade-surfaces.md) |
| 定性任何差异前 | [`references/cross-platform-judgement-rules.md`](./references/cross-platform-judgement-rules.md) |
| 操控模拟器或执行写动作前 | [`references/maestro-audit-playbook.md`](./references/maestro-audit-playbook.md) |
| 去重预查与收尾回写 | [`references/audit-ledger.md`](./references/audit-ledger.md) |
| Web 实操前 | `ego-browser` skill |
| Mobile 启动与 Maestro 操作 | [`../run-mobile/SKILL.md`](../run-mobile/SKILL.md) + [`../verify-mobile/SKILL.md`](../verify-mobile/SKILL.md) |
| 工作区与开票规范 | [`../../../apps/mobile/AGENTS.md`](../../../apps/mobile/AGENTS.md) + [`../../../apps/web/src/pages/trade/AGENTS.md`](../../../apps/web/src/pages/trade/AGENTS.md) + [`../../../docs/agents/issue-tracker.md`](../../../docs/agents/issue-tracker.md) + [`../../../docs/agents/triage-labels.md`](../../../docs/agents/triage-labels.md) |

`verify-mobile` 只提供 dev-client / Maestro 操作机制；其中声称当前 testID 数量、flow 清单或可写能力的段落必须用本轮 `rg`、hierarchy 和 handler 接线重新推导。README、PRD 与源码注释同样只提供操作线索。功能现状按「真实 UI → 可执行 handler/mutation → 已运行测试 → 文档」取证，详见判定规则。

## 流程

### 0. 锁定基线并去重

记录 Web URL、实测时间、locale、theme、两个 viewport；记录 Mobile commit SHA、App 版本、模拟器设备/iOS、Metro 对应 worktree，以及两端账户、市场、登录、Enable Trading、仓位和挂单状态。

按该面的**固定票前缀**与关键词搜索 Multica（`multica issue search … --include-closed`）与 Linear 冻结存档（`SIGLA-<n>`，只读），包含 Done/Canceled；同轮再搜 `mobile` / `native` + `隐藏` / `下线` / `暂不支持` / `不做` / `defer` / `out of scope`。按 issue-tracker 规则同时按内容检索全部 `.scratch/<feature>/PRD.md` + `.scratch/<feature>/issues/*.md` 与冻结 GitHub issues，不能只查 `native-mobile-app`，也不按日期推断该去哪份存档。读取台账里该面的旧尾巴。冻结资料只读、可引证，但不能单独证明当前 intentional。已有 Multica 票只补 comment；Canceled 票复现则 comment 并列入待裁决，不擅自重开。既有票在 Linear 冻结存档时不往那边写：在 Multica 新开票，正文引 `SIGLA-<n>`。

完成标准：本轮基线可复现，既有票与明确裁剪决策均已列出。

### 1. 建 Web 能力契约

用 `ego-browser` 在同一 task space 打开 Web 基准，按该面的原子矩阵枚举入口、字段、默认值、全部控件与动作、非法输入、确认、toast、结果和持久化。桌面版先跑完整能力，compact 版只核等价入口与响应式裁剪。每格保存截图或抄录关键文本/数值；完成审计后按 ego-browser 规则关闭 task space。

`observe` 下先判断一次点击是否立即写状态：即时 Cancel/Modify/Submit 停在点击前；有确认界面的动作只到最后安全边界。该格保留真实 UI 证据和代码入口，结果标 `blocked-live`，不能为了满足完成标准操作共享金融状态。

再用 `rg` 检查 Web 对应源码与 E2E，补出条件渲染、隐藏菜单和状态门；线上行为仍优先于本地源码。

完成标准：矩阵中每个 Web 格都有线上实测记录，或有具体 `blocked-live` 与最后安全边界；代码发现但线上不可达的项明确标注，不拿源码填格。

### 2. 建代码映射

为每项能力记录 `Web UI → shared headless capability → Mobile UI`，用于发现候选遗漏、判断接线断点并给 issue 提供实现指针。代码只能产生 `code-only-candidate`，不能把格子判绿或直接开票。

完成标准：每个候选缺口都查过 Mobile 路由、屏幕、sheet、handler/mutation 与现有 Maestro flow，不以单次截图里的「没看到」证明缺失。

### 3. Mobile 同状态复演

若 App 未运行先走 `run-mobile`；随后按 `verify-mobile` 与 Maestro playbook，在相同市场、账户和业务状态逐格复演。ETH 固定入口用 `sigla-testnet://market/ETH`，不要用会继承旧 active market 的 `sigla-testnet://trade`。每次有意义的动作后断言并截图，必要时读取 hierarchy。

缺 selector、认证、资金、特定账户状态或当前模式不允许写时，分别标 `blocked-selector` / `blocked-auth` / `blocked-state` / `blocked-live`，说明已尝试路径；blocked 不是 gap，也不计入已实测。

完成标准：每格都有 Mobile 实测结论或一个具体、可解除的 blocker。

### 4. 定性与写动作

逐格应用 cross-platform judgement rules，只用 `aligned` / `native-equivalent` / `gap` / `intentional-or-na` / `blocked` 五种终态。实时数值按同状态采样；写动作分显示层与提交层。`live` 模式开工前必须证明两端都在 Hyperliquid testnet；每个写动作必须完成「确认界面 → HL `/info` 回读 → 客户端 toast/列表/仓位回显 → 账户清理」四联证据。

完成标准：不存在仍标 `code-only-candidate` 却被写成确认结论的格子。

### 5. 开票

每个确认 gap 一张票，标题前缀逐字复制 surfaces 该行，一轮内不换前缀。按 [`issue-tracker.md`](../../../docs/agents/issue-tracker.md)「建票契约」显式写 `--status backlog`、负责人 = 建票人（`--assignee-id`）、`--project`；建完追加 `needs-triage` 与性质标签二选一：`bug`（行为错）/ `feat`（能力缺失、体验改进）。不设 parent / stage 或其他标签。正文模板见判定规则。

Multica 因认证或服务异常写不进去时，只诊断一次；把确认 gap、证据与失败原因完整写入本轮 `FINDINGS.md` 和收尾回复，不伪报已开票。

完成标准：每条确认 gap 有票号、既有票 comment，或有明确的 tracker 外部 blocker。

### 6. 收尾与回写

证据落到 `.scratch/mobile-trade-parity/<YYYY-MM-DD>/<surface>/`，截图按 `web-*` / `mobile-*` 成对命名。回复固定七节：

1. 新票与既有票 comment；
2. Mobile 已确认缺失；
3. `aligned` 与 `native-equivalent`；
4. `intentional-or-na`；
5. 存疑与 blocked；
6. 既有 Done 票线上复验（✅ 已对齐 / 👻 幽灵 Done / 🔁 回归）；
7. 覆盖率与双端基线指纹：`已实测 N / 应测 M / N/A K / blocked B`。

最后回写 [`references/audit-ledger.md`](./references/audit-ledger.md)。只有 `blocked=0` 且所有应测格均已归类，才能把该面标为已审；只要 `blocked>0` 就标部分审并保留尾巴。
