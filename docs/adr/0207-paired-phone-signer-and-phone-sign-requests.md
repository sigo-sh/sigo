---
status: accepted
date: 2026-10-27
supersedes: []
amends:
  - 0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing
superseded_by: []
amended_by:
  - 0208-pairing-login-minimal-one-tap-native-confirmation
  - 0250-native-signing-confirmation-intent-summary-and-phone-requests-direct-to-vault
codified_in: []
---

# 0207. 配对手机签名器：Web / 桌面的 master 是配对手机，扫码配对与手机待签请求的实现形状

Date: 2026-10-27

## Status

Accepted（大佬授权按最佳实践决策：「只有 mobile 有内置钱包，Web 和 Desktop 通过 mobile 扫码登录，追求极致的用户体验，不考虑历史负担，不留技术债」）。尚未实现，实现票为 SIGLA-1695 及其子票。

§3 数字匹配与账户选择器、§5 满额选择交互被 [ADR-0208](./0208-pairing-login-minimal-one-tap-native-confirmation.md) 取代。

> **2026-11-06 修订（SIGLA-2062 / SIGLA-2063）**：设备会话的凭据机制改为 [ADR-0249](./0249-user-session-access-token-rotating-refresh-token-and-per-client-lifetime.md) 的 1 小时 access token + 轮换 refresh token（下文「Web 会话 token 为 Bearer，存 IndexedDB」随之改为：IndexedDB 只存 refresh token，access 只在内存）。电脑会话寿命上限仍是设备 agent 的 30 天，刷新不延长到期时间；§5「续期」的到期判定与续期端点不变，续期把会话到期延到新 agent 的 `valid_until` 后，同一会话的 refresh token 继续可用到新的到期时间，无需重新扫码。SIGLA-2063 期间电脑端曾是过渡形态（只用 access token，寿命 = 会话到期），SIGLA-2067 已收口：电脑端同样只存 refresh token、access 只在内存（ADR-0249 §7）。

§2 的手机侧呈现由 [ADR-0250](./0250-native-signing-confirmation-intent-summary-and-phone-requests-direct-to-vault.md) 修订：待签请求直弹金库原生窗，删 RN 预览 sheet。

细化 [ADR-0202](./0202-web-desktop-login-sigla-app-pairing-only.md) 与 [ADR-0196](./0196-web-desktop-login-external-wallet-and-sigla-app-pairing.md) §2–§3 的实现形状；落地 [ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md) 的会话 `client` 分级。[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md) 不变：`apps/server` 只中转与记录设备关联，agent 授权与金融状态以 HL L1 为准。

## Context

ADR-0202 定了「Web / 桌面只用 Sigla App 扫码」「所有 master 动作去手机」，但没定：

- Web 上的 `AuthSession` 没有 master 签名器之后怎么开启交易、提现、续期；
- 手机怎么收到 Web 发起的签名请求；
- 配对状态（2 分钟、一次性、数字选错即作废）放在哪；
- 每台设备的 agent 怎么命名、多久到期、怎么撤销；
- 开发与 E2E 不经手机怎么登录。

现状约束（2026-10-27 核实）：Rust 金库批签规定 login 步骤必须独占一批，`approveAgent` 名称钉死 `sigla-mobile`、有效期钉死 180 天；Android 未开放 `siweLogin`；`user_sessions` 没有设备维度；mainnet 的 users D1 未绑定；HL named agent 上限官方文档未写明，testnet 实测第 4、5 个均被接受（`docs/spikes/hl-named-agent-fourth-approve/FINDINGS.md`）。

## Decision

### 1. Web / 桌面的 master 签名器 = 配对手机

`WalletCustody` 值域改为 `local | phone`：mobile 是 `local`，Web / 桌面是 `phone`。`social`（Privy）与 `external`（外部钱包）随 ADR-0202 删除，不留兼容值。

Web 的 `AuthSession` 不改：它照常构造 user-signed action，交给 `phone` 签名器；签名器经 server 把 payload 送到手机，手机由 Rust 策略表校验、原生确认面所见即所签（[ADR-0178](./0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md)），签名回传，Web 自己提交 HL。这是硬件钱包模型：Web 构造，手机解析、展示、签。Web 被攻破时，篡改内容会出现在手机确认面上。

`phone` 的能力谓词：`signsSilently = false`、`needsChainSwitch = false`、`canExportPrivateKey = false`、`canSpendOutsideApp = false`。

### 2. 手机待签请求（Phone Sign Request）覆盖全部 master 动作

开启交易、提现、转账、`vaultTransfer`、续期、撤销设备，一律走同一种请求，第一版全覆盖，不做「到手机上继续」的过渡入口。

- 请求一次性、2 分钟过期，绑定发起它的设备会话；同一地址多台手机时先签者胜。
- 送达：系统推送 + App 前台实时通道，App 内待签收件箱兜底。
- 每个用户一个 inbox Durable Object 负责分发与状态。

### 3. 扫码配对

- 二维码内容 `https://sigla.pro/pair/<pairingId>`：装了 App 的经 universal / app link 直接拉起，未装的落到下载页。
- 每个 `pairingId` 一个 Durable Object，状态机：创建 → 已扫 → 已选数字 → 已签 → 已兑换，或过期 / 作废。Web 用可休眠 WebSocket 等结果，手机走 HTTP；只有最终签发的会话写入 D1。
- 手机扫码后 Web 才显示两位数字（10–99），手机给 3 个选项，选错整个配对作废。
- 设备信息取自 Web 发起配对那一跳的请求头（UA、CF 城市）；与手机同 IP 时确认面标「same network」。
- Web 弹窗开着时二维码到期自动静默换新；只有标签页隐藏或离线时才停在过期态。
- 手机有多个账户时，确认面带账户选择器（默认活跃账户，观察账户不出现）。Web 一台设备一次只登一个 master，切账户 = 重新扫码。

### 4. 一批签完

- 已入金：`siweLogin` + `approveAgent`，缺 builder fee 授权时再加 `approveBuilderFee`，一次 user presence。
- 未入金（HL 拒零资产地址的 `approveAgent`）：只签 `siweLogin`；入金后 Web 的开启交易走手机待签请求，同样一次 user presence。
- 金库批签策略放开为只允许上述组合；Android 同轮补齐 `siweLogin` 与批签，两端同时上线。

### 5. 设备 agent

- 名称 `sigla-<6 位 base32>`（16 字符内），`valid_until` = 设备会话到期（30 天），每次登录生成新 key；`sigla-mobile` 不变。金库策略按名称格式白名单与 30 天 ± 容差校验。
- 可登录的电脑数 = HL named agent 上限 − mobile − bot，由 server 卡住；满额时确认面让用户选一台旧设备顶掉。mainnet 实测上限为 **3**，随累计交易量上调、阈值未公开（SIGLA-1700，`docs/spikes/hl-named-agent-mainnet-cap/FINDINGS.md`），故新用户 **1 台电脑**；挂着官方 app 等第三方 agent 时可能为 0。server 以链上 `extraAgents` 条数与 approve 报错中的 `Current limit is N` 为准，不硬编码。顶掉 = 同名顶替（满额时放行）；到期未剪枝的 agent 仍占名额，不能靠到期释放。
- 续期：剩 7 天时 Web 提示在手机上续期，走手机待签请求重签 SIWE 并换新 agent key，不重新扫码。
- Web 本地 agent key 沿用 AES-GCM 包裹（包裹密钥为不可导出的 `CryptoKey`）存 IndexedDB，持久键按设备会话。

### 6. 设备会话与撤销

- `user_sessions` 加设备维度：`session_id`、`client`（`mobile | web | desktop`）、设备名、UA、IP 归属地、`agent_address`、`agent_name`、`last_seen_at`、`ended_at`。会话结束不删行，供「待撤销」使用。agent 是否仍有效不存 server，展示时实时查链上 `extraAgents`。
- `SessionRpc` 返回 `client`，`apps/bot` 据此查能力表（ADR-0197）。
- Web 自己退出：会话立即结束，同时自动生成一条撤销 agent 的手机待签请求推给手机。
- 手机「Log out all computers」：一次 user presence 预签全部 removal（同名 `approveAgent` 指向无人持有的地址）；HL 同一账户只允许一个 removal 在途，由 server 串行中继已签 payload 并轮询 `userRole` 到 `missing`。server 只中继，不是权威。
- 换机恢复或导入钱包后，手机发现该地址名下有活跃电脑即提示全部登出。
- Web 会话 token 为 Bearer，存 IndexedDB。

### 7. 开发与 E2E

- `DEV_AUTO_AUTH` 保留 dev master（custody `local`），直接用 PK 签 SIWE 与 `approveAgent`，只进 DEV 构建，`scripts/prod-dev-string-probe.mjs` 兜底。
- [ADR-0050](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md) 层二的 wallet-mock 改为「测试替手机」：测试代码用测试 PK 调真实的配对与待签端点，server 路径真跑。

### 8. 上线顺序与范围

- 先 testnet 全链路 → 绑定 mainnet users D1 → mainnet 配对实测 → 才合删除旧登录的 PR。mainnet Web 任何时刻都不出现无登录方式的空窗。
- 同一批删除 Privy 整套与 `/link` 反向扫码路由；`/api/builder/sign` 的 Privy JWT 闸改为 users 会话 Bearer。
- 删除前核对生产存量用户；有则先挂迁移横幅 14 天。
- 桌面壳另立票；本次只预留 `client: desktop` 与 CORS 扩展点。
- 用户可见文案两端统一「Log in / Log out」。

## Consequences

- 一条手机待签请求通道承接所有 master 动作，Web 再无浏览器签名面；代价是推送送达成为关键路径，收件箱是兜底。
- `AuthSession` 与 `AgentSource` 两壳同构，`LoginIntent`、双腿输入、Privy 适配器整体消失。
- server 多了两个 Durable Object 与设备维度的会话表，但仍不持有任何私钥，也不判定 agent 是否有效。
- 能同时登录的电脑数受 HL named agent 上限约束，mainnet spike 结果可能让这个数很小；满额顶掉旧设备是兜底体验。
- 金库策略放宽（批签组合、agent 名称、有效期）需要更新审计包 known limitations 与策略向量。

## Rejected Alternatives

- **意图协议（Web 只发「提现 100 USDC」，手机自己构造 payload）**：要为每种动作另立一套意图 schema 与手机侧构造器；所见即所签已经让 payload 模型安全，意图层只是重复。
- **第一版只做开启交易与撤销，提现 / 转账显示「到手机上继续」**：过渡入口就是技术债，且体验割裂。
- **配对状态放 D1 + 轮询**：一次性、2 分钟过期、选错即作废需要强一致，D1 + 轮询有竞态且慢。
- **自定义 scheme 二维码（`sigla://pair/...`）**：未装 App 时扫出来是死链，下载入口要另做。
- **退出时只本地标记，等手机下次打开再提示撤销**：撤销窗口取决于用户何时打开 App；主动推送更快关闭攻击面。
- **E2E 继续用 wallet-mock 走浏览器钱包**：被测对象已不存在。

## 修订（2026-10-28，SIGLA-1703）

- **`vaultTransfer` 不走手机待签请求**（修订 §2 的种类清单）：它是 L1 action，签的是 phantom agent（`connectionId` 为 action 哈希），手机确认面无法所见即所签，金库确认档也不签静默档（`CrossTier`）；而 HL 允许 agent 发 `vaultTransfer`（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#deposit-or-withdraw-from-a-vault），mobile 现役即由 agent 签。故 Web / 桌面用本机设备 agent 直接签，`SIGN_REQUEST_KINDS` 去掉该种类，server 建单即拒。
- **待签 payload 与签名的线格式**（细化 §1 §2）：`payload = { actions: [EIP-712 typed data, …] }`，1–3 条、同一 HL 网络、只收 `HyperliquidSignTransaction` 域；手机回 `signatures: [{ r, s, v }, …]` 与之同序（开启交易 = approveAgent + approveBuilderFee 两签一次 user presence）。种类 ↔ primaryType 的对应由 `@sigla/users` 的 `decodePhoneSignPayload` 把关，对不上整单拒；server 只卡形状与条数。
- **续期**：本轮手机侧按「换新 agent key」（`ApproveAgent` [+ builder fee]）签；会话本身的续期（重签 SIWE 延长设备会话）需要 server 续期端点，随 Web 侧续期提示（SIGLA-1704）一起补。

## 修订（2026-10-28，SIGLA-1704）

- **会话续期不另签 SIWE**（细化 §5「续期」）：Web 剩 7 天时提示续期，续期 = AuthSession 换一把新的设备 agent 再走一次开启交易，Web 按内容把这条请求定为 `renew`（`ApproveAgent` 指向的不是本会话现有 agent）。手机签完后 Web 调 `POST /me/sessions/current/renewal { requestId }`：server 从 inbox 取这条已签请求，核种类、发起会话、agent 名（去 ` valid_until` 后缀后等于本会话的 agent 名）、有效期（现在起 30 天，前 15 分钟 / 后 10 分钟容差）与 EIP-712 签名者（= 会话钱包），通过后把会话到期时间延到 agent 的 `valid_until`，并记下新 agent 地址。手机金库为这把 agent 名签的 30 天授权本身就是 master 对「这台电脑再用 30 天」的证明，再签一次 SIWE 只是多一次确认。server 仍不判定 agent 是否被 HL 接受（ADR-0083）。
- **提现的 payload 形状补 `sendToEvmWithData`**（修订 §2 种类清单）：testnet 的 Arbitrum 提现走 CCTP（`sendToEvmWithData`），不是 `withdraw3`。金库策略表本就放行它，`decodePhoneSignPayload` 的 `withdraw` 形状加上它，收款地址取 `destinationRecipient`。
- **手机签不了的 master 动作在 Web 上直接失败、不发请求**：staking（`cDeposit` / `tokenDelegate`）、账户模式（`userSetAbstraction`）等不在 §2 种类清单里的 user-signed action，以及任何链上交易（Arbitrum 充值 / HyperEVM 转出），配对手机签名器抛 `PhoneSignerUnsupportedError` / `PhoneSignUnsupportedError`。这些入口在 Web 上的替代形态另立票。
- **未入金登录时的设备 agent 不被启动对账摘掉**：配对时生成的 key 要等第一次开启交易才上链，`createPersistedAgentSource` 加 `retainUnregistered`，设备 agent 源开启。否则开启交易会换一把新 key，被误判为续期。
- **启用面按网络切**（落实 §8）：扫码登录先只在 testnet 构建启用（`pairingLoginEnabled`）。mainnet users D1 未绑定，mainnet 构建暂留旧登录，由 SIGLA-1706 实测后删除开关与旧腿。DEV-only 的 `LEGACY_WALLET_LOGIN=1` 把 testnet 开发构建钉回旧腿，只给外部钱包旅程 E2E 用，随该套件一起删除。
- **共用电脑的凭据效果（承接 SIGLA-1026 的记录项，开关本身不在本票做）**：本票落地 §5 §6 的默认行为，即持久登录。设备会话 Bearer 与设备 agent key 都存 IndexedDB：刷新、关标签页、重开浏览器后仍登录；**本机退出**立即结束 server 会话、清掉本机 Bearer 与 agent key，并在设备 agent 已上链时自动给手机发撤销请求（手机签完由 server 中继，链上变 `missing`）；设备 agent 从没上链（未入金、未开过交易）就不发撤销，避免同名重批反而多挂一把短效 agent。退出没做全时（撤销请求没送到 / server 会话没结束）分别提示，指向手机上的设备管理。**远端撤销**（手机踢下线）归 SIGLA-1705。是否提供「不记住本设备」原由 SIGLA-1026 裁决——结论见 [ADR-0245](./0245-web-shared-computer-credential-retention-accept-default-persistence.md)（**否**，接受默认持久化）。Bearer 在 IndexedDB 中不加密（同源脚本可读，与 agent key 的 AES 包裹一样防不了主动 XSS，只防被动 dump），它只是用户 API 凭据：提现等 master 动作仍要手机确认。
- **设备 agent 可能比会话活得久**：未入金登录、之后才开交易时，agent 的 `valid_until` 是开交易那一刻起 30 天（金库按 30 天 ± 10 min 校验，不能对齐会话剩余时长）。会话先到期时，这台电脑被登出，链上 agent 留到自然到期，在手机设备管理里显示为「待撤销」（SIGLA-1705）。剩 7 天的续期提示会把两者重新对齐：换新 agent，并延会话到它的 `valid_until`。

## 修订（2026-10-29，SIGLA-1705）

- **远端登出当场生效**（落实 §6 AC「手机踢下线后 Web 会话立即失效」）：任何让电脑会话结束的路径——手机 `DELETE /me/sessions/:id`、撤销中继确认 `missing`、新设备满额时同名顶掉旧设备——都经 inbox DO 给该会话的实时通道推 `{ type: "session.ended" }` 并以 4401 关闭。电脑在登录期间常开这条通道（`createComputerSessionWatch`）：收到即清本机会话与 agent key 并提示「Logged out from your phone」；通道意外断开先现查会话（401 ⇒ 结束，网络错误不算），否则退避重连；回到前台 / 重新联网再现查一次。testnet 实测从手机确认到 Web 回到「Log in」35–217 ms。
- **只有手机能登出别的设备**：`DELETE /me/sessions/:id` 只收 mobile 会话；电脑只能经 `DELETE /auth/session` 退出本机。电脑「登出其他电脑」送手机一条 `revokeDevice` 待签请求，手机签完先结束那些还登着的会话（踢下线），再把 removal 一次交 server 串行中继。`revokeDevice` 的 payload 放宽为 1–3 条同名短效 `ApproveAgent`（名字互异），对应金库「撤销单独成批」。
- **从没上链的设备 agent 不撤**：未入金登录、没开过交易的电脑，agent 不在 `extraAgents` 里，签同名 `approveAgent` 反而会新挂一把短效 agent。手机登出这种电脑只结束会话；Web 不能替它发撤销请求，设备页提示「Log out from your phone」。
- **设备列表读法**（`computerDevicesOf`，两端共用）：会话活着 = 已登录；已登出或已过期、agent 仍在链上 = 待撤销。链上 agent 已过 `validUntil`、还没被剪枝的，仍占名额但不能交易，不算待撤销。为此 `GET /me/sessions` 也返回已过期但 agent 未撤销的电脑会话。agent 到期日取链上 `validUntil`。会话状态（活动 / 登出时间）与交易授权（交易 key 到期 / 仍有效 / 未开启）分两行展示（SIGLA-1026）。

## 修订（2026-10-29，SIGLA-1706）

- **启用面开关删除**（落实 §8）：`pairingLoginEnabled` 与 DEV-only 的 `LEGACY_WALLET_LOGIN` 随旧登录腿一起删除，Web / 桌面所有构建只装配配对手机腿；本地开发与 E2E 走 `DEV_AUTO_AUTH`（本机私钥 master，custody `local`，只进 DEV 构建）。
- **AuthSession 输入收成单一 master**（落实 Consequences「`LoginIntent`、双腿输入、Privy 适配器整体消失」）：`AuthSessionInputs = { providerReady, authenticated, masterWallet, masterAddress? }`，壳直接给定 master，聚合不再做 master 选取；`AgentSelectionContext` 不再带钱包列表。`loginEmail`（登录身份）一并删除，账户入口 trigger 只显示截断地址、钱包类型取 `SessionWallet.label`。
- **`/api/builder/sign` 只认 users 会话 Bearer**（落实 §8）：Privy JWT 过渡腿删除，Web 预测下单带设备会话 Bearer。mainnet `USER_DB` 未绑定前，mainnet 该端点对合法形状的 token 回 503。
- **mainnet 上线闸未在本票内完成**：生产存量用户核对、绑定 mainnet users D1、mainnet 配对 + 下单实测属生产运维动作，转 SIGLA-1722。在它们完成前 `apps/web/vite.config.mts` 让 mainnet 生产构建直接失败（Workers Builds 保留上一版在线），`develop` 晋升 `main` 因此被机械拦下，mainnet Web 不会出现无登录方式的空窗；SIGLA-1722 绑库实测后删除该闸。


## 修订（2026-10-31，SIGLA-1830）

经大佬授权按最佳实践直接决策（「不考虑历史负担」），落实 [ADR-0217](./0217-bot-venue-delegation-custody-model.md) §5「Web / 桌面发起时走手机待签请求」。

- **新种类 `botDelegation`**（修订 §2 种类清单）：Web / 桌面 Bot 设置的允许 / 续期 / 停用。它不是 Web 构造的 typed data——`payload = { authorization }`，即 bot 所有者 DO 签发的 attested 授权原文（`BotAgentAuthorization` + attestation，ADR-0188 §2.4）。手机金库必须按原文验 attestation 才肯签 `sigla-bot` 的 `approveAgent`，所以原文必须原样送到手机；Web 只是转交，改不了内容（改了 attestation 就验不过）。
- **签名不回电脑，由手机交回 DO；待签请求是闸**：手机走与本机 Bot 设置页同一条编排（金库验签 → bot 专属原生确认面 → builder fee 未批时本机先交），签好后**先用那条 `approveAgent` 签名结掉待签请求**（恒一条，`expectedSignatureCount`）——请求已过期 / 电脑已取消 / 别的手机先签 ⇒ inbox 回 410 / 409，DO 一步都不交，电脑那头说「已过期」就真的什么都没生效；过了闸才交回所有者 DO。电脑拿到「已批准」只重拉 `GET /delegations`，卡片以 DO 视图为准（有请求等手机签或链上确认中都 3 s 轮询）。理由：提交方必须是能核 attestation / key 的 DO；电脑标签页关掉也不影响授权落地。
- **旧 App 兼容**：手机收件箱解码跳过本版本不认识的种类（整列表不再因一条新种类解不开而失败）。
- **能力表拆两档**（细化 ADR-0197 §2）：`requestAgentGrant`（签发激活 / 续签请求、停用即销毁 key）三端可发起——签发只产出要 master 签的请求，停用只收窄能力；`manageAgentGrant`（交回签名、放弃请求）仍只手机。Web / 桌面因此没有任何本地签 `approveAgent` 的路径，DEV 构建也一样。
- **拒绝 / 过期**：手机拒绝 = 结掉待签请求 + 告诉 DO 放弃这份请求（停用的 key 早已销毁，实体落 revoked）；Face ID 取消不放弃（请求仍开着可再试）；待签请求 2 分钟过期而 DO 请求还活着时，电脑再点一次拿回的是同一份请求（断点续签）。停用在电脑点下那一刻生效，手机那一步只是链上收口。
- **手机侧再核一道**：原文的 `master` 必须是手机当前账户、`network` 必须是当前网络，否则确认面只给拒绝（金库验 attestation、DO 核签名者，三道各验各的）。

## 修订（2026-11-04，SIGLA-1710）

Web 先退出、手机持久撤销待办与手动完成。机制沿用 §6 与 SIGLA-1705，这次补齐「分别确认、不虚报完成」，并堵上同名顶替时旧待办误撤新登录的口子：

- **待办即会话行**：电脑会话结束（`endedAt`）而设备 agent 没确认撤掉（`agentRevokedAt` 为空），这一行就是待撤销事项，绑着用户、环境、设备、agent 名与地址（地址即授权代际：续期换地址、满额替换换会话）。手机设备页把它与链上 `extraAgents` 求交，列为「待撤销」。短期待签请求过期、Web 会话结束、DO 重启都不影响它。手机手动撤销时现签一份新的 removal，不复用旧签名材料。证据见 `apps/server/src/routes/users/revocationTodo.integration.test.ts`。
- **旧待办撤不到新登录**：撤销按 agent 名生效，而满额替换时新登录会沿用被顶掉那台的名字。两道闸：
  - 手机批准 Web 发来的 `revokeDevice` 请求时，目标只认请求发出时就已存在、agent 还没被撤掉或顶替的会话（`approvePhoneSignRequest`）；
  - 中继提交前先查旧 agent 地址的 `userRole`，已经 `missing`（到期、被同名新登录顶替、别处已撤）就直接结束这条、不提交（`stepAgentRemoval`）。这也是「目标已失效时核实并结束待办」。核实与提交之间仍有极短的竞态窗口：HL 的撤销只按名字生效，消不掉。
- **Web 退出三项分别回报**：本机清理（会话 + agent key）、server 会话结束、交易授权撤销，三项分开记。交易授权分三种：`none` 是从没上链；`pending` 是撤销请求已送到手机，等手机签；`unrequested` 是没确认 agent 状态或没送到手机。本机先清 agent key 再清会话记录：key 清不掉就保留会话记录，让「再退一次」真的重走一遍。撤销请求送到手机也只提示「本机已退出，交易授权待撤销」，三项都完成才算设备已移除（`apps/web/src/platform/auth/paired-phone/pairedLogout.ts`）。
- **手机端以链上为准**：设备页读中继进度（`GET /me/agent-removals`），由 `revocationViewOf` 把待撤销的电脑分组：
  - 待撤销：给撤销入口；
  - 正在撤销：中继排队、提交中，或已完成但链上还没反映，不给入口；
  - 失败：最近一次中继失败，如实报错并重新给入口。
  
  分组看的是 server 进度，离开页面、重启 App 后照样接得上；进度读不到时不藏入口（server 按 agent 地址去重）。本次签完的那一批在链上确认失效后，才提示「已撤销、不能再交易」。
- **挂单与仓位不受影响**：注销 agent 只让它不能再签名，它签过的挂单与触发单、仓位原样保留（testnet 实测，[hl-agent-removal-keeps-orders](../spikes/hl-agent-removal-keeps-orders/FINDINGS.md)）。Bot 的 `sigla-bot` agent 不在电脑移除范围内。
- **不在本次范围**：「不记住本设备 / 会话级凭据」的开关（默认 IndexedDB 持久化不变），以及待撤销事项的系统提醒与回前台刷新（SIGLA-1711）。「是否提供不记住本设备」已由 [ADR-0245](./0245-web-shared-computer-credential-retention-accept-default-persistence.md) 裁决为**否**——接受本 ADR 的默认持久化，退出走 Log out / 设备管理，不做官方风格 Persist Trading Connection 开关。

## 修订（2026-11-05，SIGLA-1026 / ADR-0245）

- **共用电脑凭据保留策略收口**：确认 §5 §6 与 SIGLA-1704 修订段的默认 IndexedDB 持久化是产品决策，不是临时缺口。不提供「不记住本设备」/ 会话级 agent 凭据 / Persist Trading Connection。刷新、关标签、重开浏览器后仍登录；本机 Log out 与手机远端移除才是离开共用电脑的出口。行为矩阵、三项分报语义（本机清理失败 / server 会话未结束 / 交易授权待撤销）与相关票交接见 [ADR-0245](./0245-web-shared-computer-credential-retention-accept-default-persistence.md)。

## 修订（2026-11-06，扫码登录当帧出码）

§3 原本由 server 发码：Web 先 `POST /pairings`，拿到 `pairingId` / `webSecret` 才能画二维码，弹窗打开后要白屏等一次网络往返。改为**电脑本机出码、后台登记**，弹窗打开当帧就有二维码：

- **出码在本机**：Web 用 CSPRNG 生成 32 字节 `webSecret`，`pairingId = base64url(SHA-256("sigla/pairing-id/v1:" + webSecret))`（同步哈希，保证当帧），`pairUrl` 由客户端用构建期注入的配对链接 origin 拼出。`webSecret` 只在内存，不进二维码。
- **登记在后台**：`PUT /pairings/:pairingId`，body 带 `webSecret`、`client`、设备 agent 地址与名字。server 重算编号，对不上就拒；同一编号同一密钥重放幂等成功，其余一律 409。`expiresAt` 以 server 为准，Web 先本地从 2:00 起算，登记返回后校正。设备信息取自登记这一跳的请求头，按 IP 限流不变。`POST /pairings` 删除，不留兼容（无存量用户；登记端点先上线，Web 切过去时一并删，SIGLA-2032 → SIGLA-2033）。
- **为什么编号必须由密钥推出**：码先于登记出现在屏幕上，若编号可以随意登记，旁人偷看到码后可以抢先用自己的密钥登记它，受害者扫码批准后会话落到对方手里。编号由密钥推出后，看到码也算不出密钥，抢注不成立。
- **码先于登记被扫**：手机扫码遇 `PAIRING_NOT_FOUND` 静默重试约 3 秒，仍不行才报找不到。Web 登记失败：可恢复的错误后台重试一两次，否则转错误态让用户重试，不让人继续扫一张无效的码。登记在途时二维码照常显示，不加提示。
- **到期换码、手机取消换码**同样在本机当帧出新码，不再有空档。

被否决：
- **server 发码 + 悬停 / 页面加载时预取**：预取只能缩短等待，盖不住冷启动；页面加载就预取会让每个访客每 2 分钟在 server 开一个配对。
- **编号与密钥各自随机、不绑定**：省一次哈希，但留下上面的抢注口子。
