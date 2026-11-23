---
status: superseded
date: 2026-08-09
supersedes: []
amends:
  - 0050-e2e-two-tier-deterministic-network-mock-and-live-testnet
  - 0069-master-wallet-selection-follows-login-intent
superseded_by:
  - 0202-web-desktop-login-sigla-app-pairing-only
amended_by:
  - 0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer
  - 0196-web-desktop-login-external-wallet-and-sigla-app-pairing
codified_in: []
---

# 0092. web 登录双腿：Privy 只做邮箱，外部钱包走自建 wagmi connector

Date: 2026-08-09

## Status

accepted（由 wayfinder map [#82](https://github.com/berthlab/berth/issues/82) 的 14 张决策票收束而成；每条决策的完整论证与反例在各票内，本 ADR 只落结论 + 引证）。

> **2026-08-11 修订**：[ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md) supersede 本文 D6（自签 session token）与 D12 的三单元原子发布要求。当前决策是不建设第一方用户会话、收藏纯前端化、Builder Relayer 防滥用独立收窄。

> **2026-10-26 修订**：[ADR-0196](./0196-web-desktop-login-external-wallet-and-sigla-app-pairing.md) 部分 supersede D1——删除 Privy 邮箱腿，Web / 桌面登录 = 外部钱包 + Sigla App 扫码配对。

> 🔴 **2026-10-29 修订：Superseded by [ADR-0202](./0202-web-desktop-login-sigla-app-pairing-only.md)**——本文整体失效。邮箱腿已由 [ADR-0196](./0196-web-desktop-login-external-wallet-and-sigla-app-pairing.md) 删除，外部钱包腿（D1 wagmi connector 栈 / D2 `LoginIntent` 仲裁 / D3 custody 判别式的 `social`·`external` / D4 外部腿本地 agent key / D13 reconnect 生命周期）随 ADR-0202 与 SIGLA-1706 连同代码一并删除。Web / 桌面现行登录 = Sigla App 扫码配对（[ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md)）。以下正文仅作历史记录。

**范围 = `apps/web` 壳**（基线 2）。`apps/mobile` 不动，也不强求两壳同栈。

关系一览（详见文末[「与既有 ADR 的关系」](#与既有-adr-的关系)）：

- **部分** supersede [ADR-0069](./0069-master-wallet-selection-follows-login-intent.md) 决策 3 的 **web 半条**（壳层从 `linkedAccounts` 派生意图）——决策 1/2（意图裁决 master、意图必须是显式入参、域层不猜）**保留并强化**；mobile 半条不动。
- D6 的原 supersede 关系已由 [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md) 取代；本文不再决定 ADR-0068 的会话门或 ADR-0080 的用户数据身份轴。
- **部分** supersede [ADR-0050](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md) 层二第 2 项（wallet-mock 连接流须 `@live`）。
- 延续、不推翻：[ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)（读身份 vs 写能力）· [ADR-0055](./0055-auth-session-in-account-context-retire-hyperliquid-auth.md)（`AuthSession` 唯一真聚合）· [ADR-0045](./0045-wallet-role-purity-account-per-login-identity.md)（角色纯度）· [ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（JSX 只在壳）· [ADR-0061](./0061-mockup-restoration-contract-tokens-over-pixels.md)（视觉权威）· [ADR-0058](./0058-mobile-external-wallet-reown-appkit-agent-delegation.md)（mobile 同题异解）。

## Context

### 立项直觉被证伪，真拦路的是另一件事

立项时的说法是「web 连不了外部钱包」。**不成立**——`apps/web` 今天已经能连：`useAppPrivySetup.ts:84` 就写着 `loginMethods: ["email","wallet"]`，`:85-101` 的 `walletList` 列了 7 个钱包，差别只在 `showWalletLoginFirst: false` 把它们收进 Privy 弹窗的二级页。

真正拦路的是**连上以后签不了单**：`walletSelection.ts:52` 的 `isEmbedded = walletClientType === "privy"` 要求 agent 候选必须是 embedded 且 `walletIndex >= 1`，而 web 唯一的 `AgentProvisioner` 是 Privy 的 `createWallet({createAdditional:true})`（`HyperliquidAuthProvider.tsx:62-67`）。外部钱包当 master 时，`enableTrading` 的 agent 步**无 agent 可发**（`AuthSession.ts:362` 直接 throw）。

所以这不是「加一个连接入口」，是**把 agent 供给从 Privy 解绑**——本 ADR 的重量全在这里。

### HL 官方现状（[#83](https://github.com/berthlab/berth/issues/83) 实测）

线上 bundle 读码确认：HL 官方 web 就是「Privy 只做邮箱」的字面实现（`loginMethods:["email"]` + 自建 Connect 弹窗 + wagmi v2 原生 connectors，零 RainbowKit、零 `@privy-io/wagmi`）。其邮箱路径**根本没有 agent**——直接用 Privy embedded wallet 签一切，「Enable Trading」整步被短路。其外部钱包路径的 agent 私钥**明文落 sessionStorage**（每标签页各一把）。

我们**不照抄**这两条：邮箱腿保留 agent（见 D4），agent key 不落明文（见 D4/D5）。

### 零存量用户（[#91](https://github.com/berthlab/berth/issues/91)，2026-08-09 大佬确认）

`apps/web` 与 `apps/mobile` **双双零真实用户**。这不是「不重要」，是**该约束当前无 subject**：一切迁移垫片与存量夹具全部作废。ADR-0093 已进一步取消 DID→address 迁移与第一方用户会话；**首个真实用户产生时，任何后端身份/数据迁移约束自动重新生效。**

## Decision

### D1. 拓扑：两条腿，Privy 只剩邮箱

| 腿 | 连接层 | master | agent | 后端凭证 |
|---|---|---|---|---|
| **embedded**（邮箱） | Privy headless `useLoginWithEmail` | Privy embedded `walletIndex 0` | Privy embedded `walletIndex≥1`（现状不动） | 无 Sigla 用户会话（D6） |
| **external**（外部钱包） | **wagmi v2 原生 connectors** | 那把外部钱包 | **本地 secp256k1 key**（D4） | 无 Sigla 用户会话（D6） |

1. **Privy 配置收敛为 `loginMethods: ["email"]`，`walletList` 整条删除。** Privy 不退场——它继续管邮箱 OTP + embedded 钱包托管。
2. **connector 栈 = `injected()`（EIP-6963 自动发现）+ `coinbaseWallet()` + `walletConnect({ showQrModal: true })`**，只当 connector 层，**不用 wagmi 的任何 UI**（`walletConnect` 的 Reown modal 是唯一例外，见 D8）。依赖已在 `apps/web/package.json:134`，无新增。
3. **`@privy-io/wagmi` 必须退场**（[#84](https://github.com/berthlab/berth/issues/84) 实测）：它的 `createConfig` 会 `filter(c => c.type === "mock")` **静默丢掉所有真 connector**，且 `PrivyWagmiConnector` 用 replace 语义的 `connectors.setState` 每次清空整个 connectors 数组。embedded 腿走 `getEthereumProvider()`，路径上本来就没有 wagmi。
4. **wagmi config 的 `ssr` / `reconnectOnMount` 都不传，吃原生默认（`false` / `true`）。** 🔴 `ssr: true` 会把 reconnect 推迟到 mount effect ⇒ 帧 0 的 `status: "disconnected"` 是**假绿** ⇒ 外部钱包用户每次刷新都闪一下 `SignedOut`。配置默认值在这里是时序正确性的前提，不是风格问题。
5. **EIP-6963 发现零字节成本**（`mipd` 已在 wagmi 的静态依赖图中）。「OKX 出现两次」是因为 wagmi 按 `rdns` 去重而裸 `injected()` 没有 `rdns`——不加定向 `injected({target})` 就不会有这个现象。

### D2. 身份仲裁：持久化的「登录意图」是唯一裁决轴（[#88](https://github.com/berthlab/berth/issues/88)）

1. **`localStorage["sigla.loginIntent"]`（`"embedded" | "external"`）是唯一裁决轴。** 不从任何 SDK 的持久态反推，不做 tiebreak。`MasterWalletPreference` 更名 **`LoginIntent`**（值域一字不改，守 D3 的同词同义）。
2. **pending 意图只在内存**（供 Connect 弹窗屏 2 的文案），**登录成功那一刻才落盘**。
3. **`providerReady` 只等被选中的那条腿。** 意图在首帧同步可读 ⇒ 两条腿 settle 的先后互不影响仲裁 ⇒ 不依赖任何跨库时序保证。
4. **七态 `SessionState` 够用，不加态。**
5. **`resolveMasterPreference` 整个删除**（`apps/web/src/platform/auth/`）。基线 D1 删光 `walletList` 之后它读的 `linkedAccounts` **恒返 `embedded`**——唯一意图源被抽走，必须重建。这正是本 ADR 部分 supersede ADR-0069 决策 3 的那一处。
6. **删掉 `externalWallet ?? embeddedMaster` 兜底。** 「意图 external + 残留 Privy session」这一格会产出 ADR-0069 那个 bug 的**镜像**（读了别人的账户）。缺位时落 `Preparing`，**不落 `SignedOut`**。
7. **合流是纯函数 `buildWebAuthInputs`**：意图为 `external` 时 **Privy wallets 一条不喂、`privyUserId` 恒 `null`**——用结构封堵兜底 bug，而不是靠分支纪律。
8. **切腿双向对称、立即断另一条腿，无二次确认。** 单一活跃 master 是账户身份与签名能力不串腿的结构保证。
9. **logout = 四个动作、无条件不分支**：`session.disconnect` · `privyLogout` · wagmi `disconnect` · 清意图 key。`layout/components/Logout.tsx` 那份 Privy 直调**零 importer**，直接删（五个 CTA 全走 canonical `auth.logout`）。

### D3. 判别式归一化：`custody` 单枚举 + 具名谓词（[#86](https://github.com/berthlab/berth/issues/86)）

1. **`SessionWallet` 带 `custody: "embedded" | "external"`**（与 `LoginIntent` **同词同义**）；**`walletClientType` 字段整个删除**，换成纯展示用的 `label: string`。
2. **读法建模成谓词**，落 `contexts/account/src/domain/walletCapabilities.ts`：`signsSilently` / `needsChainSwitch` / `canExportPrivateKey`，经 `.` 门发布。
   > 本轮**推翻了自己的第一版推荐**（把三条能力开成 `SessionWallet` 的三个字段）：它们今天与 `custody` **100% 相关**，开成字段等于造出一个不存在的变化维度。判据是「**变化维度建模成字段，读法建模成谓词**」——将来真分家只改一个文件，调用点一行不动。
3. **判别式由壳适配层填，domain 只读；字符串嗅探只准活在适配器。**
4. **agent 选取整段离开 `selectWallets`**，统一到一个 **`AgentSource` port + 三个适配器**：邮箱（Privy 内嵌候选 + 链上 alive 消歧 + `createWallet`）· 外部（D4 的 `loadOrCreateAgentKeyWith`）· DEV（确定性派生，D11）。`AgentProvisioner` 与 `needsAgentCreation` 并入。`selectWallets` 只剩选 master。
5. **一次性全改，无并存期**——删字段之后 `tsc` 就是迁移清单（15 处 caller 的逐处落点表在 #86 内）。
6. **配 lint error**：禁在 `walletCapabilities.ts` 之外直接比较 `.custody`；禁与 `"privy"` 字面量做相等比较（白名单 = 四个具名适配器）。

### D4. agent key 托管：外部腿本地 key，邮箱腿保持 Privy（双轨）（[#87](https://github.com/berthlab/berth/issues/87) + [#94](https://github.com/berthlab/berth/issues/94)）

1. **外部腿**：本地生成 secp256k1 私钥 → 用**非可导出的 AES-GCM `CryptoKey`** 包裹 → 持久存 **IndexedDB**（`idb-keyval`，已在 lockfile），key `sigla.agentKey.<network>.<master>`，**全标签页共用一把**。
2. **邮箱腿保持 Privy embedded agent —— 双轨是有意为之，不是债。** 在 D3 的 `AgentSource` port 下它是**多态**。翻案条件已于 #91 触发并重审（2026-08-09），**维持双轨、理由整条换新**：唯一论据是**托管强度差一档**——我们这边的 AES 包裹对主动 XSS 零效果、私钥能被整把偷走离线复用到过期；Privy 的分片 + iframe 隔离下主动 XSS **只能借它签、拿不到私钥本身**，失去页面即失去能力。**新的否决前提**：Privy 还在 + WebCrypto 仍不支持 secp256k1（后者一变，我们也能做到不可导出、档次拉平，届时单轨才成立）。
3. 🔴 **AES 包裹挡的是被动读取面，对能执行 JS 的主动攻击者零效果——这句必须留在 ADR 里。** #87 当初选包裹的「主要理由」（错误上报 SDK 序列化 storage）已被 #94 **证伪**：本仓零错误上报 SDK（无 sentry/logrocket/bugsnag/rollbar/datadog）；当时接入的 Amplitude 也关闭了六项 `autocapture`，该集成后于 2026-08-23 移除。不翻案，但理由换成实测剩下的三条被动面：**GTM 注入的 dump 标签 · 浏览器扩展 · devtools 社工**。包裹对被动 dump 确实有效：非可导出 `CryptoKey` structured-clone 进 IndexedDB 保留 `extractable:false`，`JSON.stringify` 得 `{}`、`exportKey` 抛错。
4. **`approveAgent` 带 `valid_until` = 180 天，不分叉。** 配 **GRACE：到期前 7 天翻 `NeedsApproval`**（`deriveChainReadiness` 的 `now` 只在 `refresh()` 取 ⇒ 到期不会主动翻态）+ **拒单兜底映射**，两条都要。
5. **agent 名保持单一常量，最后授权的设备赢。** 🔴 **明确否掉「照 HL 官方建议每 session 一把 key」**——HL 同名 `ApproveAgent` **即顶替旧的**，第二个标签页一签就把第一个顶死；HL 官网能那么做只因它默认 sessionStorage 根本不共用。
6. **多标签页 nonce 碰撞**：`TradingSigner.ts:35-38` 的 `last` 是**每标签页**一份 ⇒ 两个 tab 同一毫秒各发一单会撞。定案 `classifyWalletError` **加 `nonceConflict` 档并自动重试一次**（D9）。
7. **登出默认保留 key**，另开显式「断开并清除」入口（`AuthSession.ts:463 disconnect()` 今天只清内存、不碰持久层，该入口要新写）。🔴 **HL 没有独立的 revoke action**（deregister 只能靠同名 `ApproveAgent` 顶替 = 再签一次 master）⇒ **「断开并清除」只清本地**：私钥销毁后链上那条授权指向一个无人持有的地址、攻击面为零 ⇒ **不新建撤销按钮**，改用文案指明「重新授权即作废旧密钥」。
8. **纯核 `loadOrCreateAgentKeyWith` 提到 `contexts/account` infra 两壳共用**；`idb-keyval` 只准进 `apps/web`。IndexedDB 读取失败时可在当前 adapter 内复用已缓存 record，但**新建 / 替换 key 必须 durable-or-throw，成功落盘后才准进入 `approveAgent`**；否则链上会批准一把刷新即丢的内存-only key，使本地旧 key 与链上新地址分叉（SIGLA-61）。任何失败都不许回退明文。**decrypt 用完即弃**（`SigningWallet.signTypedData` 本就 async、`getAddresses` 不碰私钥 ⇒ 契约零改动；收益只在内存取证面，对主动 XSS 零增益）。
9. **禁复用 agent 地址**（HL deregister 后 nonce 会被 prune ⇒ 可重放）⇒ **确定性派生 key 只能留在 DEV**（D11）。
10. **启动必须拿 `extraAgents` 对账本地 key**：本地地址不在权威列表中即从 external `AgentSource` 摘除并删除 IndexedDB 记录，`AuthSession` 产出 `NeedsApproval`；删除失败也不许幽灵 `Ready`，错误进 `refreshError`。`enableTrading()` 本身持有 single-flight，重复入口复用同一 operation；每次 operation 最多 provision 一把，避免同名后批地址把本轮刚批的 key 顶死（SIGLA-63）。

### D5. 智能合约钱包不能当 master，拦在连接层（[#102](https://github.com/berthlab/berth/issues/102)）

1. **HL `/exchange` 鉴权是纯 ecrecover，不认 EIP-1271。** testnet 实测：用一把全新随机 EOA 正确签 `ApproveAgent` 发出，HL 回 `Must deposit before performing actions. User: 0x9445dea8…`——**它把 recover 出来的地址原样念了回来当 `User`，而请求里从头到尾没有这个地址**；垃圾签名回 `Unable to recover signer.`；把 `signature` 传成变长 hex（合约签名的唯一形状）直接 `Failed to deserialize the JSON body into the target type` ⇒ **线格式层面就没有合约签名的位置**。文档侧三条同向：全文导出零命中 `1271`/`6492`/`contract wallet`/`ecrecover` · [Signing 页](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing)对「签名错」的心智模型只有「recovering a different signer」 · [Multi-sig 页](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/multi-sig)是**反证**（"…as opposed to relying on smart contracts"）。
2. 🔴 **拦在连接层的理由不是「签不了单」，是资金锁死。** 充值 = 往 Bridge2 转 USDC，**Safe 完全做得到**；钱按 Safe 地址记账后提现要签名 ⇒ 永远签不出 ⇒ **永久锁死**。而「连上 → 充值」中间**不经过任何签名** ⇒ 等到 Enable Trading 再拦就晚了。次坏的一格是**静默连到别人账户**（Safe 若 recover 出某个 owner EOA，HL 会完全正常地为那个 owner 记账，UI 却显示 Safe）。
3. **两层检测，零新基建**：
   - **防线 1 = 连接那一刻经钱包自己的 provider 发 `eth_getCode`**（不需要我们的 RPC，链天然正确）。🔴 **EIP-7702 必须豁免**：Pectra 之后 EOA 也能有 code（`0xef0100 ‖ address`），仍能 ecrecover ⇒ 裸判 `code !== "0x"` 会误伤。
   - **防线 2 = 签完、POST 之前本地 ecrecover 自检**，recover 不等于 master 就中止、**绝不 POST**（覆盖 Safe 返回形状未知与 ERC-6492 未部署两格）。🔴 **viem 两个同名 API 只有一个能用**：工具函数 `verifyTypedData` 是纯 ecrecover（JSDoc 原文 "Only supports Externally Owned Accounts"）；**Action 版 `publicClient.verifyTypedData` 会走 1271/6492 上链验 ⇒ Safe 签名验过、闸恒绿**。这是唯一一处「viem 官方推荐的那个反而是错的」。两条防线**今天都不存在**（全仓零 `verifyTypedData`，`AuthSession.ts:335` 直接 POST）。
4. **不存在用 agent 绕过的后门**：D4 的本地 agent 是 EOA，master 类型确实不影响它，**但 `ApproveAgent` 必须 master 签** ⇒ 合约钱包 master 下这一签永远发不出。
5. **不以 SIWE 绕过本闸。** D6 已取消第一方 SIWE；若未来重新引入登录证明，也必须先守住“合约钱包不能成为 HL master”的资金安全边界。

### D6. 第一方后端鉴权：不建设用户 session（2026-08-11 修订）

1. **不新增 SIWE/JWT/auth endpoint。** Sigla 暂不建设自己的用户身份、session token 或地址主键。
2. **收藏纯前端化**，删除 `/api/v1/user/favorites*` 与 `/api/v1/user/data`，见 #123。
3. **Prediction CLOB 下单不依赖 Sigla 会话。** gasless deploy/approve/withdraw 需要 Builder/Relayer HMAC，但 Privy token 只是当前远程签名器的自加门，不是协议要求。
4. **`/api/builder/sign` 的 Privy 门由 #124 独立替换为无用户体系的严格限域 Relayer 边界。** 在安全替代落地前禁止直接 fail-open。
5. 完整理由与被否决方案见 [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md)。

### D7. Connect 弹窗：变体 A「平铺清单」两屏（[#85](https://github.com/berthlab/berth/issues/85) + [#93](https://github.com/berthlab/berth/issues/93) + [#102](https://github.com/berthlab/berth/issues/102)）

1. **屏 1** = `Log in with Email` 一行 → `OR` → 钱包列表；全部行 48px 同规格，`sm:max-w-[380px]`。
2. **钱包列表 = 动态段（EIP-6963 已装）+ 固定尾段（Coinbase + WalletConnect）**，不维护「未装钱包」的硬编码表。🔴 固定尾段恒在 ⇒ **列表永不为空 ⇒ 没有零钱包空态**；也不加「未检测到扩展」提示（三行都可点，提示是纯噪音）。
3. **屏 2 复用四态**：OTP 输入 / 外部钱包连接中 / 普通连接错误 / **「已连上但不受支持」**（D5 的合约钱包终态——**连接成功后立即拒绝**，与「连接被拒」形状不同，不复用同一条文案）；外部钱包三态的共同形状与动作见下一条。
4. **外部钱包的屏 2 是稳定高度的连接状态屏，不是屏 1 抽空后的短弹窗。** 等待 / 普通错误 / 合约钱包不支持共用同一状态壳，桌面内容区 `min-height` 约 352px（整窗约 400px），小视口按 `dvh` 收缩；OTP 仍用自己的表单布局。左上返回 = 取消当前 attempt 并回钱包列表，右上关闭 = 取消并退出；普通错误只留 Retry（返回已承担换钱包），合约钱包终态给 `Choose another wallet`。等待态以 112px 中性不定进度环包住 40px 钱包图标，唯一主标题为 `Waiting for <钱包>`，辅助文案只给当前行动指引；不做假百分比、不设自动超时、不加 Privy footer。状态标题在切入时获得程序化焦点并走 polite live region；进度动画服从 `prefers-reduced-motion`。
5. **邮箱走一行入口 + 我们自建的 OTP 屏**（Privy **headless** `useLoginWithEmail`，不弹 Privy 弹窗）。🔴 headless 邮箱是 web [官方支持路径](https://docs.privy.io/authentication/user-authentication/login-methods/email)（文档标 React (web)，`OtpFlowState` 六态现成，单 OTP 最多试 5 次）；本 app 的三条边界分支目前**全空**（零 MFA 配置、零自定义 recovery、captcha 由 SDK 默认注入）。⚠️ **SDK JSDoc 标 `@experimental` 而文档页不标** ⇒ **锁版本，升级必过一遍**（含 D9 的 `classifyEmailOtpError` 嗅探断言）。
6. **Enable Trading 的签名引导不进本弹窗**（守 ADR-0013 读身份 vs 写能力）。
7. **视觉权威 = 我们自己的稿**（ADR-0061），只对齐 HL 的能力形态，不照抄 HL 视觉。
8. 移动端浏览器的**布局**天然退化，不为它做第二套形态。

### D8. WalletConnect：接，走 wagmi 原生 connector（[#93](https://github.com/berthlab/berth/issues/93)）

1. **`walletConnect({ showQrModal: true })` 原样用，不加 pino override。** 🔴 该 connector 自标的 `@deprecated` **唯一依据**只点名 `pino@7.11.0` 且不给 CVE 链接；顺链逐个查——pino 本身零条，11 个直接依赖只有 `fast-redact` 命中 [GHSA-ffrw-9mx8-89p8](https://github.com/advisories/GHSA-ffrw-9mx8-89p8)，标题原文就是 `Withdrawn Advisory`、severity `low`、无补丁版本，`pnpm audit` 跑本 lockfile 109 条**零命中** ⇒ 那个 override 零安全收益。（**只否 pino override，不否所有 override**。）
2. **`showQrModal: true` 用 Reown 自带 modal**——这是全案唯一一处用第三方 UI，因为自画 QR 屏是最大的一块新 UI，还得手补 branding。
3. **整条 WC 链今天已经在 `apps/web`**（audit 实测路径 `apps__web > @privy-io/react-auth > @walletconnect/ethereum-provider > @reown/appkit > …`）⇒ **接 = 零新增供应商，不接 = 也删不掉**。
4. **复用 mobile 那个 Reown project，两壳共用不按网络拆。** `projectId` 不用申请（`apps/mobile/.env.local:9` 已有真值）；web 侧走 `VITE_WALLETCONNECT_PROJECT_ID` + `env.ts:68` `winENV` **两处白名单**，非 secret。⚠️ **发布前置 = Reown 后台加 origin allowlist**。
5. 🔴 **授权已换成 WalletConnect Community License（Release Date 2025-08-20）**，`license` 字段已非 Apache：§3 免费门槛**月 MAU 500 / RPC 2.5M**（MAU = 连过钱包的独立地址数，是否超出「in our sole discretion」、门槛可单方改）· §2(a) 归属声明义务覆盖「any product or service that **uses** them」不限于再分发 · §1(c) 对 SDK 的修改归 Reown（**这是否掉「自己包一层」的额外理由**）· §8(a) 禁钉旧版规避新条款。**这份 license 今天已经绑着我们，且已在违约**（全仓 `Portions ©` 零命中）⇒ 归属声明出界 [#100](https://github.com/berthlab/berth/issues/100)，MAU 天花板监控出界 [#101](https://github.com/berthlab/berth/issues/101)。**升级 WC 版本必重读 LICENSE。**
6. **不接的缺口比想象小**（留作记录）：钱包 in-app 浏览器走 EIP-6963 照常可用、Coinbase 有自己的 deeplink ⇒ 只缺「桌面 + 只有手机钱包」与「手机裸浏览器」两格。

### D9. 错误分类与文案（[#90](https://github.com/berthlab/berth/issues/90) + [#95](https://github.com/berthlab/berth/issues/95)）

1. **单一 `classifyWalletError` 收编全部钱包/签名错误**（`classifyApprovalError` 折进去），住 `contexts/account/src/domain/`，**闭合枚举 8 档**：
   `userRejected｜chainSwitchFailed｜needsDeposit｜extraAgentAlreadyUsed｜nonceConflict｜agentInvalid｜contractWalletUnsupported｜unknown`。
   壳只读枚举，配 lint error 白名单（与 D3 `walletCapabilities.ts` 同形）。**拒签判 viem `UserRejectedRequestError` 类型，不裸判 `code === 4001`。**
   > 起因：现状**两个口径并存且互相违反**——`classifyApprovalError` 的注释写死「文案嗅探唯一所在」，壳里却裸判 `error.name === "ChainSwitchError"` 两处（D10 收敛后会涨到 5+）。
2. **`classifyEmailOtpError` 新建在壳的 Privy 适配层，两个枚举不合并。** 理由：`contexts/account` **零 `@privy-io/*` 依赖**是本案最干净的一条 seam，且 D3 已定「字符串嗅探只准活在适配器」；两个枚举分属两条腿、**值域零重叠**，合并出的大枚举没有调用点能穷尽。
3. 🔴 **OTP 档里能自己判的不嗅探**：邮箱格式（`sendCode` 前自校验，根本不产生 Privy error）与 5 次上限（自己计数）**都不进 classify** ⇒ 闭合枚举里**只有 OTP 过期 / `disableSignup` 两档靠嗅探**，配测试锚。
4. **catalog 全落 `apps/web/src/locales/lingui/`，`contexts/account` 一个串不加。** 三条理由任一独立成立：Connect 弹窗 JSX 按 ADR-0049 只能住壳 · ADR-0012 决策 2 的判据「文案跟依赖箭头走」对**壳的 UI 文案**得出的结论**就是**落壳 · [#46](https://github.com/berthlab/berth/issues/46) 先例同形。
   🔴 附带事实（不修也不等 [#53](https://github.com/berthlab/berth/issues/53)）：`lingui.config.ts:38` 与 `scripts/i18n-catalog-coverage.mjs:45` 都还在扫早已不存在的 `features/` 桶 ⇒ `contexts/` 从没被扫过 ⇒ 往 `contexts/*` 塞串**今天物理上走不通**（生产裸 hash id、dev 全绿）。本案不塞就不踩。
5. **en-US 写源串，其余 8 本留空走英文回落**（同 #46，翻译交 vendor）。已知取舍：登录是首屏入口面。
6. **底部信任行不留**（`audited` 无可引证的审计报告 = 空头支票；同 D10 的判据：别对还没登录的人讲他此刻不理解的属性）。

### D10. 连带面（[#90](https://github.com/berthlab/berth/issues/90)）

1. **充值分流两支保留**（embedded 自动桥的 8s 轮询 + 静默签在 external 上物理不成立；MAX 余额查询本就只为 external 建），判据换成 D3 的 `custody`。
2. **自托管导出行为不变，不给任何解释文案**（对私钥本就在自己手上的用户解释「你没有这个功能」= 制造焦虑 + 多一条 catalog 串），只做 `canExportPrivateKey` 谓词替换。
3. **切链三份收敛成一份。** 🔴 实测**三份互不相干的实现，只有一份是对的**：`ensureViemChain`（✅ 4902 add-then-switch + `ChainSwitchError`，只服务 Polygon 两处）· `DepositExecutor.ensureChain` · `walletSigner.ensureSigningChain`（**所有 HL 签名走这条**）——后两份都是裸 `try switchChain catch → wallet_switchEthereumChain`，**不认 4902、不包类型化错误**。⇒ 三份收敛到 `ensureViemChain`，守卫用 `needsChainSwitch`，**不加超时**（钱包弹窗没有「无响应」信号，超时会在用户慢慢读 MetaMask 时误报）。
4. **签名态换模型而不是补态**：`isExternalWallet ? "Confirm in your wallet" : "Signing…"` 是拿钱包类型代理猜「用户此刻要不要动手」，静态二分**在签名返回之后就是谎话**。⇒ `EnableTradingState` 加子相位 **`switchingChain | awaitingSignature | submitting`**，**文案按相位、不按钱包类型**；`signsSilently` 只决定前两个相位是否显示。
5. **`showWalletUIs: false` 不退场，本面零改动**，且**不加 in-app 预确认**（`EnableTradingModal` 已经就是那个人类可读确认，再叠一层撞 D7 否掉的「两层叠加」）。
6. **三个文件删掉，但性质不同**：`useEmbeddedWallet.ts` / `useExternalWallet.ts` 都读 `walletClientType` ⇒ D3 删字段后 `tsc` 变红 ⇒ 是**本次改动造成的孤儿，宪法强制删**；`wallets.ts` 的 `genConfig` `tsc` 不会红，**仍删但理由是「诱饵」**（它是全仓唯一的原生 `wagmi.createConfig` 调用点，本案正要新建一个真的，留着 = 假货摆在新配置旁边；其中硬编码的 Alchemy key 零 importer、已被 tree-shake，**不是线上泄漏**）。

### D11. DEV / e2e seam（[#96](https://github.com/berthlab/berth/issues/96)）

1. **DEV 注入 = external 腿**（本来就是，不是伪装）：`createLocalWalletSource` 返回 `walletClientType: "local"` ⇒ 旧的 `startsWith("privy")` 恒 false。本案只是**把这个恒定值从「猜」改成「声明」**。
2. **旁路唯一一处：开在 `loginIntentStore` 的 DEV 覆盖读，不写盘。** 🔴 否掉「DEV 真写意图 key」——写盘污染持久层，总闸一关就残留 `external` + 无 wagmi 连接 ⇒ 撞 D2 第 6 条「缺位落 `Preparing`」⇒ dev 打开即卡 `Preparing`，要治只能再加反向清盘分支、例外从 1 变 2。同理否掉在 `buildWebAuthInputs` 打分支（在唯一的结构保证点上打洞）与落 `AuthSession` 层（把壳的 DEV 关切压进 React-free 内核）。
3. **注入物拆成 master 源 / agent 源两个独立开关**，由**组合根的模块级 `const`** 选。🔴 **`devWalletOverride` prop 整个删除**：prop 意味着 `if (dev)` 永远不是编译期常量 ⇒ 今天 prod bundle 里**搜得到整条 DEV 分支**（`dist/client/assets/auth-*.js` 含 `privyUserId:\`dev-local\``），`HyperliquidAuthProvider.tsx:10-11` 那句「整段 tree-shake」的注释**是一句写在代码里的、错的论证**。**tree-shake 交机器闸验，不交论证。**
4. **`privyUserId: "dev-local"` 改 `null`**，与 D2 第 7 条「external 腿 `privyUserId` 恒 null」零代价对齐（mobile `buildAuthInputs.ts:43-50` 已是逐字段同形的先例）。
5. **e2e：external 腿两档并存**——既有 `DEV_AUTO_AUTH`（快开局）+ **新增 `mockWallet`**（`addInitScript` 注 EIP-1193 + EIP-6963 announce，同一把 `E2E_DEV_PK`，该 spec 下总闸关）。**embedded 腿零 e2e**（密闭网收不到 OTP 邮件，落组件测 + testnet 人工）。
   🔴 缺口是 e2e 挖出来的：#91 钉的「首帧不闪 `SignedOut` 必须是 e2e」，其 subject 是 **wagmi `reconnectOnMount` 的帧 0**，而 DEV seam 替掉的**正是 connector** ⇒ 结构上证不了自己替掉的东西 ⇒ 那条 AC 今天写不出来，必须靠 `mockWallet`。
   **顺带白捡**：基线 D1 之后外部腿不经 Privy ⇒「连接 → 真签 `approveAgent` → hlMock ack → Ready」整条旅程**首次可以完全确定性** ⇒ ADR-0050 层二第 2 项「wallet-mock 须 `@live`」的前提消失（本 ADR **部分** supersede 该项）。
   ⚠️ `mockWallet` 的 **EIP-6963 announce 时机**是唯一可能反噬本决策的风险点，须写进实现票 AC 现验。

### D12. 发布、QA 与回滚（[#91](https://github.com/berthlab/berth/issues/91)）

1. **一次切换，无灰度、无 flag。**
2. **不要求三个可部署单元因鉴权换轴而同批发布。** D6 已取消该换轴；#105/#123/#124 按各自依赖发布。
3. 🔴 **Privy dashboard 全程一字不动**——这才能让回滚是纯 `git revert`、原子。
4. **签名活路径需 testnet QA 跑通方可上生产**（既有硬规则）。交付 17 行两腿 QA 矩阵，**4 个不存在的格显式标 `—`**（与「忘了测」区分）。🔴 **2 格结构上无法在 QA 覆盖**——nonce 碰撞要同毫秒、`valid_until` 要等 180 天 ⇒ 改落各自实现票的**单测 AC**，不许因为矩阵是 `—` 就以为不用验。
5. **e2e 分诊的判据是结构性的**：确定性层 `hlMock` 拦下全部出网 ⇒ 需要真签名 / 真链上状态的格**证不了**，只能落 testnet 人工。
6. **基线 5（存量 embedded 地址不许变）当前无 subject，但不删**：**首个真实用户产生的那一刻自动重新生效**。D7 第 4 条那条硬 AC **改写不删**——风险的物理机制（Privy embedded 派生是否与登录路径绑定）与用户存量无关，改成**自造夹具**：同一邮箱先用弹窗登录记地址、再切 headless、**逐字相同**。塌了整案作废。
7. **`createOnLogin: "all-users"` 保持不动**：基线 D1 之后 Privy 只剩邮箱登录 ⇒ 与 `"users-without-wallets"` **行为完全等价**，改它是无谓 diff。

## Addendum（2026-08-21）：D13. wagmi 传输层连接的生命周期由 `loginIntent` 拥有（[SIGLA-347](https://linear.app/forsigner/issue/SIGLA-347) / [SIGLA-348](https://linear.app/forsigner/issue/SIGLA-348)）

D1 把外部钱包整条腿交给 wagmi，D2 把「以哪条腿进来」定为持久化的唯一裁决轴。两条之间原本漏了一格：**wagmi 自己的连接生命周期没归任何人管**——`reconnectOnMount` 吃 wagmi 原生默认 `true`，而那个默认是**无条件**的。只要钱包曾授权本站，邮箱腿用户、从没登录过的访客，每次加载都会被自动连上一条**登录旅程不拥有**的连接。本 Addendum 是对 D1/D2 的补格，**不 supersede 任何既有决策**。

1. **`reconnectOnMount` 由登录意图派生，不是配置默认值、也不是 prop。** 判据是一条 boolean 谓词 `isExternalTransportActive()` = 「external 已落盘 **或** 旅程进行中」：意图 `"external"` ⇒ `true`；`null` / `"embedded"` ⇒ `false`。仍不开成 `HyperliquidPrivyProvider` 的 prop——留着它就意味着某天有人从外面传死值把这条派生绕过去。
2. **D2 的「首帧同步可读」是本条成立的前提**：意图直读 localStorage ⇒ external 腿帧 0 就把 reconnect 起掉，`wagmiConfig` 顶注那条「刷新不闪 SignedOut」原样保住（`ssr` 不传这条不动，闸仍在 `wagmiConfig.test.ts`）。🔴 实测更正：帧 0 的 `status` 是 `"connecting"` 而非 `"reconnecting"`——wagmi 的 `createStorage.getItem` 是 async，persist 水合落在微任务里，帧 0 `state.current` 尚为 null。**闸的判据只能是「不是 `disconnected`」**，写成断言 `"reconnecting"` 会恒红。
3. 🔴 **传输层轴比身份轴宽一格：它必须看 pending，且是「或」不是「覆盖」。** wagmi 的 `Hydrate` 在**渲染体内**跑 `hydrate().onMount()`（`ssr: false` 时同步），`reconnectOnMount: false` 分支**每次渲染都清空 `connections`**。而 external 旅程里连接先于落盘建立（中间隔一次 `eth_getCode` 出网），只看落盘意图的话，那个窗口里任意一次父层重渲染都会抹掉刚连上的钱包。取「或」而非「pending 覆盖落盘」：已落盘 external 的用户再开一条邮箱旅程（pending `embedded`）时，覆盖语义会把还连着的外部钱包在旅程中途拆掉。**身份仲裁一律仍读 `getIntent`**——pending 不是身份，它还没成功过。D2「pending 只在内存、不进身份快照」不变，只是另开了一条传输层订阅轴。
4. 🔴 **这条派生必须走 hook（`useExternalTransportActive`），不许在渲染体里裸调 store。** React Compiler 会把渲染期的外部可变读连同它算出的 JSX 一起缓存进 memo 块——实测裸调时 `reconnectOnMount` 冻在帧 0 的 `false`，之后 `setPending("external")` 完全不翻。
5. ⚠️ **已知残留，归 [SIGLA-349](https://linear.app/forsigner/issue/SIGLA-349)**：pending 置位会通知传输层轴 ⇒ 判据在**点击那一刻**就翻 `true` ⇒ `Hydrate` 渲染体内跑一次 `reconnect(config)`。`reconnect` 只有模块级 `isReconnecting` 守卫、无 already-connected 判定，故它会把**当时全部已授权的 connector** 都连上——父票那类「登录旅程不拥有的连接」被从 mount 挪到了点击瞬间（范围小得多：用户此刻确实在主动连钱包，且 `current` 归被点的那把）。真正的收口是 SIGLA-349 的 `ensureExternalWallet`。
6. **顺带关掉一个隐私面**：邮箱腿用户的 MetaMask 不再被静默连上。
7. **闸**：`HyperliquidPrivyProvider.test.tsx` 两个意图值各一条；`HyperliquidPrivyProvider.reconnect.integration.test.tsx` 用真 wagmi 钉帧 0 行为（external ⇒ 不是 `disconnected`；无意图 ⇒ 已授权 connector 也一条都不连）与两条「旅程中途重渲染不清连接」（pending external；已落盘 external + pending embedded）。「MetaMask 已授权 + 未登录 ⇒ `wagmi.store` 的 `connections` 为空」是人工复验项（agent 装不了扩展），不阻塞交付。

## Consequences

- **`contexts/account` 首次同时承载两种 agent 托管形态**（Privy 托管 / 本地 key），经 `AgentSource` port 多态；`AuthSession` 仍是唯一真聚合，只是多一路输入 + 一个 port。
- **`walletClientType` 从发布语言消失**，`custody` / `LoginIntent` 两处**同词同义**，值域 `embedded | external` 全案统一。
- **第一方后端不新增身份轴。** Privy 仍在邮箱与 embedded 托管面，但不扩张成 Sigla 用户数据的身份来源；完整边界见 ADR-0093。
- **新增一条永久性的安全承认**：外部腿的 agent 私钥在浏览器里，AES 包裹**对主动 XSS 零效果**。唯一能真正挡它的是 CSP（出界 [#98](https://github.com/berthlab/berth/issues/98)，前提是先关掉 GTM 的 Custom HTML tag，[#97](https://github.com/berthlab/berth/issues/97)）。这两条**不在本 ADR 范围内**，但本 ADR 依赖它们才完整。
- **合约钱包用户被明确拒之门外**，且是在连接层。这是产品面的收窄，理由是资金安全而非实现成本。
- **prediction 面对合约钱包的态度没查**——连接层已全局拒绝 ⇒ 它拿不到这类连接。若将来放宽连接层策略，此项要重开。
- **测试面净增两处**：`mockWallet` e2e 替身、`classifyEmailOtpError` 的嗅探断言（后者绑在 Privy 锁版本闸上）。
- **`@privy-io/wagmi` 退场后 Provider 树的形状**属实现细节（现树 `PrivyProvider > SmartWalletsProvider > QueryClientProvider > WagmiProvider`，`HyperliquidPrivyProvider.tsx:54-67`），进实现票清单。
- **两个 WC provider 副本**（2.22.4 / 2.21.1）的去重 override 量过再定，不在本 ADR 拍板。

## 与既有 ADR 的关系

**部分 supersede**（「部分」二字必须在——历史教训：漏写会让全仓引证变红）：

| ADR | 被取代的部分 | 仍然有效的部分 |
|---|---|---|
| [0069](./0069-master-wallet-selection-follows-login-intent.md) | 决策 3 的 **web 半条**（壳层从 `linkedAccounts` 派生意图、`resolveMasterPreference`） | 决策 1（意图裁决 master）、决策 2（意图必须是显式入参、域层不猜）——本 ADR **强化**它们：意图从「派生」升为「持久化的一等状态」。mobile 半条不动 |
| [0050](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md) | **层二第 2 项**（wallet-mock 连接流须 `@live`）——外部腿整条旅程首次可确定性 | 两层架构、层一全部、层二第 1 项（testnet 写路径 smoke 仍不可约） |

**延续、不推翻**：

- [ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)：读身份连上即有、写能力后到；agent 永远是**我们本地控制的那把**。本 ADR 只是把「本地控制」从「Privy 内嵌」放宽到「Privy 内嵌 **或** 我们自持的本地 key」——ADR-0013 杀 localStorage 的核心理由是 **origin-scoped 失配**，IndexedDB 同源同样受此约束，故我们额外承担了 D4 第 7 条的「丢 key 就重新授权」代价，而不是假装那个理由不存在。
- [ADR-0055](./0055-auth-session-in-account-context-retire-hyperliquid-auth.md)：`AuthSession` 仍是唯一真聚合，七态 `SessionState` 一态不加。
- [ADR-0045](./0045-wallet-role-purity-account-per-login-identity.md)：角色纯度不动（一个地址要么 master 要么 agent）。`walletIndex` 这第二处 Privy 泄漏**刻意留着**，见「遗留」。
- [ADR-0044](./0044-embedded-wallet-self-custody-export.md) / [ADR-0043](./0043-embedded-wallet-deposit-auto-bridge-no-backend.md)：行为不变，只把判据从 `walletClientType === "privy"` 换成 D3 的谓词 / `custody`。
- [ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)：Connect 弹窗 JSX 全在 `apps/web`。
- [ADR-0058](./0058-mobile-external-wallet-reown-appkit-agent-delegation.md)：mobile 同题异解（Reown AppKit + Keychain），**不强求两壳同栈**；本 ADR 不再因后端鉴权要求 mobile 同批发布。
- [ADR-0061](./0061-mockup-restoration-contract-tokens-over-pixels.md)：Connect 弹窗视觉权威 = 我们自己的稿。
- [ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md) **决策 2 澄清（不构成 supersede）**：其原文写的是 `features/<ctx>/src/ui/locales/` 持文案，而 `ui/` 桶已被 ADR-0049 抽掉 ⇒ 对**壳的 UI 文案**，该判据得出的结论**就是**「落壳」，这是决策 2 的结论而非例外；决策 2 对**领域术语**仍原样成立。

## 已知运营约束（不在本 ADR 范围，但本案依赖）

| 约束 | 票 | 为什么出界 |
|---|---|---|
| GTM 容器锁 Custom HTML tag | [#97](https://github.com/berthlab/berth/issues/97) | GTM 是 agent key 落盘后最大的一条注入面（与 key 同源、不过 code review 与发布闸），但唯一能真正关掉它的动作在 **GTM 后台**，是运营约束不是代码 |
| `apps/web` 的 CSP（先 Report-Only 一个发布周期） | [#98](https://github.com/berthlab/berth/issues/98) | 全站关切；形状（postbuild 算内联 hash）与登录架构无关。前提是 #97 先落，否则 `script-src` 永远得留 `'unsafe-inline'` |
| 三处化石清理 | [#99](https://github.com/berthlab/berth/issues/99) | `packages/hyperliquid-auth/`（只剩 `dist/`）· `apps/web/public/jsencrypt/`（🔴 零引用但在 `public/` ⇒ 公网可直接访问）· `apps/web/src/index.html`（化石） |
| Reown Community License §2(a) 归属声明 | [#100](https://github.com/berthlab/berth/issues/100) | 🔴 **今天已经违约**，且对两壳同时成立、与登录架构形状无关 |
| Reown 免费额度（月 MAU 500 / RPC 2.5M）监控 | [#101](https://github.com/berthlab/berth/issues/101) | 数字只有 Reown 后台看得到、是否超出由对方单方裁量。含「发布前置 = origin allowlist」 |

## 遗留

- **`walletIndex` 是与 `walletClientType` 同性质的第二处 Privy 泄漏**（`walletSelection.ts:72` 用 `walletIndex === 0` 挑 master、`:90` 用它守角色纯度）。D3 只钉判别式、**刻意留着它**——要等 `AgentSource` 落地后才好动，硬动会把 D4 / D10 的面拽进来。
- **`?hloa=0x…` 只读观察态**：HL 有一条「输入任意地址即可只读观察其账户」的路径，是读身份/写能力分离的天然产物。本案不做，记为独立产品机会。
- **[#83](https://github.com/berthlab/berth/issues/83) 的 6 条 UNRESOLVED**：都需要真连一个测试钱包才能证（弹窗是否显示扩展真名 · WC relay 建连时机 · agent key 真实名与 `pending_agent` 真实 payload · Privy token 落点 · 双腿同在时的真实表现 · 「Stay Connected」下登出是否清 key）。补证方法写在 #83，需要人来决定是否值得为此接一个隔离测试钱包。

## 来源

wayfinder map [#82](https://github.com/berthlab/berth/issues/82) 及其 14 张决策票：
[#83](https://github.com/berthlab/berth/issues/83) · [#84](https://github.com/berthlab/berth/issues/84) · [#85](https://github.com/berthlab/berth/issues/85) · [#86](https://github.com/berthlab/berth/issues/86) · [#87](https://github.com/berthlab/berth/issues/87) · [#88](https://github.com/berthlab/berth/issues/88) · [#89](https://github.com/berthlab/berth/issues/89) · [#90](https://github.com/berthlab/berth/issues/90) · [#91](https://github.com/berthlab/berth/issues/91) · [#93](https://github.com/berthlab/berth/issues/93) · [#94](https://github.com/berthlab/berth/issues/94) · [#95](https://github.com/berthlab/berth/issues/95) · [#96](https://github.com/berthlab/berth/issues/96) · [#102](https://github.com/berthlab/berth/issues/102)。

实测产物（分支未 push）：`.scratch/web-login-external-wallet/FINDINGS.md`（#83）· `WAGMI-FINDINGS.md`（#84）· `EIP1271-FINDINGS.md`（#102）· 原型分支 `prototype/connect-modal-85` @ `0fd50f0a`（#85，不进 main）。

## 修订（2026-10-10）：GTM 整体移除

上线前资金安全审计确认 GTM 对产品无用（`logPageView` / `logEvent` 零调用方，只剩启动时的容器注入），而它是同源任意 JS 的最大入口——内嵌钱包签名不弹确认时，可静默签走资金。处置不再是「后台锁死 Custom HTML」（#97 / SIGLA-87），而是**代码里整条删除**：注入点、CSP `script-src` 的 `googletagmanager.com` 放行、e2e 网络守卫白名单、容器清单守卫与 runbook 一并下线。

- 上文第 3 条被动面清单中的「GTM 注入的 dump 标签」随之消失；浏览器扩展 / devtools 社工两条仍成立。
- 「CSP 前提是先关 GTM」这一依赖已解除；整份 CSP 转强制见 SIGLA-1397。

