---
status: accepted
date: 2026-07-17
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0081-prediction-deposit-dialog-not-page
codified_in: []
---

# Prediction 充值：账户模型是复数、地址语义进类型系统、不引官方 SDK、per-venue funding

## Status

accepted（2026-07-17，`/grill-with-docs` + `/domain-modeling` 定案，`.scratch/prediction-deposit/` 八票实现）。
在 [`0065-prediction-polymarket-context-integration.md`](./0065-prediction-polymarket-context-integration.md) 之上展开
**Phase-2 的资金面**；**订正** 0065 Addendum 6 的两处结论（Cash 卡、`proxyWallet` 措辞）。

⚠️ **部分 superseded by [ADR-0081](./0081-prediction-deposit-dialog-not-page.md)**（2026-07-23）：
**只有 UX 形态那一条被推翻**——原「充值 = 整页/面板，不是 modal」（本篇决策 3 的「被拒方案」段落末句 +
`.scratch/prediction-deposit/PRD.md` 决策 11）改为**弹窗**，理由是那条的前提在实现里不成立（到账基线已持久化、
`credited` 是渲染期派生 ⇒ 关窗不丢追踪）。**本篇其余决策全部不受影响，仍然有效**：账户模型返回集合（决策 1）、
不引官方 SDK + 常量漂移探针（决策 2）、per-venue funding 即「不复用 funds 的 Universal Deposit Modal」
（决策 3 的主结论）、地址语义进类型系统（决策 4）。地址幂等这条事实同样不变——它反而是弹窗可行的基础。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（**非** HL 文档）。
⚠️ **本 ADR 多处以链上/API 实测推翻文档** —— 引证一律指明具体页面（该站并存 **Perps** 与**预测市场**两个产品，
账户模型完全不同；`api-reference/create-proxy` 与 `api-reference/get-balances` **属 Perps**，名字极具误导性）。
实测证据 + 可复跑脚本：[`.scratch/prediction-deposit/findings/A-account-model-and-bridge.md`](../../.scratch/prediction-deposit/findings/A-account-model-and-bridge.md)。

独立成篇而非挂 0065 Addendum 7：0065 已有 6 个 Addendum、439 行，主题是「context 怎么建」；
本篇四条决策都是**资金安全**性质、且都难逆（选错 = 用户的钱进错地方），挂成第 7 个 Addendum 会让它们
成为一篇「集成 ADR」的脚注。

## 背景

`contexts/prediction` 此前是**纯读**的：能看行情、看盘口、能把一笔单**填完**——然后卡死，因为
**用户在 Polymarket 上没有账户，也没有钱**。

但「加个充值」不是把钱搬过去那么简单。实测揭示三件让这个功能**危险**的事：

1. **我们不知道钱该往哪去。** 一个 EOA **同时确定性拥有 4 个钱包地址**（EOA 自己 / DepositWallet /
   Gnosis Safe / Poly Proxy）。"your Polymarket wallet address" **有四个候选答案**。
2. **传错地址不会报错，钱会静默作废。** `POST /deposit` 对**任何**地址都返 201 且不校验语义，而官方明写
   「pUSD held by the EOA **does not count as CLOB buying power**」
   （[trading/deposit-wallets](https://docs.polymarket.com/trading/deposit-wallets.md)）
   ⇒ **钱到账、余额可见、永远不能下单、全程零报错**。
3. **用户可能已经有账户了，而且不止一个。** 实测一个真实钱包：Gnosis Safe 里 10.00 pUSD、legacy
   DepositWallet 里 1.91 pUSD **同时存在**，而官方 SDK 的默认解析**只会返回后者**。

⇒ 用户的真问题不是「怎么把钱转进来」，而是 **「我的钱在 Sigla 里到底算不算数？」**
一个把钱送到用不了的地方、或看不见用户已有资产的充值功能，**比没有充值功能更糟**。

**B 档 $2.2 真钱 mainnet 冒烟已跑通**（2026-07-17，findings §9）：2.2 USDC（Arbitrum）→ 2.2 pUSD 到账于
正确的 BEACON 账户，**全程零签名**，跨链 **19.4 秒**。两个衍生结论钉死了下面的设计：**bridge 不部署钱包**
（钱在、合约不在 ⇒ 部署归 Phase-2b 的下单路径），且 **`/status` 的 COMPLETED ≠ pUSD 到账**（见决策 4）。

## 决策

### 1. 账户模型返回**集合**，历史账户只告知、不支持（选项 C）

`PredictionAccount` 从「壳传进来的裸 `string`」升级为领域概念：给定 signer 地址，**纯计算**出全部 4 类候选
钱包，读链确认哪些已激活、各自多少 pUSD，产出**账户集合**（`accounts` 全集 + `active` + `otherFunded`），
并按官方 `resolveRequestedWallet` 顺序选出 active：**已部署的 legacy UUPS > BEACON**。

**难逆 + 有真权衡**，三选一：

| 方案 | 为什么被拒 / 采纳 |
|---|---|
| **A. 永远用默认 DepositWallet** | ❌ 失败模式是**静默的**——多账户用户看到 1.91、实际有 11.91，他会认为 Sigla 弄丢了他的钱。与「传错地址静默丢钱」同病。 |
| **B. 全支持 type-1/2/3 三套签名路径** | ❌ 成本暴涨，且我们连**一套**（type-3）都还没跑通（Phase-2b）——**拿没验证的叠没验证的**。 |
| **C. 检测 + 告知，只支持 active account 下单** | ✅ **检测便宜**（纯推导 + 两次批量 RPC 只读），**支持昂贵** ⇒ 先交付便宜且能防事故的那半。 |

**实证**（findings §3.2，真实钱包 `0x7FEA6971…`，四项已双向验证 `owner()`/`getOwners()`）：

| 钱包类型 | 地址 | 部署 | pUSD |
|---|---|---|---:|
| EOA 自己（type 0） | `0x7FEA6971…` | ✅ **EIP-7702 委托**（23B） | 0.00 |
| DepositWallet **BEACON**（新用户默认） | `0x4e97edbb…` | ⬜ | 0.00 |
| DepositWallet **UUPS**（legacy） | `0x73a36eec…` | ✅ | **1.91** |
| **Gnosis Safe**（type 2） | `0x175bbfd5…` | ✅ | **10.00** |

**同一个 EOA 同时持有两个已激活、各自有钱的账户。** ⇒ 返回单值 = 用户的 10 块在 UI 里凭空消失。

**后果**：① 接口比「返回一个地址」复杂，壳必须处理 `otherFunded`；② 换来「有多少用户真的有历史资金」这一
**可观测数据**，据此再决定 B 值不值得做，而不是现在拍脑袋（YAGNI）；③ active 的选取**必须与官方逐字一致**
（判据是「UUPS **已部署**」而非「UUPS 有钱」）——否则我们算出的充值目标与用户在 polymarket.com 上下单花的钱
**不是同一个账户**。

### 2. 充值不引官方 SDK，自实现推导 + CI 探针盯常量漂移

充值全部所需 = **纯推导 + 链上只读 + 一个 POST + 轮询 + 一次 `balanceOf`**。**没有一样需要 SDK。**

**关键理由（不写下来没人猜得到）**：`@polymarket/client` 的公开路径 **`createSecureClient` 会强制签名 +
自动部署钱包**（`deployDefaultDepositWallet`），与本期「连上钱包即看到账户地址、**零签名**」的目标**正面冲突**。
另：该包仍是 **beta**，且 `deriveDepositWalletAddress` 等内部推导函数**全标 `@internal`**（无 API 稳定性承诺）——
⚠️ 文档点名的 `deriveDepositWalletAddress()` 这个函数**两个包都没有**（findings §7）。
这与 `infrastructure/clob/fetchBook.ts` 已有的判断一致（读端不走官方 SDK）。SDK 选型**推迟到 Phase-2b**
（届时 POLY_1271 / ERC-7739 签名才真正需要它，见 0065 Addendum 2）。

**被拒方案**：引 SDK 只为拿推导 —— 代价是把一条**会签名、会部署**的路径引进一个零签名功能，
且 beta 期 API 变更风险同样存在（只是从「常量漂移」变成「函数签名漂移」）。

**代价 + 缓解**：推导常量（factory / beacon / implementation / proxy / safe / initCodeHash）是从 SDK 的
**sourcemap** 里挖出来的，官方改动**不会通知我们**，失败模式是 **我们算出错误地址 → 用户把钱打过去 →
静默丢钱**。且**文档已被实测证明系统性落后于实现** ⇒ **不能靠读文档发现漂移**。
⇒ **`scripts/polymarket-constant-drift.mjs` 探针**（`pnpm polymarket:drift`）：比对 npm 上当前发布版的
`environments.ts`（production）+ 链上 `factory.BEACON()` + pUSD 合约 + bridge 地址族金丝雀。
照仓库既有判据：**可 lint 化的约定免费搭车、不可 lint 的才上 bespoke 探针**——这条 lint 不了。

**探针跑在哪（裁决）**：**CI schedule 每日 + 手动 dispatch，不进 PR 闸**。
① 必须自动（失败模式是**资金损失**，不能只当 agent 护栏靠人记得跑）；② **不该拦 PR**——漂移**不是任何 PR
引入的**，是 Polymarket 那边改了东西，拿它红掉一个改 CSS 的 PR 是惩罚错误的人、还会训练大家忽略红灯；
③ 它要联网而**网络抖动 ≠ 漂移** ⇒ 脱网优雅退出 0。例外：改动探针自身或它盯的常量时 PR 上也跑。

**后果**：我们**自持**一份 Polymarket 部署常量。这是有意的债，配了探针作缓解——**删探针 = 把债变成雷**。

### 3. per-venue funding：`funds` 的 Universal Deposit Modal **不辖非-HL venue**

**不复用 `@sigla/funds`**（0065 决策 1/4 禁 context ↔ context 横向互引），也**不扩它的 Universal Deposit Modal**。
充值面是 `contexts/prediction` 自己的（`bridgeClient` + `PolygonChainReader`），UX 落 `/prediction/deposit` **页面**。

**先澄清一个易误读点**：`funds/CONTEXT.md` 的 Universal Deposit Modal 条目**原文自称**「**长期产品方向
（路线图概念，不约束当期实现）**，对应 **Polymarket** / Lighter / Ventuals 共有的三档 UX 模型」——它**点名
Polymarket，但那是把 Polymarket 当作 HL 充值 UX 的「灵感来源」**，不是当作要纳管的 venue。那句「所有充值入口
必须通过统一的 Deposit Modal」防的是「**业务页面各自弹充值 UI**」这种散乱，**它从一开始就不是在讲跨 venue 统一**。
⇒ 本决策**不是推翻该不变量**，而是明确它**本就不辖 Polymarket**（照 [ADR-0008](./0008-shared-ws-transport-per-context-decode.md)「唯一 WS 连接」被 0065 限定射程的先例）。

**实质理由**：两个 venue 的充值**在领域上无共性**——HL 是 Arbitrum 上**单笔 transfer 到 bridge 合约**
（`DepositExecutor.ts:91`「plain transfer，无需 approve」）；Polymarket 是 Polygon 上的 **REST + 13 链 + pUSD 包装
+ 4 选 1 钱包模型**。硬塞进一个 Modal 只会造出满是 `if (venue === ...)` 的**假抽象**。

**被拒方案**：把 Polymarket 塞进 Universal Deposit Modal —— 除上述外，UX 形态也不兼容：HL 是「填个数、签个名、
发出去就完」的**交易**（modal 合适），Polymarket 是 **CEX 形状**的**常驻、幂等收款地址 + 异步状态流**
（用「必须开着才有效」的 modal 承载是错配）。

> ⚠️ **括号里这句已被 [ADR-0081](./0081-prediction-deposit-dialog-not-page.md) 推翻**（**部分** supersede，
> 只推翻这一句）：「modal 必须开着才有效」的前提在实现里不成立——基线持久化 + `credited` 渲染期派生
> ⇒ 关窗不丢追踪。**本决策的主结论（不复用 funds 的 Universal Deposit Modal、per-venue funding）不受影响**：
> 弹窗是 prediction **自己的** dialog，不是 funds 那个。

**一个反讽值得记下**：funds 的 "Universal" 三档愿景**从未兑现**（v1 至今单渠道 USDC × Arbitrum；[ADR-0043](./0043-embedded-wallet-deposit-auto-bridge-no-backend.md) 明写
官方 HL 多链入账是其自有后端基建、「builder client 不可复制」）。而 **Polymarket 的 bridge 以公开 API 白送了多链**
——同一个愿景，在 HL 上不可复制，在 Polymarket 上是**一个 POST**。**「统一」这个目标恰恰在 per-venue 的设计下
才实现得更好。**

**后果**：两个 venue 各有一套充值 UI。这是**有意的重复**，不是待收敛的债——真出现第三个 venue 且**领域上确有
共性**时再抽象，不为二收敛。唯一触碰 `funds` 的是 `CONTEXT.md` 补一句射程限定（零代码）。

### 4. 地址语义**必须**进类型系统（不是纪律问题，是接口设计问题）

- `POST /deposit` 的收款参数**只接受 `PolymarketWallet` VO**，**禁收裸 `string`**；且 **EOA 档运行时直接拒绝**
  （它是唯一「合法的 VO、却是错误的收款目标」的档位，类型拦不住它）。
- bridge 返回的地址是**独立 branded 类型 `BridgeAddress`**，与 `PolymarketWallet` **类型层面不可互换**；
  brand **只在 ACL mapper 一处铸造**，下游拿不到「把任意 string 变成 BridgeAddress」的手段。
- **UI 永不并排展示两个裸 hex**：充值面只有 bridge 地址**可复制**（语义 = 「**转账到这里**」）；账户地址只在
  「你的账户」语境出现，且是**短址、不可复制**（语义 = 「**你的钱在这里**」，是**核对信息**不是**收款指令**）。

**为什么这条值得单列一个决策**（findings §7.5 的现场事故）：本 spike 结束时，agent 在给大佬的汇报里写
「B 档目标地址 = `0x4e97edbb…`，打 $2 过去」——**那是 deposit wallet（账户地址），不是 `POST /deposit` 返回的
bridge address**。写这句话的人**当天刚刚亲手实测出**「传错地址 = 静默丢钱」并把它写进了 PRD 第一条实现决策。
**仍然错了。**

**根因**：两者**在自然语言里长得一模一样**——都是 42 字符 hex。**人类（和 LLM）在散文里无法区分它们，
只有类型能。** 发现者是大佬，触发问句 = 「`0x4e97edbb…` 是什么地址？」——**一个纯粹的澄清问题拦下了一次
真实的资金错投。**

**被拒方案**：靠注释 / 命名规范 / code review 提醒 —— **已被实证失败**（失败的还是最了解这个坑的那个人，
在他刚写完那条警告的当天）。

**后果**：类型噪音（`PolymarketWallet` 不能当 `Address` 用，需 `.address`）。**这个噪音就是功能本身**。

## Consequences

- **充值 v1 全程零签名** ⇒ 落 [ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md) **读身份侧**，
  连上钱包即有，**不等 `TradingSigner` / Enable Trading**。
- **`CLAUDE.md` 的「签名活路径需 testnet QA 跑通方可上生产」对本期不适用**（**原文不适用，不是豁免**）：
  充值 v1 **无签名活路径**。⚠️ 但 Polymarket **物理上无 testnet 可用**（Amoy 有真合约——410 万 pUSD 流通、
  独立部署——但 **bridge 与官方 SDK 均不认 80002**，findings §6）⇒ **Phase-2b（下单）必然有签名活路径，届时无
  testnet 可用**，需一张 ADR 裁决替代闸（建议：mainnet 小额真钱冒烟，先例 = [ADR-0064](./0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md)「先 workers.dev
  真钱冒烟再绑域名」）。**这条推迟到 Phase-2b。**
- **prediction 新增 `application/` 层**（此前不存在，0065 Addendum C：无写不变量则不建）。它承载**解析编排**
  （要链上读 ⇒ 不纯），**仍不建 `PredictionOrderSession`** —— 那属 Phase-2b。
- **新 seam 数 = 0**：链上只读挂进既有 `PredictionRuntimeDeps`。
- **`contexts/prediction` 新增 `viem` 依赖**：domain 只当它作**纯密码学/编码原语**（keccak256 / abi encode /
  CREATE2 地址算法），零 I/O；链上读在 `infrastructure/chain/`。
- **未部署的 deposit wallet 里的 pUSD 算不算 buying power？** POLY_1271 需 ERC-1271 `isValidSignature`
  ⇒ 合约须存在 ⇒ **推定不认，须先部署**。因部署已推迟到下单路径，**不影响充值 v1**——但 UI 措辞必须诚实：
  钱**到账了**，能否**立即下单**属 Phase-2b。真值待 Phase-2b 实测。
- **遗留测试资金**：`0x7f25d6b5842b495d2955e62e088bcfb560b36d04` 上有 **2.2 pUSD**，owner = `0xf3C8F154…`，
  可回收，留作 Phase-2b 的现成测试资金。

## 订正 ADR-0065 Addendum 6

### I-3 → **Cash 卡应当复活**（已实现）

0065 记「链上 `balanceOf` 实测 whale proxy 也是 **0** ⇒ 不存在『查 balanceOf 就是 Cash』的口径」。
**该结论已被证伪：地址没查错，查错的是币种。**

| 地址 | pUSD | USDC.e | USDC |
|---|---:|---:|---:|
| whale `0x204f72f3…` | **12,689,119.11** | 0.00 | 0.00 |

拿 **USDC** 去量一个以 **pUSD** 计价的账户，当然是 0。**链上读 pUSD 免鉴权、任意地址可查**
⇒ 「`/balance-allowance` 要 L2 且不收 `user` 参数」这条限制**绕得过去**。而且余额就是**充值的到账信号本身**。

### 「`proxyWallet` 是个谎」→ 措辞订正

Data API 的 `proxyWallet` 字段**确是查询参数的纯回显**没错（该条结论保留）。但原措辞会让人误以为
**proxy 钱包不存在** —— **type-1 POLY_PROXY 是真实存在的钱包类型**：whale `0x204f72f3…` **本身就是一个**
（45 字节 EIP-1167，implementation 与 SDK 的 `proxyImplementation` **逐字节一致**，持有全网 2.19% pUSD）。

### I-2 身份 seam → **已接通**

`usePredictionIdentity` 此前返回 Privy master **EOA**，而真实用户的持仓在其 **deposit wallet** 里
⇒ **对真实用户整页恒空**。该 bug 一直没暴露，是因为**调试路径与真实路径在测两种不同种类的地址**：
`VITE_POLYMARKET_DEBUG_ADDRESS` 指向的 whale **本身是个 type-1 proxy**（持仓真在它身上 ⇒ 调试时有数据）。
现改由 `usePredictionAccount` 解析出 active 账户地址。**DEV 覆盖的语义就此钉死：传入的是「账户地址」本身，
不做任何推导**（旧的歧义正是这个 bug 的温床）。

## ⚠️ 官方文档不可信清单（实测；2026-07-17 复调复验仍然如此）

| 文档说 | 实际 |
|---|---|
| 15 条链，含 Abstract/Ethereal/Katana/Lighter | **13 条**，那四条**不在**；实际有的 **Ink(57073) / Robinhood(4663)** 文档**没列** |
| Ethereum 最小 $7 | **$5** |
| Bitcoin / Tron 最小 $9 | **$7** |
| 响应字段 `tvm` | **`tron`** |
| TS SDK 有 `deriveDepositWalletAddress()` | **两个包都没有**；内部实现全 `@internal` |
| Collateral 是 USDC（trading/overview） | **pUSD**（concepts/pusd）——**文档自相矛盾**，实测站 pusd 这边 |
| 只列 mainnet factory | Amoy **同地址有 factory** |

**模式**：Polymarket 文档在**清单 / 数值 / SDK 函数名**上**系统性落后于实现**。这是 0065 Addendum 4
（档位序实测推翻文档）之后**同一模式的第二次出现** ⇒ **凡「可枚举的事实」一律实时拉 API 或实测，
不硬编码、不信文档**（决策 2 的探针与「零硬编码链/资产/最小额」都是这条的落地）。

⚠️ **`/status` 的 COMPLETED ≠ pUSD 到账**（findings §9.5，实测两条腿的 `toTokenAddress` **都是 USDC.e
`0x2791Bca1…`、不是 pUSD `0xC011a7…`**）：`/status` **只报「桥的腿」**，终点是 Polygon 上的 USDC.e；
Collateral Onramp 把 USDC.e 包成 pUSD 那一步**不在 `/status` 里**（虽然它确实发生了）。
⇒ **`credited` 的唯一判据 = 链上 pUSD 余额变化**；`/status` **仅作过程展示**，**不得作为完成判据**
——只靠它判定**会在包装步失败时误报成功**。这与 `contexts/funds` 的 `useDepositCredit` 同形状，
但理由更硬：**那边是口径问题，这边是两个系统之间的真实缝隙。**

## 刻意不做

- **下单 / 签名 / L2 API key 派生 / POLY_1271**（Phase-2b）。
- **支持 type-1/2 账户下单**（POLY_PROXY / GNOSIS_SAFE 两套签名机制各不相同）——本期只**告知**（决策 1 选项 C）。
- **账户切换器**；**把历史账户的钱搬到 active account**（链上转账 + 可能需对方钱包签名，另一个量级）。
- **提现**（`/withdraw` + `CollateralOfframp`）——反向对称，独立一票。
- **approve / allowance 配置**——是**下单**前置不是入金的一部分（findings §5）。
- **直接 wrap 路径**（approve USDC.e → `CollateralOnramp.wrap()`）——bridge 路径已覆盖 Polygon USDC.e 充值，YAGNI。
- **`/quote` 费率预览**、**大额充值引导**（>$50k 官方建议改走 DeBridge/Across/Portal）——v1 不做。
- **Amoy / testnet 支持**——bridge 不认 80002。

## 已知的下一个坑（未验）

`0x7FEA6971…` 实测是 **EIP-7702 委托的 EOA**（有 23 字节 code）。官方 `classifyWalletType` 用
`isSameEvmAddress(wallet, signer)` 判 EOA —— 但 7702 账户**有 code**。**外部钱包登录用户走 7702 时的边界行为
未验**（findings §8）。我们的推导不受影响（EOA 档按地址相等判别，不看 code），但 Phase-2b 的签名路径需要复验。
