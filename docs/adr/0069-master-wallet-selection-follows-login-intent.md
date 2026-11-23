---
status: accepted
date: 2026-07-18
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors
codified_in: []
---

# Master 钱包选取按「登录意图」，非「外部钱包优先」

## Status

accepted（2026-07-18，由 prediction「邮箱登录却读到别人账户」的现场诊断触发）。

> **部分 superseded by [ADR-0092](./0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors.md)**（2026-08-09）：**只取代决策 3 的 web 半条**——`apps/web` 的意图不再从 `user.linkedAccounts` 派生（`resolveMasterPreference` 整个删除，因为 Privy 收敛为 `loginMethods:["email"]` 后它恒返 `embedded`），改为持久化的 `localStorage["sigla.loginIntent"]`；`MasterWalletPreference` 更名 `LoginIntent`（值域不变）。**决策 1、2 与 mobile 半条不变**，且被强化：意图从「派生值」升为一等持久状态。ADR-0092 另删掉本 ADR 决策 1 代码块里的 `externalWallet ?? embeddedMaster` 兜底（它是本 ADR 那个 bug 的镜像）。

修正 [`0055-auth-session-in-account-context-retire-hyperliquid-auth.md`](./0055-auth-session-in-account-context-retire-hyperliquid-auth.md)
里 `selectWallets` 的一处**隐含前提**（「外部钱包永远优先当 master」），与 [ADR-0045 角色纯度](./0045-wallet-role-purity-account-per-login-identity.md)、
[ADR-0013 读身份 vs 写能力](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md) 同层。不改 agent 选取与角色纯度，只改 master 一处。

## 背景

现场 bug：用户用 **Privy 邮箱登录**，`/prediction/mine` 却显示**另一个钱包的持仓**（$243 的 FIFA World Cup 仓位 + 「other Polymarket accounts」里 10 pUSD）。

诊断（派生是纯函数，实算对上）：页面读的 master EOA 是 `0x7FEA…d824`，它是浏览器里**注入并连着的 MetaMask**，
不是邮箱 embedded 钱包 `0x1455…a2D2`。Polymarket 账户地址从 owner EOA 确定性派生 ⇒ 拿错 owner ⇒ 读到 MetaMask 那个账户
的 deposit wallet（`0x73A3…BFFc`）持仓。`privy:connections` 实证：`active-wallet-connection = metamask:0x7FEA…d824`，
而 `recent-login-method = email`——**登录方式是邮箱，活跃钱包却是 MetaMask**。

根因在 `contexts/account/src/domain/walletSelection.ts` 的 master 选取：

```ts
const externalWallet = input.wallets.find((w) => !isEmbedded(w)) ?? null;
const masterWallet = externalWallet ?? embedded[index0] ?? ...;  // 只要连着一把外部钱包，它必赢
```

它回答的是「**当前连着哪些钱包**」，但 master 该回答的是「**用户以什么身份登录进来的**」。这两者在**纯邮箱用户**身上恰好一致
（没外部钱包 → embedded 赢），所以一直没暴露。可 `input.wallets` 来自钱包栈（web `useWallets()`），会混入用户
「装了插件、曾连过站点」但**与本次登录无关**的注入钱包——不只是测试环境，**真实生产用户**装了 MetaMask 并连过一次即中招。

这不是历史包袱，是**判据选错了信号**：拿「浏览器连接态」冒充「登录意图」。

## 决策

### 1. master 选取由**登录意图**裁决，意图是**显式入参**

`WalletSelectionInput` 新增 `masterPreference: "embedded" | "external"`：

- **`embedded`**（邮箱 / social / passkey 登录）：master 恒定 = 内嵌钱包（walletIndex 0），**注入的外部钱包彻底不参与**，
  哪怕此刻正连着。
- **`external`**（外部钱包登录 / Connect Wallet / SIWE）：master = 那把外部钱包；外部钱包缺位（断连/未到）才兜底内嵌。

```ts
const embeddedMaster = embeddedWallets.find((w) => w.walletIndex === 0) ?? embeddedWallets[0] ?? null;
const externalWallet = input.wallets.find((w) => !isEmbedded(w)) ?? null;
const masterWallet =
  input.masterPreference === "external" ? (externalWallet ?? embeddedMaster) : embeddedMaster;
```

> 这正是 Polymarket / HL 官方的心智：想用 MetaMask 当账户，你会去点「Connect Wallet」；点「邮箱登录」就是明确表达
> 「我要 app 托管的内嵌钱包」。按意图选 ⇒ 语义唯一、无歧义。

### 2. 为什么必须是**显式入参**、域层不自己猜

`input.wallets`（钱包栈）永远分不清「身份钱包」与「浏览器碰巧连着的钱包」。只有**登录身份**知道意图。
⇒ 域层（React-free 纯策略）不从钱包列表长相推断，由**壳层从登录身份派生后喂进来**。Privy 语义的脏活留在壳，域层保持纯。

### 3. 壳层意图派生

- **web**（`apps/web/src/platform/auth/resolveMasterPreference.ts`）：从 **`user.linkedAccounts`**（身份，reload 稳定）派生，
  **不从 `useWallets()`**（污染源）。规则：**只有身份「纯外部钱包」（链接了外部钱包 且 无任何邮箱/social 等非钱包身份）才算
  `external`**。邮箱用户即便事后 link 了外部钱包，意图仍是 `embedded`。
  - ⚠️ `createOnLogin: "all-users"` 使**所有**用户都有一把内嵌钱包 linked ⇒ 不能靠「有没有内嵌钱包」区分，只能看
    「有没有非钱包身份」+「有没有外部钱包身份」。
  - 身份未就绪（`user` 尚未填充）→ 保守默认 `embedded`：绝不让注入钱包在瞬态窗口抢 master（`authenticated` 已 gate 住选取）。
- **mobile**（`buildAuthInputs.ts`）：AuthSession **只为外部 Reown master 激活**（embedded 走 [ADR-0046](./0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md) 直签路径，
  不经 AuthSession）⇒ 意图恒 `external`，embedded 路径零改动。

## 后果

- **HL 与 Prediction 同时受益**——今天一个装了 MetaMask 的邮箱 HL 用户同样会被错选成 MetaMask master；这是把**共性缺陷**在正确的层
  （`contexts/account`）修掉，非 prediction 专属 hack。
- **外部钱包登录行为不变**：`external` 意图下仍外部优先。
- **属签名活路径**（master 变 ⇒ approveAgent / 下单 / 充值 / 网络切换都跟着变）⇒ web + mobile 各自 **testnet QA** 跑通方可上生产
  （守 CLAUDE.md 现状约束）。
- **验证**：读路径已现场实测——邮箱会话下 master 正确切到内嵌钱包，`/prediction/mine` 账户从 `0x73A3…BFFc`（MetaMask 派生）
  切到 `0x19A1…eb49`（邮箱钱包派生），FIFA 持仓消失、显示空账户。
- **回归门**：`walletSelection.test.ts`「邮箱登录 + 浏览器里连着 MetaMask → master 仍 = 内嵌」+ `resolveMasterPreference.test.ts`。

## 关联

- 修正 [ADR-0055](./0055-auth-session-in-account-context-retire-hyperliquid-auth.md)（AuthSession 归位）里 `selectWallets` 的「外部优先」隐含前提。
- 守 [ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)：master 是读身份，连上即有、不等 Enable Trading。
- 不动 [ADR-0045](./0045-wallet-role-purity-account-per-login-identity.md) 角色纯度（index0 内嵌钱包永不当 agent）。
- [ADR-0058](./0058-mobile-external-wallet-reown-appkit-agent-delegation.md)：mobile 外部路径的 AuthSession 激活边界（本 ADR 据此判定 mobile 意图恒 external）。
- 触发场景见 [ADR-0066](./0066-prediction-deposit-account-model-and-per-venue-funding.md)：Polymarket 账户从 owner EOA 确定性派生 ⇒ 选错 owner = 读错账户。
