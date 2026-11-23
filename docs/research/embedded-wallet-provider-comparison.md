# 调研：mobile 社交登录腿的托管服务选型（Privy / Turnkey / Dynamic / Web3Auth / Para）

- 票：SIGLA-1459（父 map SIGLA-1456「mobile 内置钱包技术路线」）
- 日期：2026-10-16
- 范围：`apps/mobile`（Expo SDK 57 / RN 0.86）的**社交登录腿**托管服务；与本地助记词腿并存。web 只标注「要不要跟」。
- 方法：一手源 = 各家官方文档 / SDK README / npm registry / 公开源码；npm 版本与发布节奏由脚本直接查 registry（2026-10-16）。文档没写明的以「未核实」标出，不猜。

## TL;DR

**推荐：mobile 社交登录腿继续用 Privy（TEE 模式），Turnkey 作唯一值得保留的备选。** 理由不是历史包袱，而是五家里只有 Privy 同时满足：RN/Expo 一等公民且周更 · 文档明示 RN 上 `eth_signTypedData_v4` **无内建 UI、完全静默** · 本仓 testnet 已实测 HL L1 action（chainId 1337）签名 recover 正确 · 原生 Apple/Google 登录 · 免费档到 499 MAU 含 5 万签名/月。

- **Turnkey**：安全模型最干净（纯 Nitro enclave + 策略引擎、开源 SDK、HPKE 原生导出、官方 HL 签名文章与 `approveAgent` 策略示例），但**按签名计费**（PAYG $0.10/签）——只有在「托管 master 只签 approveAgent，下单交本地 agent」的模型下才划算；RN 侧 chainId 1337 未实测。
- **Dynamic**：SDK 正在换代（`@dynamic-labs/*` 已标 deprecated → `@dynamic-labs-sdk/*` 1.41，RN 文档未就位）、认证强依赖挂一个 WebView、无生产免费档、2025-10 被 Fireblocks 收购。本轮不选。
- **Web3Auth**：2025-06 被 Consensys 收购，文档已 301 到 MetaMask Embedded Wallets；PnP/SFA 模型**把完整私钥交到 app JS 内存**（与「托管」初衷相悖），RN 的 SFA 包停更于 2024-01、MPC Core Kit RN 停更于 2025-02。否决。
- **Para**：2-of-2 MPC + passkey 绑定、周更，但核心 SDK 闭源、文档未写明签名是否每次弹生物识别、零 HL 足迹、原生依赖最重（nitro-modules / quick-crypto / passkey）。本轮不选。
- **web 要不要跟**：留 Privy 就不用动。若 mobile 换家，**web 必须跟**——同一社交身份在两家服务里会派生出不同地址，即两个不同的 HL 账户（ADR-0045「账户按登录身份分」会被打成「按设备分」）。

## 对比表

| 维度 | Privy | Turnkey | Dynamic | Web3Auth（MetaMask Embedded Wallets） | Para（原 Capsule） |
|---|---|---|---|---|---|
| RN 包 / 最新版（npm，2026-10-16） | `@privy-io/expo` **0.76.4**（10-15），6 个月 57 发；`@privy-io/expo-native-extensions` 0.0.12 | `@turnkey/react-native-wallet-kit` **2.3.9**（10-08，基于 `@turnkey/core` 2.12.2）；旧 `@turnkey/sdk-react-native` 1.5.33 已被取代 | `@dynamic-labs/react-native-extension` 4.95.1 **标 deprecated**；新 `@dynamic-labs-sdk/client` 1.41.0（10-15），RN 文档未找到 | `@web3auth/react-native-sdk` **10.0.0**（07-31），6 个月仅 2 发；SFA RN 2.1.0（**2024-01**）；MPC Core Kit RN 1.0.0（**2025-02**） | `@getpara/react-native-wallet` **3.23.0**（10-16），6 个月 37 发 |
| Expo 支持 | 文档要求 Expo SDK 54+ / RN 0.81+；需 dev client，不支持 Expo Go；本仓 Expo 57 已在跑 | Expo 或 bare 皆可，需 `expo prebuild`；polyfill ×4 | 需 prebuild；Expo 50–54；**必须挂 `<WebView/>` 否则认证静默失败** | 需 prebuild（Expo 48+）；OAuth 走 in-app browser + deep link 回调 | 需 dev build；原生依赖重（nitro-modules / quick-crypto / passkey / modpow） |
| SDK 开源 | 核心闭源（无公开 repo，只有 examples） | **开源**（github.com/tkhq/sdk） | 部分开源 | 开源 | 核心闭源（npm-only） |
| EIP-712 签名 API | provider `eth_signTypedData_v4`；**文档明示 RN 无内建签名 UI、完全由 app 控制** | viem account `signTypedData`；可传未哈希 EIP-712 payload 让 enclave 哈希 → 策略可按字段约束 | viem WalletClient `signTypedData`；文档称「用钱包当前活跃链」 | PnP：标准 EIP-1193，本地私钥签 | viem `signTypedData` |
| HL chainId 1337 / 421614 实测 | ✅ **本仓 testnet 实测**（spike：切换后 `eth_signTypedData_v4` recover = 当前钱包；ADR-0046 市价单链路走这条） | 未实测；官方有 HL 签名文章 + `approveAgent` 策略示例 | 未实测；官方 recipe 只讲 HyperEVM(999) + 服务端 agent | 未实测（持裸钥，理论必过） | 未实测；零 HL 文档 |
| 每签是否打断用户 | 静默（无 UI） | 会话内静默（READ_WRITE session，P-256 session key 在 Keychain） | 「交易确认屏默认开、可关」，typed data 未写明 | 静默 | 文档称「每个敏感操作需 Face ID / 指纹 / PIN」，是否覆盖每次签名**未写明** |
| 私钥导出 | 仅 web 上下文：mobile 开 WebView 到自家托管页跑 React SDK 导出；无原生 / headless API | HPKE 加密 bundle 到客户端临时密钥，Turnkey 与 app 服务端都解不开；策略可 DENY `EXPORT_PRIVATE_KEY` | 专用包 `@dynamic-labs-sdk/react-native-embedded-wallet-export`；控制台可关 | PnP/SFA：`eth_private_key` 直接拿；MPC Core Kit `_UNSAFE_exportTssKey()`，**无 SDK 级禁用开关** | 托管门户 + 重认证；能否禁用未写明 |
| 密钥模型 | **默认 TEE**（AWS Nitro）2-of-2 Shamir：enclave share + auth share；key 仅在 enclave 内存瞬时重组；「on-device」是高级可选配置。本仓 Privy app 已确认 TEE 模式 | 纯 Nitro enclave + QuorumOS，**无 MPC**；key 不出 enclave；设备只持 P-256 会话密钥 | v1 = Turnkey enclave（存量迁移中）；现 = 2-of-2 TSS-MPC（设备 share + TEE 内 server share） | PnP/SFA = tKey SSS 2/3，**在 app 内存重组完整私钥**；Core Kit = TSS-DKLS 不重组 | 2-of-2 MPC（DKLS19）：设备 share 由 passkey/Secure Enclave 守 + Para 云 HSM share |
| 被动攻击面（读设备存储） | 拿不到 key（设备只有 token） | 拿到会话 P-256 key（Keychain）→ 会话期内可发签名请求；会话元数据在 AsyncStorage | 只拿到 user share，单独无用 | PnP：拿到设备 share（1/3），不够 | 拿到 user share，需 passkey 解锁 |
| 主动攻击面（app 内代码执行） | 会话活着就能借它签（key 本身拿不到）；文档对此场景无完整威胁模型 | 同上，但**受策略引擎 + 会话期限约束** | 同上（文档未讨论会话劫持） | **PnP 直接偷走完整私钥** | 文档称仍需生物识别（存疑，见上） |
| 多 embedded wallet / 用户 | HD：`createWallet({ walletIndex })` / `createAdditional` | 1 sub-org/用户；HD wallet 下 account **无上限** | `createWalletAccount` 多钱包 | 无原生能力，自己 BIP44 派生 | 多钱包 + 服务端预生成 |
| 定价 | 免费 ≤499 MAU 含 5 万签名/月；$299（≤2,499）/ $499（≤9,999）；超出 $0.05/MAU + $0.01/签 | **按签名**：PAYG 25 免费后 $0.10/签；Pro $99/月 + $0.05/签；企业「低至 $0.0015/签」 | 无生产免费档；Growth $249/月 ≤5,000 MAU + $0.05/MAU | 免费 ≤1,000 MAW；$69（3k）/ $399（10k） | 免费 ≤1,200 MAU；$200（2.5k）/ $500（10k）/ $1,000（25k）+ 超量 $0.04–0.06/MAU |
| RN 会话模型 | access JWT 短期 + refresh 30 天单次轮换；**`PrivyProvider` 必须包裹**；多用户同机 = `sessions.mode:"multi-user"` **标 @experimental、官方文档未收录** | `@turnkey/core` 可无 React 用；mobile storage 原生多会话（`listSessionKeys` / `setActiveSessionKey`）；session 可配 autoRefresh | JWT ≤30 天；新 SDK headless，但现文档 RN 仍要 WebView | `Web3AuthProvider` 必须包裹；session 默认 1 天最长 7 天 | session 按 API key 配 ≤30 天；`keepSessionAlive()`；storage 可插拔 |
| 社交登录（mobile） | Email / SMS OTP、passkey、Google、**Apple 原生**（`expo-apple-authentication`）、X、Discord、GitHub、Telegram、Farcaster… | Google、Apple（iOS 原生）、Facebook、Discord、X、Email/SMS OTP、原生 passkey；OAuth client 自带 | Email OTP、OAuth、passkey；走内嵌 WebView | Google、Apple、X、Email（走 in-app browser）；**passkey 仅 web** | Google、Apple、Discord、X、Facebook（in-app browser）；Telegram/Farcaster 仅 WebView；passkey |
| 合规 / 公司 | SOC 2 Type II（trust.privy.io）；Cure53 / Zellic / Doyensec 渗透；**2025-06-11 Stripe 宣布收购**，称保持独立产品 | SOC 2 Type II；2026-05 $12.5M 战略轮（Circle / Sequoia） | SOC 2 Type II；**2025-10-23 Fireblocks $90M 收购** | **2025-06-02 Consensys 收购**，文档迁 docs.metamask.io；SOC 2 未查到 | 文档自称 SOC 2 Type II；无公开 trust center |

## 关键判据展开

### 1. 签名路径是硬门——HL 怎么签

HL 两套签名：L1 action 用 EIP-712 domain `{ name: "Exchange", chainId: 1337, verifyingContract: 0x0 }` 签 phantom agent；user-signed action 用 domain `{ name: "HyperliquidSignTransaction", chainId: <signatureChainId> }`，SDK 默认 `0x66eee`（421614），注释明示「signatureChainId 是钱包签名用的链，可以是任意链」（[python-sdk `signing.py`](https://github.com/hyperliquid-dex/hyperliquid-python-sdk/blob/master/hyperliquid/utils/signing.py)；文档 [Signing](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing) 要求以 Python SDK 为准）。所以托管服务必须：(a) 允许 `domain.chainId` 与 `supportedChains` 无关的任意值；(b) 签名不弹 UI（每单一弹做不了交易）。

- Privy：`eth_signTypedData_v4` 是 EIP-1193 直通，RN 文档原文「The Expo SDK does not support built-in UIs for signing typed data」（[docs](https://docs.privy.io/wallets/using-wallets/ethereum/sign-typed-data)）；本仓 [`docs/spikes/mobile-privy-multi-user/FINDINGS.md`](../spikes/mobile-privy-multi-user/FINDINGS.md) 实测 `eth_signTypedData_v4` recover 地址正确、ADR-0046 市价单走此链路——**五家中唯一有一手证据**。
- Turnkey：`signRawPayload` 支持 `PAYLOAD_ENCODING_EIP712` 把未哈希 typed data 交 enclave，策略可按 domain / 字段约束（[Ethereum](https://docs.turnkey.com/networks/ethereum)、[sign-raw-payload](https://docs.turnkey.com/api-reference/activities/sign-raw-payload)）；官方博文 [Turnkey x Hyperliquid](https://www.turnkey.com/blog/hyperliquid-secure-eip-712-signing)（2025-10-31）给出「allow HL `approveAgent` payloads、deny 其他」示例。chainId 1337 在 RN 未实测——选它必做 spike。
- Dynamic：文档说「signTypedData 用钱包当前活跃链，先 `switchActiveNetwork`」（[sign-typed-data](https://www.dynamic.xyz/docs/javascript/reference/evm/sign-typed-data)），1337 不在任何网络列表里，能否绕过未核实；官方 HL recipe 只覆盖 HyperEVM 999 与服务端 agent（[recipe](https://www.dynamic.xyz/docs/recipes/integrations/hyperliquid)、[agent wallets](https://www.dynamic.xyz/docs/recipes/integrations/hyperliquid-agent-wallets)）。
- Para：`signTypedData` 示例只有 chainId 1 / 17000（[docs](https://docs.getpara.com/v2/walkthroughs/eip712-typed-data-signing)）；「每个敏感操作需生物识别」（[key-management](https://docs.getpara.com/v2/concepts/key-management)）若覆盖签名则交易不可用——必须先 spike 否则不能进候选。

### 2. 密钥模型与攻击面

五家可分三类：

1. **服务端 enclave 持钥，设备只持凭证**：Privy（TEE 2-of-2 Shamir，[architecture](https://docs.privy.io/security/wallet-infrastructure/architecture)）、Turnkey（Nitro + QuorumOS，无 MPC，[our-approach](https://docs.turnkey.com/security/our-approach)）。设备被读 → 拿不到 key；app 被主动攻击 → **会话期内可借签**，key 本身不泄露。Turnkey 多一层 enclave 内策略引擎（可限 EIP-712 类型），Privy 策略引擎同样在 TEE 内执行但偏向转账 / 合约白名单（[policy-and-controls](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls)）。
2. **2-of-2 MPC，设备持一片**：Dynamic（[mpc/architecture](https://www.dynamic.xyz/docs/embedded-wallets/mpc/architecture)）、Para。设备被读 → 一片无用；主动攻击 → 可借签（Para 声称需生物识别但未对签名场景明说）。注意 MPC「key 永不重组」不改变「app 被攻破时能签」这一事实——对我们的威胁模型，1 与 2 实际等价，差别在供应商侧单点被攻破时 2 类更稳。
3. **客户端重组完整私钥**：Web3Auth PnP/SFA（[sss-architecture](https://web3auth.io/docs/infrastructure/sss-architecture)）。主动攻击 = 整把偷走离线复用——与本仓 CONTEXT.md「维持双轨的唯一论据 = 托管强度差一档」直接冲突，等于把社交登录腿降成本地腿的安全档。否决。

Privy 一个要点：公开架构页只讲 TEE，但 `@privy-io/js-sdk-core` 代码里有 `embedded_wallet_config.mode === 'user-controlled-server-wallets-only' ? 'tee' : 'on-device'` 分支，on-device 三分片模型（device / auth / recovery share，iframe 内重组）在 [advanced/user-device](https://docs.privy.io/security/wallet-infrastructure/advanced/user-device) 单列为「高级配置，默认 TEE」。本仓 Privy app 已确认是 `user-controlled-server-wallets-only`（spike），**ADR 里要把这条 dashboard 配置写成不变量**，否则换 app / 环境可能静默退回 on-device。

### 3. 定价要和签名模型（SIGLA-1463）一起看

HL perps 交易 = 高频签名。两种签名模型下成本完全不同：

- **托管 master 直签每单**（ADR-0046 现状）：Privy 免费档 5 万签名/月、超出 $0.01/签（[pricing](https://www.privy.io/pricing)）；Turnkey PAYG $0.10/签、Pro $0.05/签（[pricing](https://www.turnkey.com/pricing)）——一个活跃交易员一天几百单，Turnkey 在非企业价下不可行。MAU 计费的 Dynamic / Para / Web3Auth 不受影响。
- **托管 master 只签 `approveAgent` + `approveBuilderFee`，下单交本地 agent key**（ADR-0013 web 模型）：每用户每 180 天 ~2 次托管签名，Turnkey 按签计费变成零头；但等于在设备上重新引入一把裸 agent 私钥（ADR-0046 当年否决的理由），且本 map 既然要做本地助记词腿、密钥层方案（SIGLA-1458/1462）落地后 agent key 可以搬进同一层。

结论：**若 SIGLA-1463 裁定「托管 master 直签」，Privy 是唯一经济的 enclave 方案；若裁定「统一 agent 代签」，Turnkey 的签名计费不再是障碍，可凭策略引擎 + 开源 SDK 重新进入评估。** 本票按 mobile 最优给出的推荐以前者为前提，并把后者作为显式分叉。

### 4. 与本地助记词腿并存：会话模型冲突吗

共存的真实问题不是「SDK 是否声称独占」（五家文档都没这句），而是三件事：

1. **Provider 包裹**：Privy / Web3Auth / Turnkey wallet-kit 都要求根 Provider。本仓已这样做（`MobileAccountProvider` 把 Privy 当输入源喂 `AuthSession`，ADR-0055），本地腿只是另一个 `AccountSource`，互不感知——**不冲突**。Turnkey `@turnkey/core` 与 Dynamic 新 SDK 可 headless，若未来想把托管腿也收进 `contexts/account` 的 port 实现（SIGLA-1465），这两家更顺。
2. **多账户同机**（ADR-0173 已拍：≤10 个已保存账户、免认证切换）：Privy 靠 `sessions.mode: "multi-user"`（`@experimental`，docs.privy.io 零命中——风险已登记 SIGLA-1440）；Turnkey core mobile storage 原生就是多会话（[`__storage__/mobile/storage.ts`](https://github.com/tkhq/sdk/blob/main/packages/core/src/__storage__/mobile/storage.ts)：`listSessionKeys` / `setActiveSessionKey`，会话元数据 AsyncStorage、API key 私钥在 Keychain [`__stampers__/api/mobile/stamper.ts`](https://github.com/tkhq/sdk/blob/main/packages/core/src/__stampers__/api/mobile/stamper.ts)）。其余三家文档未提多用户。
3. **登出 / 删除语义**：ADR-0173 要求「切换保留、删除才清」；Privy `logout` 只移除当前用户且之后 active=null（spike 坑 4），需 app 自己兜；Turnkey `clearSession(key)` 粒度匹配。

两条腿的 master 地址天然不同、各自一个 HL 账户，`AuthSession` 单活跃身份不变量不受影响。

### 5. 私钥导出（父票「未指定」项之一）

- Privy：RN **没有原生导出**，官方 recipe 是 WebView 打开自家托管页登录后 `exportWallet()`（[mobile-key-export](https://docs.privy.io/recipes/mobile-key-export)）——与 web ADR-0044「只走托管 modal、app 运行时永不接触」同形，但多一次登录；能否在 dashboard 禁用未核实。
- Turnkey：HPKE 加密 bundle 到客户端生成的临时公钥（[export-wallets](https://docs.turnkey.com/features/wallets/export-wallets)），RN 侧解密在 app 内——私钥**会**进 app 内存（这是导出语义本身），策略可整体 DENY。
- Dynamic 有专用 RN 导出包 + 控制台开关；Para 走托管门户 + 重认证；Web3Auth 本来就在 app 里。

对「HL 原生钱包」的用户承诺（能把 master 导到别处），Privy 的 WebView 方案可用但体验最差；这一项是 Turnkey 相对 Privy 的真实优势。

## 推荐

1. **mobile 社交登录腿 = Privy（TEE 模式），不换家。** 唯一满足「RN 静默 typed data + HL 1337 一手实测 + Apple 原生 + 免费档够用」的组合。ADR 需固化：dashboard `embedded_wallet_config.mode = user-controlled-server-wallets-only`；多用户切换依赖 experimental API 的降级路径（切换即重认证）；导出走 WebView 托管页。
2. **Turnkey 作为备选保留在 ADR 的「被否决方案」里，附重开条件**：SIGLA-1463 裁定 agent 代签统一模型 **且** 产品要求策略级签名约束 / 原生导出 / 开源 SDK 审计。重开前必做 RN spike：chainId 1337 L1 action 签名 + 421614 user-signed action + 多会话切换。
3. **Dynamic / Web3Auth / Para 本轮排除**，理由见 TL;DR；若 Para 后续文档明确「会话内签名不弹生物识别」可重评。
4. **web 跟不跟**：留 Privy 则 web 零改动，且同一邮箱 / Apple ID 在两端得到同一 HL 账户。换任何一家都要 web 同步换，否则同一社交身份 = 两个地址 = 两个 HL 账户。
5. **第三方安全审计包**要包含：Privy TEE 模式配置证明、会话 token 生命周期（access 短期 / refresh 30 天）、`multi-user` 切换窗口的 `destroyLocalState` 失败态（spike 坑 6）。

## 未核实 / 留给后续票

- Privy：dashboard 能否关闭导出；TEE 模式的恢复机制（SDK 有 `useSetEmbeddedWalletRecovery` 等 hook，文档未细写）；`multi-user` 的官方支持承诺（SIGLA-1440）。
- Turnkey / Para / Dynamic：RN 上 `domain.chainId = 1337` 是否被放行——三家文档均未写明。
- Para：会话内签名是否每次弹生物识别。
- Web3Auth：收购后定价与路线是否变动（pricing 页仍是 web3auth.io 旧口径）。

## 引用

HL：[Signing](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing) · [Nonces and API wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets) · [python-sdk signing.py](https://github.com/hyperliquid-dex/hyperliquid-python-sdk/blob/master/hyperliquid/utils/signing.py)

Privy：[RN installation](https://docs.privy.io/basics/react-native/installation) · [RN setup](https://docs.privy.io/basics/react-native/setup) · [sign typed data](https://docs.privy.io/wallets/using-wallets/ethereum/sign-typed-data) · [mobile key export](https://docs.privy.io/recipes/mobile-key-export) · [architecture (TEE)](https://docs.privy.io/security/wallet-infrastructure/architecture) · [on-device advanced](https://docs.privy.io/security/wallet-infrastructure/advanced/user-device) · [security FAQ](https://docs.privy.io/security/security-faqs) · [HD wallets](https://docs.privy.io/wallets/wallets/import-a-wallet/hd-wallets) · [user authentication / tokens](https://docs.privy.io/security/authentication/user-authentication) · [pricing](https://www.privy.io/pricing) · [SOC 2](https://privy.io/blog/privy-renews-soc-2-type-ii-compliance) · [Stripe 收购（CoinDesk 2025-06-11）](https://www.coindesk.com/business/2025/06/11/stripe-to-acquire-crypto-wallet-startup-privy-in-bid-to-expand-web3-capabilities) · npm [`@privy-io/expo`](https://registry.npmjs.org/@privy-io/expo)

Turnkey：[React Native](https://docs.turnkey.com/sdks/react-native) · [Ethereum / EIP-712](https://docs.turnkey.com/networks/ethereum) · [sign raw payload](https://docs.turnkey.com/api-reference/activities/sign-raw-payload) · [export wallets](https://docs.turnkey.com/features/wallets/export-wallets) · [policy language](https://docs.turnkey.com/features/policies/language) · [security approach](https://docs.turnkey.com/security/our-approach) · [RN social logins](https://docs.turnkey.com/solutions/embedded-wallets/integration-guide/react-native/authentication/social-logins) · [pricing](https://www.turnkey.com/pricing) · [Turnkey x Hyperliquid](https://www.turnkey.com/blog/hyperliquid-secure-eip-712-signing) · 源码 [mobile storage](https://github.com/tkhq/sdk/blob/main/packages/core/src/__storage__/mobile/storage.ts) / [mobile stamper](https://github.com/tkhq/sdk/blob/main/packages/core/src/__stampers__/api/mobile/stamper.ts) · npm [`@turnkey/react-native-wallet-kit`](https://registry.npmjs.org/@turnkey/react-native-wallet-kit)

Dynamic：[RN extension](https://www.dynamic.xyz/docs/react-native/reference/react-native-extension) · [RN quickstart](https://www.dynamic.xyz/docs/react-native/reference/quickstart) · [sign typed data](https://www.dynamic.xyz/docs/javascript/reference/evm/sign-typed-data) · [MPC architecture](https://www.dynamic.xyz/docs/embedded-wallets/mpc/architecture) · [import/export](https://www.dynamic.xyz/docs/react/wallets/embedded-wallets/mpc/import-export) · [HL recipe](https://www.dynamic.xyz/docs/recipes/integrations/hyperliquid) · [JS SDK 迁移](https://www.dynamic.xyz/docs/javascript/migrating-from-react/overview) · [pricing](https://www.dynamic.xyz/pricing) · [Fireblocks 收购](https://www.fireblocks.com/blog/fireblocks-acquires-dynamic) · npm [`@dynamic-labs/react-native-extension`（deprecated 注记）](https://registry.npmjs.org/@dynamic-labs/react-native-extension)

Web3Auth：[RN SDK（已迁 MetaMask）](https://docs.metamask.io/embedded-wallets/sdk/react-native/) · [SSS architecture](https://web3auth.io/docs/infrastructure/sss-architecture) · [MPC architecture](https://web3auth.io/docs/infrastructure/mpc-architecture) · [pricing](https://web3auth.io/pricing.html) · [Consensys 收购（CoinDesk 2025-06-02）](https://www.coindesk.com/tech/2025/06/02/consensys-acquires-web3auth-to-reinvent-metamask-onboarding) · npm [`@web3auth/react-native-sdk`](https://registry.npmjs.org/@web3auth/react-native-sdk) / [`single-factor-auth-react-native`](https://registry.npmjs.org/@web3auth/single-factor-auth-react-native) / [`react-native-mpc-core-kit`](https://registry.npmjs.org/@web3auth/react-native-mpc-core-kit)

Para：[Expo setup](https://docs.getpara.com/v2/react-native/setup/expo) · [key management](https://docs.getpara.com/v2/concepts/key-management) · [EIP-712 walkthrough](https://docs.getpara.com/v2/walkthroughs/eip712-typed-data-signing) · [sessions](https://docs.getpara.com/v2/react-native/guides/sessions) · [social login](https://docs.getpara.com/v2/react-native/guides/add-social-login) · [export private key](https://docs.getpara.com/v2/react/guides/customization/export-private-key) · [pricing](https://www.getpara.com/pricing) · npm [`@getpara/react-native-wallet`](https://registry.npmjs.org/@getpara/react-native-wallet)

本仓：[ADR-0046](../adr/0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md) · [ADR-0058](../adr/0058-mobile-external-wallet-reown-appkit-agent-delegation.md) · [ADR-0173](../adr/0173-mobile-saved-accounts-and-switching.md) · [mobile-privy-multi-user spike](../spikes/mobile-privy-multi-user/FINDINGS.md) · [`contexts/account/CONTEXT.md`](../../contexts/account/CONTEXT.md)「Privy 钱包栈」「Agent 密钥托管」
