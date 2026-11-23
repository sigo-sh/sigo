---
status: accepted
date: 2026-07-23
supersedes: []
amends:
  - 0066-prediction-deposit-account-model-and-per-venue-funding
superseded_by: []
amended_by: []
codified_in: []
---

# Prediction 充值 UX 形态 = 弹窗，不是页面（推翻 ADR-0066 决策 11）

## Status

accepted（2026-07-23，`.scratch/prediction-deposit-modal/` 五票实现）。

**部分 supersede [ADR-0066](./0066-prediction-deposit-account-model-and-per-venue-funding.md) 决策 11
（「UX 形态 = 页面/面板，不是 modal」）**——0066 的其余决策（账户模型返回集合 / 不引官方 SDK + 常量漂移探针 /
per-venue funding / 地址语义进类型系统）**全部不受影响，仍然有效**。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（ADR-0065：prediction 是本仓唯一非-HL 集成）。

## 背景

`/prediction/deposit` 是一条整页路由。用户在 `/prediction/mine` 看自己的持仓、发现 Cash 不够，点 Deposit
——**整个页面被换掉**；充完值要按浏览器后退键才回得去。从行情详情页的下单票据点 ➕ 更糟：正在看的那个盘、
填了一半的下单票据，全没了。

充值本身是一个**十几秒的旁支动作**（实测跨链 Arbitrum→Polygon 全程 < 30 秒），却被做成了一次**主干导航**。
这个量级错配是当前形态的全部问题。

## 决策

### 1. 充值收进 452px 模态弹窗，整页路由删除

`PredictionDepositDialog` 从两个既有入口原地拉起（mine 页的 Deposit 按钮 / 详情页下单票据的 ➕），
关掉即回到原处、不离开当前页。`/prediction/deposit` 路由（`.tsx` + `.lazy.tsx`）与 `DepositPage` 一并删除。

**不留 redirect stub**：三行的兼容路由也是一个不该存在的文件；该功能上线不久、无 SEO 价值、无外部深链依赖。

### 2. 推翻 ADR-0066 决策 11 的依据 = **它的前提在实现里不成立**

原决策的理由是：「Polymarket 充值是 CEX 形状的**异步到账流**，用『必须开着才有效』的 modal 承载是错配」。

这条理由依赖一个前提——**关窗 = 丢追踪**。而实现里它是假的：

- **到账基线已持久化**（`depositBaseline` store 落 localStorage，按账户地址分键）；
- **`credited` 是渲染期派生**（余额 > 基线），**不是**某个 effect set 出来的组件状态。

⇒ 关窗**不丢追踪**，重开即接着显示在途进度。「modal 必须开着才有效」对本实现从来就不成立。

⚠️ **不是「当年判断错了」**：0066 决策 11 与「基线持久化 + 渲染期派生」这两件事是**同一批票**里定的，
写决策时那个实现细节还没落地。翻案的是**事实**，不是当年的推理质量。

### 3. 原决策仍成立的那一半：地址幂等

「收款地址幂等」（实测同账户重复调 `POST /deposit` 返回相同地址）这条事实不变——它反而是**弹窗可行的基础**：
随开随取、关掉重开还是同一个，用户不必担心刚复制的地址失效。

### 4. 物理落点受两道机器闸约束

- `package-by-feature/no-sibling-face-import`（lint error）：`mine/` 与 `detail/` 是兄弟面，**不得** import
  `deposit/` 里的任何东西。
- `arch:dir-shape` 探针：区块根文件必须有 **≥2 个面消费者**。

⇒ 入口件 `PredictionDepositDialog` 住 `pages/prediction` **区块根**（被 `mine/` + `detail/trading/` 两个面消费
= 2 ✓）；它的私有内部件住同名 `deposit/` 子目录——**区块根文件引任意后代是 lint 规则明文放行的**
（规则源码：「文件直接在区块根 → 它没有『面』，引任何后代都合法」）。

`deposit/` 从此**不再是路由面**，是区块根件的私有内部件目录。

### 5. `(token, chain)` 组合的归一化是**领域规则**，落 `contexts/prediction`

新增 domain 纯函数 `reconcileDepositSelection`：输入 `/supported-assets` 全集 + 当前 (token, chain) 意图，
输出**保证合法**的 (token, chain)。**不变量**：输出恒对应 `/supported-assets` 里真实存在的一行。

这条规则若写在渲染层，就是「Up/Down ≠ Yes/No」那类**同一分派逻辑散在多处**、在本区块复发过三次的老病。
React-free、零 I/O、可脱 React 单测。

### 6. 链列表恒全量、分两组（PRD 两条 user story 互斥的裁决）

PRD story 8 要「选定某个币之后链列表只剩支持该币的链」，story 11 + 决策 4 又要「选了一条不支持当前币的链时
币被自动换成该链上的 USDC」，并明说该回退分支「一定会被走到」（Bitcoin 只有 BTC、Tron 只有 USDT）。
**链列表若真被收窄，第二条规则在 UI 上永远走不到。**

裁决：**链列表恒全量，分「支持当前币」与「切换后换币」两组**。story 8 的收窄语义落在第一组，
story 11 的自动换币在第二组真实可达 ⇒ 两条归一化规则都走得到，且屏幕上永远不出现非法组合。

### 7. 稿子里三处无数据支撑的元素删除

| 稿子元素 | 处置 | 依据 |
|---|---|---|
| Price impact 百分比（`0.00%` / `< 0.25%` / `< 0.10%`） | 删掉百分比、保留折叠壳，改成 `Deposit details` | bridge **没有任何报价 endpoint**；稿里的数是按币种类别写死的启发式。编一个金额相关的数字 = 对用户撒谎 |
| Lightning banner（BTC 闪电网络） | 整块删除 | `/supported-assets` 全文 0 处 lightning；Bitcoin 链只有 BTC 一个资产 |
| `You receive: USDC on Sigla` | 改为 `You receive: pUSD` | 到账资产是 pUSD，落在用户自己的 Polymarket 账户合约，不是 Sigla |
| 头部 `Sigla Balance: $10.00` | 改为 **Polymarket balance** + pUSD | **Sigla 不托管任何资产**（根宪法：不代发、不托管） |

### 8. 「两个裸 hex 不同屏」的既有安全约束在弹窗里继续成立

bridge 地址与账户地址在自然语言里长得一模一样（都是 42 字符 hex），设计者本人曾搞错过一次。弹窗更挤、
风险更高，故：**bridge 地址**全址、可复制、配 QR；**账户地址**短址、不可复制、灰色小字，且只出现在
**默认折叠**的 details 区 ⇒ 两个 hex 不同屏。

**地址族提示恒显、不进折叠区**——它是防丢钱信息，不是补充说明（折叠 = 默认看不见）。

### 9. 请求时机：不开窗不发请求

所有数据 hook 住在 `DialogContent` 内部的子组件里，Radix 关窗即卸载 ⇒ **不打开弹窗就不发 `POST /deposit`**
（申请充值地址是**有副作用的写请求**）。

**这是一条反回归线**：若把 hook 提到 `ProfileHeader` 层，就变成「每次进 mine 页都申请一次地址」——
一个纯新增的回归。e2e 有一条断言专门钉它。

## Consequences

**被接受的代价：**

- **深链能力消失**——从此发不出「点这里充值」的 URL，且不打算用 redirect stub 补。
- **关窗期间看不到进度**——关窗即不渲进度卡，重开接着追（基线仍在跑）。期间的唯一信号是 mine 页的余额数字。
  不做全局 toast / 常驻订阅。

**得到的：**

- 两个入口都不再丢上下文（持仓列表 / 填了一半的下单票据）。
- 充值的交互量级与它的实际耗时对齐。

## 刻意不做

- **Withdraw / 提现**——稿子头部画了两个按钮、`prediction-withdraw-modal.jsx` 稿也在仓库，但提现需要全新的
  领域能力（offramp 路径、签名、额度校验、到账判据），本仓零实现零实测，是反向对称的独立一票。
  **既不实现也不渲染占位**（沿 `ProfileHeader` 已确立的「不渲 `—` 占位、不承诺将来会有」）。
  ✅ **已由 [ADR-0082](./0082-prediction-withdraw-two-step-single-signature.md) 兑现**（2026-07-24）：
  两步、一次签名、提现地址不进状态。本条到此为止，不再是「刻意不做」。
- **滑点 / 价格影响的真实报价**——bridge 无此 endpoint；若将来出现，是独立一票。
- **多账户切换充值目标**——仍是「只告知不支持」（`OtherAccountsNotice`，mine 页在渲，不进弹窗）。
- **mobile 壳**——`apps/mobile` 不消费 `@sigla/prediction`。
