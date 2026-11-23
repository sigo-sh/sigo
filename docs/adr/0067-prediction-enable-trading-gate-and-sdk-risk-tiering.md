---
status: accepted
date: 2026-07-17
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0082-prediction-withdraw-two-step-single-signature
codified_in: []
---

# Prediction 下单前置门：三步只有两步、SDK 按风险分层双包、license 是硬闸

## Status

accepted（2026-07-17，`/grill-with-docs` + `/domain-modeling` 定案）。

在 [`0065-prediction-polymarket-context-integration.md`](./0065-prediction-polymarket-context-integration.md)（context 怎么建）与
[`0066-prediction-deposit-account-model-and-per-venue-funding.md`](./0066-prediction-deposit-account-model-and-per-venue-funding.md)（资金怎么进）
之上展开 **Phase-2b 的写能力前置门**。**订正** 0065 Addendum 2 的两处事实错误（E-3 的 builderCode 挂法、relayer 包的排期归属）。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（**非** HL 文档）。⚠️ 该站并存 **Perps** 与**预测市场**两个产品，账户模型完全不同，引证一律指明具体页面。
本 ADR 有多处结论**来自 npm 包实读（`dist/` + sourcemap 的原始 TS）而非文档**——因为**官方文档在关键处沉默**（见「文档沉默清单」）。凡此类结论**逐条标注来源**。

独立成篇而非挂 0065 Addendum 7：0065 已有 6 个 Addendum、439 行；本篇三条决策一条是**供应链/法务**（license）、一条是**用户资金授权面**（approve）、一条是**心智模型订正**（三步只有两步），都难逆，挂成脚注会淹没。

## 背景

Polymarket 官网在首单前弹一个 **Enable Trading** 三步弹窗：**Deploy Wallet**（按钮 Deploy）/ **Enable Trading**（按钮 Sign）/ **Approve Tokens**（按钮 Sign）。
问题是：Sigla 要不要也做一次？——**要，躲不掉**。但照抄这个弹窗会抄错，因为**这三步在 Sigla 的约束下不是同一种东西**。

同时，[ADR-0065 Addendum 2](./0065-prediction-polymarket-context-integration.md) 把 `@polymarket/builder-relayer-client` 划为
「属入金/bridge 阶段，到入金阶段单独评」。而 [ADR-0066](./0066-prediction-deposit-account-model-and-per-venue-funding.md) 的实测证明
**bridge 根本不部署钱包**，入金遂全程零签名、把部署推回 Phase-2b。**⇒ relayer 从两张票的缝里掉了下去，从没有人评过它。**
本 ADR 是评它的地方——而一评就撞上了 license。

## 决策

### 1. 三步只有两步：门是**账户状态**，API key 是**会话状态**

**Deploy 与 Approve 是链上账户状态**——一次性、永久、可查、跨会话。
**API key（官网那步叫 "Enable Trading"）不是**：[ADR-0065 E-2](./0065-prediction-polymarket-context-integration.md) 已定 **L2 creds 只存内存、不落盘**（web localStorage 存 HMAC secret = XSS 泄漏面；守「app 不存登录/私钥」纪律）。
⇒ 它在**每个冷启动会话**都是「未完成」。**画进一次性 setup 清单 = 这个清单做完之后，下次打开还亮着。**

> **官网能把它画成一次性，是因为他们存了 creds。我们刻意不存 ⇒ 我们的门只有两步。** 这不是抄漏了一步，是同一个约束在两个产品里推出的不同结论。

**⇒ 门 = `Deploy` + `Approve` 两步。** API key 沉进提交路径**惰性 derive**：同 nonce 必得同一份 creds（官方：「If you've already created credentials with a particular nonce, this returns the same credentials」，[api-reference/authentication](https://docs.polymarket.com/api-reference/authentication)），⇒ **它没有可丢的状态，因而不是 checklist item**。embedded 钱包下这次签名对用户不可见；外部钱包下多一次弹窗，发生在「点击买入」这个本来就要弹签名的动作里。

**代价**（如实记）：外部钱包用户每个新会话的首单会看到 **2 次签名弹窗**（L1 auth + order）。换来的是 HMAC secret 永不落盘。这个权衡在 E-2 已经做过，本 ADR 只是承认它的 UI 后果。

### 2. 门的形态 = 状态显式、执行一键；复用 `@sigla/account` 的连签时序核

票据 CTA 在未就绪时变 **Enable Trading**，点一次经 `runApprovalSequence` 一路跑完，逐步报进度、任一步失败即停。

**为什么不藏进「买入」按钮里**（三步全部幂等自诊断，技术上可以藏）：
**approve 缺失与余额不足在 UI 上是同一个「下单失败」**，而 `/balance-allowance` 是 **CLOB 侧缓存不是链上真相**——官方明写 approve 后须调 `/balance-allowance/update`（**`signature_type=3`**），否则报 "Order says not enough balance"（[trading/deposit-wallets](https://docs.polymarket.com/trading/deposit-wallets)）。把这团东西藏进一个按钮 = 造一个我们自己都调不动的 bug。

**为什么不做官网那样的三步清单**：清单的成本在「查每步状态」，而混合形态**同样要查**（否则不知道该不该显示门）。三步清单相比一键**不省任何成本**，只多两次点击。

**复用而非新造**：`@sigla/account` 的 `runApprovalSequence`（泛型 over step / React-free / 逐步 `setStep` / 失败即停）与 `TradingGateKind`（5 态）**恰好装得下**（`WrongRole` 在 Polymarket 侧恒不产生——它是 HL 多钱包 index0-当-agent 的病，ADR-0045）。step 枚举 **prediction 私有**（`Deploy` / `Approve`）——泛型核不 import 任何 venue 的 step。
⇒ 本票**新增 `prediction → account` 依赖边**（此前 `package.json` 未依赖）。合法且早有预告：ADR-0065 决策 4「Phase-2 借身份原语 = `prediction → account`」+ E-2。**account 仍不学 Polymarket 协议**——它只 vend 中性签名原语（ADR-0013）。

> 🔴 **ADR-0065 E-2 的 `createViemWalletClient` 不存在。** 该节把它当**既有 seam** 引用（原文：「`account` 增一个中性出口 `createViemWalletClient(provider, address)`……`createViemAgentWallet` 同处」），实读全仓：**零代码，只在 ADR 散文里出现过**。account 现有的 `createViemAgentWallet`（provider → `SigningWallet`）/ `createLocalWalletSource` **都是 HL 语义**，不是中性 viem client。⇒ **本 ADR 落地时要真的写它**，别当现成的。记在这里，因为「读 ADR 时以为是既有事实、实际是待办」这个坑不会只踩一次。

### 3. ⚠️ SDK 按风险分层：双包，`builder-relayer-client` 因 **license 缺失**排除

> 📌 **本条被 [ADR-0082](./0082-prediction-withdraw-two-step-single-signature.md) 决策 3 部分 supersede**：
> beta 包的关押目录从 `contexts/prediction/src/infrastructure/setup/` 改名为 `infrastructure/secure-client/`，
> 并在同一目录内多关一种写能力（提现转账）。**被推翻的只有「那个目录叫 setup」这一处**——
> **风险分层本身一字未改**：beta 仍不碰订单热路径（那边吃 stable 的 `clob-client-v2`），
> 白名单仍只有**一条**路径，license 判定与双包结论全部不变。

这是本 ADR 最难逆的一条，也是唯一一条**被法务事实而非技术判据推翻了初版结论**的。

| 包 | 版本 / 日期 | license | 判定 |
|---|---|---|---|
| `@polymarket/clob-client-v2` | **1.1.0**（2026-07-17） | **MIT**，repo 公开 | ✅ **订单热路径** |
| `@polymarket/builder-relayer-client` | **0.0.10**（2026-05-28） | **无** | ❌ **不引** |
| `@polymarket/client` | **0.1.0-beta.17**（2026-07-17） | **MIT**（`Polymarket/ts-sdk`） | ✅ **仅 setup 冷路径**，lazy import |

**`builder-relayer-client` 的 license 事实**（2026-07-17 复核）：npm `latest` 的 `package.json` **无 `license` 字段、无 `repository` 字段**；GitHub `Polymarket/builder-relayer-client` **repo 公开存在但无 LICENSE 文件**（`GET /repos/.../license` 返 **404**）。
**公开 repo + 无 LICENSE = 默认 all rights reserved**，即**未授予使用许可**。这不是风格问题，是能不能用的问题。

**这一条的讽刺之处值得记下**：它是**官方文档唯一钦定的 TS 组合**的一半——
> "**TypeScript:** `@polymarket/builder-relayer-client` and `@polymarket/clob-client-v2`" — [trading/deposit-wallets](https://docs.polymarket.com/trading/deposit-wallets)

⇒ **文档推荐的方案我们用不了，得绕到一个文档从未提及的包上。** 若 Polymarket 后续补上 MIT，本条应复议（届时单包 relayer + clob 是更贴文档的形状）。

**为什么是双包而不是单包 `@polymarket/client`**（它自己就能全包：deploy + approvals + orders + api key）：
**刻意的风险分层。** beta 的失败模式被关在「setup 没走完」里——**永远碰不到「签错一笔单」**。
- **订单热路径**吃 stable / 文档钦定 / MIT 的 `clob-client-v2`：它对 POLY_1271 支持完整（`SignatureTypeV2.POLY_1271 = 3` 公开可达），且 **ERC-7739 外层 wrap 是包内实现的**（`buildOrderSignature` 自拼 `TypedDataSign` + `DepositWallet` domain）⇒ 我们不手搓，这正是 ADR-0065 Addendum 2 的原点。
- **setup 冷路径**吃 beta 的 `@polymarket/client`：它一次性、可 lazy import 单独切包、失败可重试且幂等。

**为什么不手搓 relayer 调用**（deploy = 无签名 POST；approve = EIP-712 Batch 签 + POST + poll，看着就一百多行）：
**DepositWallet 是 beacon 可升级合约**——官方明写实现可以「upgraded once without changing any user's deposit wallet address」（[trading/deposit-wallets](https://docs.polymarket.com/trading/deposit-wallets)）。
⇒ **Batch 的 EIP-712 结构会随实现变，而地址不变、我们收不到任何信号**。且该 struct **官方文档从未公布**（见「文档沉默清单」）⇒ 手搓 = 照着一份没有契约的私有结构写，parity 风险直接是钱。这与 ADR-0066 决策 2「充值不引 SDK、自实现推导」**不矛盾**：那边推导的是 **CREATE2 确定性地址**（数学，不会随实现变，且有 CI 探针盯常量），这边是**可升级合约的签名结构**（会变，且没有可盯的常量）。

### 4. approve 用 SDK 全集 + 自诊断，**不自建最小权限子集**

`setupTradingApprovals` = `resolveMissingTradingApprovals`（链上批量 diff）→ **只发缺的那几笔** → 单个 gasless 批 → 一个不缺时**连签名都不弹直接 return**。

**本条推翻了本次 grill 的初版结论**（初版主张「只 approve 下单路径真碰的合约，最小权限」）。翻转的理由是**前提变了**：初版的前提是「反正要自己打 17 个 `eth_call` 查状态」，那时自建子集的边际成本≈0。决策 3 引入 `@polymarket/client` 后，全集 + diff + 只补缺 **白送**，而自建子集要付：

- **维护一份官方拒绝公布的清单**（见「文档沉默清单」）——且**清单在长**（perps deposit / combos positionManager / exchangeV3 都是后加的，「去年 approve 完」≠ 今天 approve 完）；
- **失败模式是「单被拒」**——用户点了买入、签了名、被拒，而我们的清单错在哪只能靠猜；
- 换来的边际安全**买不起**：这些全是 Polymarket 自家合约，用户上官网也照样全 approve。我们的子集**不保护同时用官网的用户**。

⇒ **清单漂移探针不建**（那是自建子集才需要的债），跟进方式 = **升级 SDK**，版本 **pin 死**。
（**ADR-0066 的 `pnpm polymarket:drift` 照旧保留**——那盯的是钱包推导常量，另一回事，别一起砍。）

### 5. 三个只能靠实读源码得知的坑，钉死在这里

| 坑 | 事实 | 来源 |
|---|---|---|
| **`/deployed` 的 `type` 默认是 `SAFE` 不是「任意」** | 查 deposit wallet **必须显式 `type=WALLET`**，漏传 = 在问另一种钱包存不存在 | relayer README + SDK `isWalletDeployed` |
| **部署后不能信 `STATE_MINED` / `/deployed` 的 true** | relayer 的 registry 更新**滞后于 mined**，抢跑报 "wallet registration error" ⇒ 必须 poll 到 **`STATE_CONFIRMED`** | [trading/deposit-wallets](https://docs.polymarket.com/trading/deposit-wallets) |
| **`BuilderConfig` 在两个包里是两个不同的类型** | `clob-client-v2` 里是 `{ builderCode: string }` 接口；relayer/`builder-signing-sdk` 里是收 HMAC creds 的 class。**同名不同物** | 两包 `dist/*.d.ts` 实读 |

`/deployed` 是**免鉴权 GET**（OpenAPI `security: []`，SDK 在鉴权前就调它）⇒ **一个裸 `fetch` 即可，不为它引任何包**。

### 6. 冒烟 = mainnet 小额真钱；testnet 在此 **carve-out**

`CLAUDE.md`「签名活路径需 testnet QA 跑通方可上生产」在 Polymarket 侧**物理上无法满足**——
`builder-relayer-client` 的 `getContractConfig` **认 80002**、Amoy 上 pUSD/Exchange/Factory **都是真部署**（ADR-0066 实测：410 万 pUSD 流通、两链 bytecode 不同 ⇒ 各自真部署），
**但 CLOB 无 Amoy host**（`clob-amoy.polymarket.com` DNS 不存在，`@polymarket/client` 的 `environments.ts` 只有 `production`(137) 与 `preproduction`(**chainId 仍 137**)）⇒ **下单路径在 testnet 上无处可发单**。

⇒ **替代闸 = mainnet 小额真钱冒烟**，先例 = [ADR-0064](./0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md)「先 workers.dev 真钱冒烟再绑 sigla.pro」。
现成弹药：ADR-0066 遗留的 **2.2 pUSD @ `0x7f25d6b5842b495d2955e62e088bcfb560b36d04`**（owner `0xf3C8F154…`）。

**⇒ 门与提交必须同一票交付、不拆。** 决策 4 的 approve 集**只能靠真下一单验证**；只做门 = 交付一个**无法证明自己正确**的东西，且对用户零价值（点完 Enable Trading 还是不能买）。

## 订正 ADR-0065 Addendum 2

### E-3 → **`builderCode` 不是 `createAndPostOrder` 的参数**

E-3 原文：「builder 归因 = SDK `builderCode` 参数（`createAndPostOrder` 直接挂）」。**实读 `dist/client.d.ts` 证伪**：

```ts
createAndPostOrder<T extends OrderType.GTC | OrderType.GTD = OrderType.GTC>(
  userOrder: UserOrderV1 | UserOrderV2,
  options?: Partial<CreateOrderOptions>,  // = { tickSize; negRisk?; version? } —— 无 builder 字段
  orderType?: T, postOnly?: boolean, deferExec?: boolean
): Promise<OrderResponse>;
```

**实际：builderCode 是 client 构造级的** `ClobClientOptions.builderConfig: { builderCode: string }`，落到签名 order struct 的 **`builder`（bytes32）** 字段，缺省 `bytes32Zero`。
⇒ **一个 client 实例绑一个 builderCode**，不是 per-call 可变的。E-3 的商业结论（吃 SDK 免费兑现 builder 归因）**不变**，挂法订正。`getBuilderTrades()` / `createBuilderApiKey()` / `getBuilderApiKeys()` / `revokeBuilderApiKey()` 均在。

### relayer 的排期归属 → **不是入金的事，是本票的事；且结论是不引**

Addendum 2 的 out-of-scope 原文：「`@polymarket/builder-relayer-client`（新用户 deposit-wallet 创建 + gasless 批）属**入金/bridge 阶段**……到入金阶段单独评」。
**前提已被 ADR-0066 证伪**（bridge 不部署钱包，入金零签名）⇒ 它属**下单阶段**。本 ADR 决策 3 完成了这次「单独评」，结论是**因 license 排除**。

## ⚠️ 文档沉默清单

ADR-0066 记的是**文档写错**（可枚举事实系统性落后）。本 ADR 记的是**文档不写**——性质更麻烦，因为没有可比对的错值，只有空白：

| 空白 | 我们怎么办 |
|---|---|
| **approve 目标合约的权威清单**（`trading/orders/create` 只含糊说 "your funder address must have approved the Exchange contract"；`gasless` 页的示例 approve 的是 **CTF**，那是 split/merge 用途，**不是交易集**，照抄会错） | 决策 4：交给 SDK 的 `getRequiredTradingApprovals()` + 链上 diff |
| **DepositWallet Batch 的 EIP-712 struct**（文档只说 "a normal 65-byte EIP-712 signature"，不给 types） | 决策 3：不手搓 |
| **CLOB 是否拒绝未部署钱包的单**（无任何明文。POLY_1271 经 ERC-1271 `isValidSignature` 验签、无字节码的地址答不了 ⇒ 近乎必然，但**是推论不是文档**） | 冒烟实测；这也是「门必须先于单」的唯一硬依据 |
| **L1 签名的有效期 / 时钟偏移窗**（全文无 TTL/skew 字样。且**文档与 SDK 打架**：文档注释写 `timestamp: ts, // The CLOB API server timestamp`，SDK 实际签的是 `Math.floor(Date.now()/1000)` 本地时钟、不调 `/auth/server-time`） | 客户端时钟错 ⇒ 首单失败且无窗口可对。冒烟时留意；真出问题再定 |

## Consequences

- **用户**：首单前多一次 Enable Trading（两步、gasless、Polymarket 出 gas）。之后永久就绪。外部钱包用户每个新会话首单多一次不可见/可见的 L1 签名。
- **新依赖边** `prediction → account`（`runApprovalSequence` + `TradingGateKind` + **一个待写的**中性 viem WalletClient 出口——见决策 2 的红框）。
- **新供应链**：两个 Polymarket 包，其一是 beta（**pin 死版本**，`engines: node>=24` ⇒ 本仓库 root `engines` 现为 `>=18`，需复议是否抬高地板；本地 v26 无碍）。beta 是 **ESM-only**，`clob-client-v2` 是 dual ESM+CJS，web 壳 `type: module` ⇒ 无 interop 问题。
- **可逆性**：决策 3 若 Polymarket 给 relayer 补 MIT ⇒ 应复议回单包 relayer + clob（更贴文档）。决策 4 若我们将来真需要限制授权面 ⇒ 可改回自建子集，但届时须一并接受清单维护债。
- **testnet 债**：Polymarket 侧写路径**永久**无 testnet 可用（不是暂时的）⇒ 每次动签名路径都得真钱冒烟。这是接非-HL venue 的固有成本，记在这里免得下次有人重新发现一遍。

## 刻意不做

- **单包 `@polymarket/client` 全吃**——beta 不上订单热路径（决策 3）。
- **手搓 relayer 调用**（决策 3）· **自建 approve 子集 + 漂移探针**（决策 4）· **持久化 L2 creds**（决策 1，守 E-2）。
- **type-1 POLY_PROXY / type-2 Safe 账户的下单**——沿用 ADR-0066 选项 C：只**告知**历史资金，不实现另两套签名路径。何时做取决于「有多少用户真有历史资金」这个可观测数据。
- **EOA（type-0）直连下单**——ADR-0065 决策 6 的最坏退路，不在本期。（顺带记一个实读事实：EOA 档的 approve **不走 relayer、逐笔串行自付 gas** ⇒ 若哪天真走这条退路，「Approve Tokens」一步会是十几笔交易而不是一次签名。）
- **门做成独立可交付**（决策 6：与提交同票）。
- **抬高 root `engines` 到 `>=24`**——本票只记下这个待复议项，不顺手改（最小变更）。

---

## Addendum 1（2026-07-20）：门的形态从「一键连签」改为「弹窗逐步显式同意」

**Status**：accepted（`/grill-with-docs` 定案，同日实现）。**部分 supersede 决策 2 的形态部分；决策 1 维持不变。**

### 触发

决策 2 落地后的实际观感：票据 CTA 处于 `Enable Trading` 时，**点一下就直接开签**——钱包弹窗瞬间糊脸，用户不知道自己在签什么、为什么要签、签几次。`PredictionGateCTA` 的原注释写着「刻意不做说明窗……**真有用户困惑再加**」——本次就是那个触发条件被兑现。

### 决策 A：翻转「不做三步清单」，改为弹窗内**逐步显式同意**

决策 2 否掉清单的理由是：「清单的成本在查每步状态，而混合形态同样要查 ⇒ 清单相比一键**不省任何成本，只多两次点击**」。

**这个论证成立，但答错了题。** 它把清单当成一种**状态查询方案**来比较成本，而清单的真正价值不在查询侧，在**同意侧**：每笔签名前给用户一次「知道自己在签什么」的机会。「多两次点击」不是清单的成本，**恰恰是它的产出**——那两次点击就是两次知情同意。一键连签把两次同意压缩成一次，省下的是点击，付出的是「用户不知道刚才发生了什么」。

⇒ **CTA 点击不再执行任何签名，只开 `EnableTradingModal`**；弹窗内每步一个按钮，用户点一次签一步，签成打勾，全绿后收尾按钮 `Start trading` 关窗。

### 决策 B：prediction 侧不再借 `@sigla/account` 的连签时序核

`runApprovalSequence` 的全部价值是「自动把 N 步串起来」，而逐步显式同意要的恰恰相反——**用户就是排序器**。`usePredictionEnableTrading` 因此自持进度状态、只留单步入口 `runStep`。

**依赖边 `prediction → account` 不变**（仍用 `TradingGateKind` + `createViemWalletClient` + `ensureViemChain`），**account 的连签核也未退役**（仍服务 HL 侧的 `EnableTradingExplainer`）。变的只是 prediction 不再是它的消费者。

### 决策 C：门仍**只有两步**——设计稿画了三步，不照抄

`docs/design-system/mockups/Sigla/pc/enable-trading-modal.jsx` 画的是官网的**三步**（Deploy account / Enable trading / Approve USDC），中间那步是 L2 creds。

**决策 1 维持不变，我们只画两步。** 判据仍是那句：**画进「one-time setup」清单的东西，做完之后下次打开必须还亮着**。creds 是会话态（只存内存，ADR-0065 E-2），冷启动即失 ⇒ 画进清单等于骗人。它照旧沉在提交路径惰性 derive。

记在这里是因为**设计稿会长期存在且看起来更权威**——防止下次有人照稿把那步加回来。稿子的其余部分（rail / 打勾 / 逐步按钮 / 文案骨架）全部照还原；稿子里 "unlocks trading on **Hyperliquid**" 是从 HL 侧原型改稿时的残留，实现里改为 Polymarket。

### 决策 D：门是查询态，**跑完必须显式 refetch**

实现时发现的既有缺陷：`usePredictionTradingGate` 的门查询**没有任何东西会让它失效**。此前没炸纯属侥幸——用户切去钱包签名再切回来，React Query 的 `refetchOnWindowFocus` 顺手重查了。弹窗把这条侥幸链切断（用户签完停在弹窗里）。

⇒ `PredictionTradingGate` 增 `refetch()` 进 Published Language，壳在关窗时调。**不让壳直接 `invalidateQueries` 硬抄 query key**（那是 context 内部实现泄漏到壳层）。

### 决策 E：半途关窗 → 复用既有降级闸把门按住

逐步手动引入的新路径：**用户签完 `deploy` 就关窗**。门对授权是乐观的（没有零签名查授权的 API，见决策 4 与 `usePredictionTradingGate` 文件头），deploy 一成功、重查就返回 `Ready`，哪怕 approve 从没跑过 ⇒ 用户下一单必被 CLOB 拒。

⇒ 关窗时若「已签成 ≥1 步但还有剩」，升起 `usePredictionGate` 里**既有的** `approvalSuspect` 降级闸，门按住在 `NeedsEnableTrading`，重开弹窗即见「1 ✓ Done / 2 待签」。**不新造概念**——这正是该闸为「deployed-but-unapproved」设计的语义。刷新页面会丢这个内存标记，兜底仍是既有的「首单被拒 → 自愈降级」。

### 决策 F：缺口在开窗那一刻**快照冻结**

否则：用户切去钱包签名再切回来触发 `refetchOnWindowFocus`，门重查后 deploy 已成 ⇒ 乐观门返回 `Ready` ⇒ 缺口塌成空 ⇒ 弹窗以为「全做完了」而**跳过 approve**。这是决策 D 的镜像风险：门该重查，但**不能在弹窗开着时重算弹窗自己的清单**。

### 决策 G：**一步签成就立刻按住门**（不等关窗）

决策 E 把降级闸放在关窗时结算，**不够**——code-review 的 Spec 轴抓到：弹窗挂在 CTA 的
`NeedsEnableTrading` 分支里，而 `PredictionTicket` 在 `Ready` 时压根不渲染 CTA。⇒ 外部钱包用户签完
`deploy` 切回浏览器 → `refetchOnWindowFocus` → 乐观门翻成 `Ready` → **弹窗连同 CTA 一起被卸载**，
`closeSetup` 永不执行 ⇒ approve 被静默跳过、降级闸也没升起，用户直奔一个必被 CLOB 拒的 Buy 按钮。

决策 F 冻结 `setupSteps` 只护住了**清单内容**，护不住**弹窗的存在**。根因闸必须前移：
**任一步签成且仍有剩余步骤 → 立刻 `setApprovalSuspect(true)`**，门被按在 `NeedsEnableTrading`，
弹窗因而不会被卸载。关窗时的结算（决策 E）保留为收尾。

> 记在这里是因为这是**同一个危害的第二次现身**：决策 F 修了它在「清单」上的投影，漏了它在
> 「挂载」上的投影。乐观门 + focus 重查这对组合，凡是「开着的 UI 依赖门态存活」的地方都要再想一遍。

### Consequences

- 用户首次下单多两次点击，换来每笔签名前的知情同意 + 失败时「在哪步栽的」一目了然（错误渲染在出错那一步下方，不再挂在按钮底下）。
- CTA 回到一个干净按钮：gas 说明与错误文案从 CTA 下方移入弹窗（点击不再有副作用 ⇒「先劝服再点」的必要性消失）。
- **验证档位**：内核新时序（跨步复用 session / 重开起新 session / 失败原地重试）由 `usePredictionEnableTrading.integration.test.ts` 钉死；弹窗交互走浏览器人工验证；**真实签名链路仍只能真钱冒烟**——Polymarket 永久无 testnet（见 Consequences「testnet 债」）。

---

## Addendum 2（2026-07-20）：门改读链上真相；幽灵导出事故；授权 ≠ 缓存同步

**Status**：accepted（`/diagnosing-bugs` 定位 + 实测定案，同日实现）。
**Supersede 决策 1 的「乐观授权」订正**（该订正见原文 `usePredictionTradingGate` 引用处）与 Addendum 1 的决策 E/F。

### 事故

用户点 Enable Trading 第二步「Approve USDC」报错；关掉弹窗后 Buy 按钮却不再要求 setup。两个独立缺陷叠成死路。

### 根因 1：`AssetType` 是 beta SDK 的**幽灵导出**

```
setupTradingApprovals: ok          ← 授权其实批成功了
updateBalanceAllowance THREW  TypeError: Cannot read properties of undefined (reading 'COLLATERAL')
```

`@polymarket/client` 的 `index.d.ts` 有 `export * from '@polymarket/bindings/clob'`（`AssetType` 在其中）
⇒ **TS 认定它已导出、typecheck 全绿**；但打包后的 `index.js` 把它摇掉了（同批的 `SignatureType` /
`OrderSide` / `OrderType` / `PriceHistoryInterval` 都在，唯独它没）。

> **这是 typecheck 与 mock 测试都结构性抓不到的一类 bug。** 既有的 `polymarketSetup.integration.test.ts`
> 自己 mock 了一个 `AssetType` 出来 ⇒ 生产炸掉而测试全绿。**唯一能抓的层是「不 mock、打真包」的契约
> 测试**，故新增 `polymarketSetup.contract.test.ts`：setup 路径运行时 destructure 的每个 SDK 值都在
> 那里对真包断言一次。（stable 的 `clob-client-v2` 全部四个导入实测均为真，热路径未受影响——决策 3
> 的风险分层在这次事故里兑现了它的价值。）

### 根因 2：门乐观 + 降级标记是内存态

「授权缺口」此前无从查证 ⇒ 门乐观（deployed → Ready），壳层拿一个 `approvalSuspect` 内存标记补偿。
标记随组件卸载而丢 ⇒ **刷新或换个市场页，门就把「授权没做完」的用户放行**。

### 决策 A：**门读链上真相，删掉乐观与全部补偿机制**

原判「Polymarket 没有零签名查授权的 API」**只对 SDK 成立，对协议不成立**：授权就是 ERC-20
`allowance` 与 ERC-1155 `isApprovedForAll`，**公开链上状态、谁都能读**。

⇒ `PolymarketChainReader` 加 `hasMissingTradingApprovals`（复用既有 port/adapter，新 seam 数 = 0），
走已有的 Polygon public client。**删除**：`approvalSuspect` 状态、`demoted` 派生、`looksLikeApprovalGap`
分类器、缺口开窗快照冻结、以及 Addendum 1 的决策 E/F（它们全是乐观门的补偿，前提没了就一并消失）。

查哪几项：**只查我们这条下单路径真正需要的四项**（抵押品 allowance → standard/negRisk exchange；
CTF `isApprovedForAll` → 同两个）。**刻意不镜像 SDK 的全集**——镜像一份就要跟着它漂，正是决策 4
拒绝的那种债。四项经链上实测复核（对一个 `setupTradingApprovals()` 成功的钱包恒为已授权）。

**读失败保守当作「不缺」**（`domain/approvalGap.ts` 纯判据 + 单测）：RPC 抖一下就把已设置好的用户
打回去重跑 setup 是更坏的谎；真缺授权的兜底是 CLOB 拒单。宁可漏报不误报，方向是刻意的。

### 决策 B：授权与 CLOB 缓存同步**分离**

`updateBalanceAllowance` 是**下单前置条件**，不是授权的一部分。把它塞在 approve 步骤里，导致一次
**缓存**失败伪装成**授权**失败——本次事故的直接形状。

⇒ 移出 setup，落到订单路径建 authed clob client 时（stable SDK，每会话一次、幂等、天然在首单之前），
且**失败不阻断**：授权与 creds 都已就绪，该让 CLOB 的真实回执说话。

### 决策 C：弹窗挂载与门态解耦

弹窗原挂在 `PredictionGateCTA` 的 `NeedsEnableTrading` 分支内，而 `PredictionTicket` 在 `Ready` 时
根本不渲染 CTA ⇒ 门一变 Ready 就把**正在使用的弹窗**连同 CTA 卸载。改由 `PredictionTicket` 在 CTA
分支**之外**渲染：弹窗的生死由它自己的 `isSetupOpen` 决定，不由门态决定。

### Consequences

- 门不再需要任何内存/持久化状态去记忆 setup 进度——**刷新、换页、换标签都自愈**，因为每次都重读链。
- 净删除多于新增：一个内存状态机（标记 + 降级派生 + 错误文案分类器 + 快照冻结）换成一次 multicall。
- 新增每次门解析一次 multicall3 `aggregate3`（四项一个来回，与既有 `readPusdBalances` 同批）。
- 残余风险：若 Polymarket 新增了我们没查的 spender，门可能误判 Ready ⇒ 兜底仍是 CLOB 拒单文案。
- **实测验证**：链读已接线（浏览器抓到 `aggregate3` 调用）、能判别（未授权地址判缺口）、已授权钱包判 Ready。

---

## Addendum 3（2026-08-30）：Prediction Order Ticket 成为唯一公开下单 interface

**Status**：accepted。

### Context

下单路径虽然已有 `PredictionOrderSession` 守业务不变量，但 `@sigla/prediction` 仍分别发布草稿、tick、
readiness、setup runner、submitter、拒单分类器与 CLOB 结果。Web 壳必须理解并排序整条业务流程，导致
application 聚合之外又出现一套壳侧聚合；任何第二壳都只能复制这套编排。

### Decision

1. `usePredictionOrderTicket` 是 Prediction BUY 下单的唯一公开 interface。它内部持有 active account、
   buying power、tick、Draft、readiness、setup session、`PredictionOrderSession`、提交前重验、拒单归一与
   single-flight；根门不再发布这些低层拼装件。
2. 壳只注入 owner read identity、Polygon wallet adapter、builder code 与当前 token/market price；connect、
   i18n、toast 和 JSX 仍归壳。下单动作不接收 Order Intent，setup 动作不接收 step，caller 因而不能绕过
   module 判定或越序。
3. 真正签名前并发重读 readiness、余额与 limit tick。readiness 或 tick 重验失败时 fail closed，不拿陈旧
   缓存继续签名；同一时刻重复提交复用同一个 Promise，只触发一次 CLOB 写。
4. `PredictionOrderIntent` 从 `headless` 移入 `application`：application 聚合不得反向依赖 React 所在层。
5. 不引入全局 Provider。当前只有详情票据一个真实调用者，Provider 会制造假共享生命周期；出现第二个
   非父子消费者时再依据真实共享需求升级。提现、撤单与全撤各有不同前置条件，不塞进万能 writer。

### Consequences

- Web 删除账户与门的壳侧编排，只渲染 ticket 的语义态；未来 mobile 接入复用同一业务流程。
- 根 Published Language 显著收窄；ESLint 红绿 fixture 与 order-ticket 导出棘轮阻止低层写面回流。
- 接口级集成测试从最终 ticket 驱动 setup / submit，并钉死提交瞬间 readiness 重验与 single-flight。
- Polymarket 无活 CLOB testnet 的限制不变；真实写链路仍需经授权的 mainnet 小额真钱冒烟。
