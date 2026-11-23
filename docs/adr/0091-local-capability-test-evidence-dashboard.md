---
status: accepted
date: 2026-08-09
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 本地 capability 测试证据地图：产品能力主轴 × 六类证据

Sigla 已按 [ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md) 建立 unit / integration / e2e 分层，但测试文件数量、代码覆盖率或一排绿色 workflow 都不能直接回答“两人团队应该去哪里补测试、当前改动破坏了什么”。第一阶段建设的是**本地测试证据地图**，不是发布门或完整测试平台：它只表达当前工作区的覆盖与运行证据，不包含 CI、部署、审批责任或共享发布历史。

## 决策

### 1. 产品 capability 是主轴，证据目的、测试层和平台是独立维度

稳定 capability ID 只描述用户可感知的产品能力，例如 `perps.order.submit`、`perps.order.cancel`、`perps.position.pnl`；不再把 `formula`、`ui`、`journey`、`web` 等证据或平台信息编码进 ID。首页以 capability 为行，按六类证据展开：

| 证据 | 证明什么 |
|---|---|
| **Kernel** | 金融公式、领域规则、状态机、读模型；`formula` 是其 subtype |
| **Integration** | decode→投影、draft→submit、API / 存储契约 |
| **UI State** | loading、empty、error、disabled、success 等状态 |
| **Visual** | 布局、遮挡、溢出、响应式基线 |
| **Web Journey** | 浏览器中的用户流程 |
| **Mobile Journey** | 原生 App 中的用户流程 |

`unit / integration / e2e` 仍是测试执行层，`core / web / mobile / server` 是平台或运行边界；二者都独立记录，不能与“这条证据想证明什么”混用。这样一行 `perps.order.submit` 能同时暴露 Kernel、Integration、UI、Web 与 Mobile 的缺口，而不是散落为互不相干的三个 capability。

### 2. Catalog 只登记关键产品能力，并声明证据要求与 scenario

版本化、类型校验的 TypeScript catalog 只登记约 15–30 个资金风险、交易写路径与关键金融读真相，不把每条测试或普通 helper 升格为 capability。首批范围为：

- **Account**：`account.session.establish`、`account.trading.enable`、`account.network.ensure`。
- **Perps**：`perps.market-data.observe`、`perps.order.estimate`、`perps.order.submit`、`perps.order.cancel`、`perps.order.modify`、`perps.position.close`、`perps.position.tpsl`、`perps.margin.adjust`、`perps.position.pnl`、`perps.position.liquidation`。
- **Spot / Funds**：`spot.order.submit`、`spot.order.cancel`、`funds.deposit`、`funds.withdraw`。
- **Prediction**：`prediction.market-data.observe`、`prediction.trading.enable`、`prediction.order.submit`、`prediction.order.cancel`、`prediction.deposit`、`prediction.withdraw`、`prediction.settlement.read`。

Vault、Staking、Portfolio、普通导航、格式化与文案测试仍进入全仓测试资产盘点，但不进入首批关键 catalog。`server.builder-signing` 之类内部模块不是用户 capability，而是 `prediction.order.submit` 等能力的 Integration 证据。

每个 capability 对六类证据分别声明 `required`、`optional` 或 `not-applicable`，并为 required 格子列出最小 scenario requirements。比如 `perps.order.submit` 可以在一个 capability 下要求 `market`、`limit`、`invalid-input`、`payload-shape`、`accepted`、`rejected` 等 scenario；只有用户目标、风险或依赖边界明显不同才拆成另一个 capability。任一 required 测试失败则格子红，required scenario 未运行或不齐则黄，全部 required scenario 通过才绿；不在首页展示会掩盖关键失败的“90% 通过率”或单一总信心分。

Catalog 可以记录 `dependsOn`，页面同时展示能力自身的直接证据与未证明的上游依赖，但第一版不递归改写下游状态。比如 mock auth 下的 `perps.order.submit` 可以直接证据为绿，同时明确提示 `account.trading.enable` 尚未证明，避免把“下单接线通过”和“真实用户能完成授权”混成一个结论。

### 3. 只给指定证据测试加结构化 metadata

不要求全仓四百多条测试全部打标签。Catalog 每个 required scenario 必须由至少一条**指定证据测试**通过原生结构化 metadata 关联 capability、evidence kind 与 scenarios；Vitest、Playwright 使用原生 metadata / tags，Maestro 使用 Flow properties，不把 ID 塞进测试中文标题。一个测试可以证明多个 capability，但必须对每项结论都有真实断言。

普通未标注测试继续出现在资产盘点与全局失败区；存量还可按 workspace、路径、后缀和标题做辅助推断。页面必须区分 `explicit`、`inferred`、`unmapped`，不得把推断映射冒充可靠覆盖，也不得因为失败测试未被指定为 evidence 就把它隐藏。

自动 validator 代替人工维护 Dashboard 格子：检查 capability ID 唯一、依赖存在且无环、metadata 不引用未知能力、evidence kind 符合 catalog、每个 required scenario 至少有显式证据、删除或重命名测试后不存在孤儿 requirement。改变关键产品行为时，测试与 catalog 在同一变更中更新；页面状态和统计全部生成，禁止手工编辑。

### 4. 薄 adapter 生成当前工作区证据，详情复用 runner

各 runner 的 raw result 与 artifact 经薄 adapter 归一化为版本化 canonical evidence JSON；JUnit XML 只是 Vitest、Playwright、Maestro 的最低公共交换层，不是领域模型，因为它不能无损承载现代 runner 的 metadata、trace 和附件。Canonical evidence 至少保留 runner、workspace、layer、platform / environment、稳定测试身份、源文件、状态、耗时、retry、时间戳、git SHA、clean / dirty、执行过与未执行的 suite、capability / scenario metadata、映射来源和 artifact references；raw result 原样保留以便追溯。

本地页面只实现 capability × evidence 总览、缺口、失败、依赖风险、未分类资产和当前运行结果，并链接详情。它不重新实现测试执行器、coverage viewer、trace viewer、截图 diff viewer、日志或步骤页面：Vitest 继续负责 Kernel / UI State 及其 HTML/UI/coverage，Playwright 负责 Web UI / Visual / Journey 及其 HTML/Trace Viewer，Maestro 负责 Mobile Journey 及其 detailed HTML 与 artifact。

自研页面第一版不保存“最近 20 次”或趋势。每张快照醒目显示 SHA、clean / dirty、时间、环境和 suite 范围；本地 dirty tree 的绿色结果只代表当前工作区，不能冒充共享版本证据。Tracer spike 已证明 Allure 使用稳定 history path 即可连续生成本地 history、无需手工搬运旧报告，因此详情/history 层采用 Allure；Sigla 页面不重复实现 history。

### 5. 先用 tracer spike 证明自研首页的独特价值

Allure Report 3 是免费开源（Apache-2.0）的候选统一详情与本地历史引擎，但不直接成为第一版前提。先做一个 **0.5–1 工作日、最多三条测试**的 tracer spike：一条 Vitest Kernel / formula、一条 Playwright Journey、一份 Maestro 转换结果。Spike 同时生成 Allure 原生 behavior / feature 视图与使用同一批结果的最小 capability matrix，并放入一个“已声明但零测试”的能力，验证：

- capability / scenario metadata 能否跨 runner 保留；
- Playwright trace、截图和 Maestro artifact 能否无损到达；
- 第二次运行的 history 是否自动出现；
- Allure 能否表达零测试 capability 与 `required / optional / not-applicable`；
- 两位维护者能否在 30 秒内找到最大风险缺口。

Spike 必须在 `.scratch/test-evidence-dashboard/allure-spike/` 留下 `FINDINGS.md`、命令、截图、样例结果和 prototype patch / branch reference，并给出 `adopt / reject`。超过一天、需要常驻服务、需要手工搬 history、或 Maestro adapter 明显复杂，任一成立即 reject；能力地图仍链接 runner 原生报告。

只有 spike 证明 Allure 无法直观表达声明缺口，才建设薄 capability 首页，并为它设置 **最多三个工作日**的退出条件：必须能扫描全仓测试资产、展示首批关键 capability 与六类证据、区分三种映射来源、显示缺口和当前运行结果、跳到原生详情。超时则停止自研页面，退化为版本化 catalog + CLI 文本报告。测试系统不能比被测产品更难维护。

**Spike 结果（2026-08-09）**：采用 Allure Report 3 作为详情、artifact、Playwright trace 与自动本地 history adapter；拒绝把 Allure 原生首页作为 capability completeness 权威。相同输入下，Allure 显示 3/3、100% passed（另有一次 retry 次级提示），却完全不显示 catalog-only 的 `funds.withdraw`；最小矩阵则显示其四个 required 缺口，并将 retry 前失败标红。由此满足建设薄首页的前置条件。Spike 在 `prototype/test-evidence-allure` 分支的 `0c223134` 留存完整 `FINDINGS.md`、命令、截图和样例结果；正式实现由 GitHub #74 规格及其 sub-issues 跟踪，第一条 Kernel tracer 为 #75。Prototype 的演示样式、正则 XML parser、重复 runner config 与直接 Allure labels 不进入正式实现。

## Considered Options

- **按 Formula / UI / Journey 分三套 capability**：贴近测试工具，但把产品能力与证据目的混为一谈，无法一眼看到同一用户能力跨层、跨平台的缺口。否。
- **完全自研测试平台**：能精确表达 Sigla 风险，但会重复实现成熟 runner 已有的报告、trace、截图与历史，维护成本不适合两人团队。否。
- **直接以 Allure 为全部真相源**：跨 runner 报告能力最接近目标，但不天然知道 catalog 中零测试的能力，也不能代替 required scenario 规则；先 time-box spike，仅候选为详情引擎。否。
- **要求所有测试打 capability 标签**：映射最完整，但迁移与持续维护成本过高；只标指定证据测试，普通测试仍纳入资产与全局失败。否。
- **只展示代码覆盖率、测试数量或统一通过率**：不能证明公式 oracle 正确、关键 UI 状态存在或用户旅程可走通，且会产生虚假高分。否。
- **第一版自研本地历史**：两台机器的历史不可直接比较，也不是发现当前覆盖缺口的必要条件；能从 Allure 零维护复用则使用，否则延后。否。
- **ReportPortal / Codecov Test Analytics / Chromatic**：分别适合大规模集中失败分析、云端 CI 测试健康度和专业云端视觉基线；均偏离本地优先 MVP，等相应真实痛点出现再评估。否。

市场能力、许可证和官方一手来源见 [`.scratch/test-evidence-dashboard/FINDINGS-market-practices.md`](../../.scratch/test-evidence-dashboard/FINDINGS-market-practices.md)。
