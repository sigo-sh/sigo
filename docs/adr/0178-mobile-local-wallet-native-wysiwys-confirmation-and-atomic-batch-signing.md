---
status: accepted
date: 2026-10-18
supersedes: []
amends:
  - 0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing
superseded_by: []
amended_by:
  - 0208-pairing-login-minimal-one-tap-native-confirmation
  - 0250-native-signing-confirmation-intent-summary-and-phone-requests-direct-to-vault
  - 0362-mobile-account-creation-confirms-sign-in-in-one-native-confirmation
codified_in: []
---

# 0178. mobile 本地钱包 master 签名：原生 WYSIWYS 确认面 + 原子批签 + 字段级策略

Date: 2026-10-18

## Status

Accepted（[SIGLA-1505](https://linear.app/forsigner/issue/SIGLA-1505) 落盘；实现 SIGLA-1499 ~ SIGLA-1504 已 Done，真机 QA [SIGLA-1506](https://linear.app/forsigner/issue/SIGLA-1506) 待人执行）。

展示规则由 [ADR-0208](./0208-pairing-login-minimal-one-tap-native-confirmation.md) §3 修订：配对登录批专用渲染，可展示标明来源的非签名上下文。

通用样式的展示规则由 [ADR-0250](./0250-native-signing-confirmation-intent-summary-and-phone-requests-direct-to-vault.md) 修订：意图摘要（Rust 产出）+ 签名详情默认折叠。

来源：父票 [SIGLA-1492](https://linear.app/forsigner/issue/SIGLA-1492) 首条 triage brief 的决策 Q1–Q16 与字段约束表。决策原则（大佬裁定）：安全优先，不怕代码复杂，不考虑历史负担。决议明细以父票与各子票证据 comment 为准，本文只收「为什么」、不可再议的条文，以及实现期记下的偏差和残余项。

Supersede（均为**部分** supersede，ADR-0177 其余条款不变）：

- [ADR-0177](0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md) **落地补记 SIGLA-1482 §3**「确认面是 RN `Modal`，不是金库原生 view」：对本地钱包（`local` custody）改为原生整屏确认面（本文决策 1）。Privy / 外部钱包腿维持 RN `Modal`。
- ADR-0177 **落地补记 SIGLA-1484 §1–§2**（master 批次按类别绑定 + 金库签名会话）：对本地钱包，批次改为原生原子批签，签名会话整条删除（决策 3 / 4）。§1 的 JS 批次（`MasterBatchPlan`）只剩 Privy / 外部钱包腿在用；§3「`eth_sendTransaction` 签后现填 nonce / gas」改为确认前定死（决策 3）。
- ADR-0177 **落地补记 SIGLA-1490 §4**（Android 签名会话 ≤2 分钟明文 blob 驻留裁定接受）：会话已不存在，裁定作废（审计包 L-3 关闭）。
- ADR-0177 **落地补记 SIGLA-1478 §1–§2** 中 CCTP 两签的放行形状：JS 递入的 `ReceiveWithAuthorization` typed data 与 `batchDepositForBurnWithAuth` 交易一律拒签，CCTP 入金只能走原生意图步骤（决策 5）。决策 3 策略表里的 `usdSend` 剪出放行表（决策 6）。

修订：[ADR-0094](0094-locale-single-declarative-registry.md)（locale 单一声明式 registry）——新增一类 locale 产物「原生安全确认面文案」，见决策 7。

延续：ADR-0177 决策 1–3（原生密钥金库、单一 Rust 核心、原生收完整结构自己哈希）· ADR-0160（提现目的地按托管分叉；其目的地址硬拦截清单本文下沉 Rust）· ADR-0045（角色纯度）。

## 背景

SIGLA-1490 审计包把三条列为上线前硬门或纵深缺口（[`known-limitations.md`](../security/mobile-wallet-audit-pack/known-limitations.md)）：

- **L-1**：本地钱包 master 确认面是 RN `Modal`，字段由 JS 解码（`masterActionPreview.ts`）。被攻破的 JS 可以展示 A、实际签 B。Rust 早已算出 `preview_*`，却只拿来绑会话步骤，从不渲染。
- **L-4**：确认档 HL user-signed action 只校验 `hyperliquidChain`；`ApproveBuilderFee.builder / maxFeeRate`、提现目的地、`agentName` 都不约束。与 L-1 叠加 ⇒ 被攻破的 JS 能诱导用户签下发往攻击者地址的提现。
- **L-5**：签名会话只按类别（primaryType / `"transaction"`）绑步骤，不看内容；**L-3**：Android 会话期间解包出的 master key 明文留在 JVM 堆 ≤120 s。

此外 CCTP 入金两签无关联：第二签的 calldata 内嵌第一签的 v/r/s，nonce / gas / fee 由 JS 在第一签之后现填，Rust 不校验内嵌签名与 `validAfter / validBefore / nonce`。开启交易两签各自现取 nonce，agent 撞号时会在同一次确认里中途换地址。

威胁模型不变：T1 = 运行时被攻破的 JS（可调用金库全部导出、可渲染任意 RN UI，不能执行原生代码）。

## 决策

### 1. 原生整屏确认面（决策 Q1 / Q9）

- iOS：独立 `UIWindow`，`windowLevel` = alert + 1；根控制器拦下一切外来 `present`（RN `Alert` 会挑 key window 顶层控制器弹出）；内容挂在 `SecureContainerView` 下，目标是截屏 / 录屏 / 镜像得空白（`IOS/SigningConfirmationWindow.swift`；该容器依赖私有视图层级、模拟器判不了，真机待 SIGLA-1506，见审计包 L-2 / L-13）。user presence 由该面发起：`LAContext.evaluatePolicy`，同一个已认证 context 经 `kSecUseAuthenticationContext` 读确认档 Keychain 条目。
- Android：独立 Activity（`AND/SigningConfirmationActivity.kt`），`FLAG_SECURE` + 根视图 `filterTouchesWhenObscured`；确认键另拒 `FLAG_WINDOW_IS_PARTIALLY_OBSCURED`（API 29+），API 31+ `setHideOverlayWindows(true)`。user presence = `BiometricPrompt` + `CryptoObject`；cipher 在确认面呈现前 init（只读密文、不碰明文），解包出的 key 签完整批即清零、不跨调用持有。
- 两端：确认键出现约 1 s 后才可点，回到前台 / 重获焦点重新计时；一次确认只换一次认证尝试。同一时刻只允许一个确认面（第二个 ⇒ `ConfirmationBusy`）；5 min（= Rust `PREPARED_BATCH_TTL_MS`）自收回 ⇒ `BatchExpired`；呈现不了 / 被系统销毁 / scene 断开 ⇒ `ConfirmationUnavailable`；缺文案 ⇒ `ConfirmationContent`，确认面不亮。**全部失败关闭，无任何 JS 回落。**
- 内容只来自 Rust `PreparedBatch.steps()` 的 preview、编译期文案（决策 7）与原生自己的判定；JS 入口 `confirmAndSign(address, steps)` 的步骤 Record 只有 payload 字段，多塞的键在解码时被丢弃。
- 展示规则：20 字节地址由 Rust 渲染为 EIP-55、原生按 4 位分组全长显示；金额原样显示 Rust 字符串、单位写在标签里；EVM 交易显示 gas 三项与最大 gas 成本。`ApproveAgent.agentAddress` 由原生判定是否本机金库静默档 key——是则「本机交易 agent」，否则红色警示「授权外部设备代你交易」；`LinkStakingUser` 全长对端地址 + 按 `isFinalize` 写清方向 + 红色警示；`SendAsset` 到 system address 时标「转到自己的 HyperEVM 地址」（`PreviewNote::OwnHyperEvmDestination`）。

### 2. 覆盖范围（决策 Q2）

本地钱包（`local` custody）**全部**确认档 + EVM 交易档签名走原生面，本地钱包的 JS 确认面整条下线：`masterActionGate` 对带 `nativeConfirmation` 的签名器直通（按签名器能力判，不按 custody 判——没带原生面的本地签名器仍过 JS 门，失败关闭）。

Privy（`social`）与外部钱包（`external`）腿维持 RN 确认面：签名请求本就由 JS 送出（Privy TEE / 钱包 App），原生展示没有保护价值。这两条腿的 L-1 等价风险作为残余写进审计包。

### 3. 内容绑定 = 精确 digest；确认前交出整批完整 payload（决策 Q3 / Q14）

- typed data 绑 EIP-712 digest；EVM 交易绑完整 unsigned tx（nonce / gas 三项 / chainId 都在确认前定死）。gas 涨了 ⇒ 广播失败、重新确认，不自动重签。
- 开启交易：两签 payload 确认前一次构建（两个单调递增的 nonce、确认前时刻的 `agentName`、按刷新结果决定是否含 builderFee）。agent 撞号（`extraAgentAlreadyUsed`）⇒ 整批作废、换新 agent、重新亮原生面，**不在同一批内换内容**。
- HL typed data 不在 JS 自己拼：SDK「干跑」截取将要签的 typed data，原生签完后用同一组入参与同一 nonce 回放 exchange 调用，签名器只对 digest 完全相同的 typed data 交出预签名（`contexts/account/src/application/master-signing/presignedUserAction.ts`）。SDK 是唯一编码源，两次之间内容漂移即失败、不提交。

### 4. 删签名会话，改原子批签（决策 Q16）

- Rust 两段：`prepare_batch(signer, steps) -> PreparedBatch`（1–4 步，逐步过策略，任一步拒 ⇒ 整批拒、不产生句柄）与 `sign_batch(prepared, key_blob)`（只签 prepare 时算出的 digest，**没有能送进新内容的参数**）。句柄一次性（失败的尝试同样作废）、5 min TTL、二次核对地址与角色（`BatchConsumed` / `BatchExpired` / `SignerMismatch`）。
- 原生一次调用完成：`prepare_batch`（策略拒 ⇒ 不亮确认面，带类型的 `PolicyRejection` 回 JS）→ 渲染整批 → 一次 user presence → `sign_batch` → 整批签名同序交还。JS 按序广播，中途失败即停、余下签名丢弃。单签 = 一步的批；确认档只有这一个入口。
- 删除：`SigningSessionStore`（两端）、`openSigningSession` / `closeSigningSession`、`signTypedData` 的会话参数、壳上的 `signEvmTransaction`；Rust 单条 `preview_*` / `sign_evm_transaction` 撤出 UniFFI 导出，只留 `testing` 模块给策略矩阵与 viem 对拍。静默档 agent 单签（`signTypedData`）不变，确认档 key 走它一律 `ConfirmationRequired`。
- 结果：L-5 结构性消失（绑定从「类别」变为「digest」）；L-3 消失（不再有跨调用持有的 key）。
- **接受的残余**：已签的后续步骤在前一步广播失败时仍然有效。内容已钉死且用户刚在原生面上看过；有效期受 HL nonce 窗口（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets>）与 Rust 自定的 `validBefore` 约束。

### 5. CCTP 入金 = 意图级签名（决策 Q13）

- JS 只交意图：链、金额、`maxFee`，以及预读的发送者 nonce / gas / fee。Rust 在一次 prepare 内自生成 EIP-3009 `ReceiveWithAuthorization`（OS CSPRNG 取 bytes32 nonce；`validAfter` = 原生时钟 − 10 min、`validBefore` = + 30 min，窗口 ≤ `CCTP_AUTH_WINDOW_SECS` 2400 s），sign 时先签授权、再用这份签名组装 `batchDepositForBurnWithAuth` calldata（domain 19、mintRecipient = destinationCaller = forwarder、minFinality 1000、hookData 收款方 = 签名者），再签 tx。对外只返回 raw tx 与 tx hash，**授权签名不出原生**。
- 绑定的 digest 是授权 digest：外层交易除授权签名外在 prepare 时已全部定死，RFC 6979 确定性签名使整笔交易唯一确定。代价是确认面在签名前看不到 tx hash。
- JS 直接递入的 `ReceiveWithAuthorization`（任何 `USD Coin` domain 变体）与 `batchDepositForBurnWithAuth` 交易一律 `PolicyRejection::ReservedForIntent`。Legacy 路线单签仍走决策 3 的完整 tx。

### 6. 字段级策略（决策 Q4 / Q5 / Q7 / Q15）

| primaryType | 约束 |
|---|---|
| `ApproveBuilderFee` | `builder` = Sigla builder（`Network` 各一份常量，现两网同值 `0x1924…80e5`）；`maxFeeRate` 字符串精确 `"0.05%"`，其余（含 `"0"`、`"0.050%"`）一律拒；与 shared-kernel `BUILDER_CONFIG` 读源文件对拍。HL：`maxFeeRate` 为百分比字符串（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>），perps 上限 0.1%（<https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes>）。全仓只发这一组值，App 不做撤销 |
| `ApproveAgent` | `agentName` 匹配 `^sigla-mobile valid_until \d{13}$`，`valid_until` ∈ 原生时钟 + 180 天 ± 10 min（生产入口只读 Rust `SystemTime`，FFI 不开时钟参数）；`agentAddress` 不钉（桌面关联授权的是外部 agent），由原生面判定本机 / 外部并展示 |
| `Withdraw` / `SpotSend` | `destination` 过硬拦截清单：零地址、两网 Bridge2 / USDC / CCTP extension / MessageTransmitterV2 / forwarder / HyperEVM USDC / CoreDepositWallet、HyperCore system address、签名者本人；非 42 位 hex 或 checksum 错一并拒 |
| `SendAsset` | `fromSubAccount` = `""`；`destination` 为 system address 时要求 `sourceDex` = `destinationDex` = `"spot"`，原生标「转到自己的 HyperEVM 地址」；否则过硬拦截清单 |
| `SendToEvmWithData` | `token` = `"USDC"`、`addressEncoding` = `"hex"`、`destinationChainId` = 3（字段见 <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>；钉死值取自 funds 提现执行器实际发出的 payload，原生面标为 CCTP domain、非 EVM chainId，SIGLA-1501）、`gasLimit` = 200000、`data` = `"0x"`；`sourceDex` ∈ {`"spot"`, `""`}；`destinationRecipient` 过硬拦截清单 |
| `UserSetAbstraction` | `user` = 签名者；`abstraction` ∈ {`unifiedAccount`, `portfolioMargin`, `disabled`} |
| `LinkStakingUser` | `user`（对端）不钉；原生全长展示 + 方向 + 红色警示 |
| `TokenDelegate` / `CDeposit` / `CWithdraw` / `UsdClassTransfer` | 只展示、不钉：资金留在用户名下；validator 列表原生拿不到，JS 传入不可信 |
| `ReceiveWithAuthorization` | 只能由 Rust 在 CCTP 意图内部生成，JS 递入一律拒（决策 5） |
| `UsdSend` | 剪出放行表（Sigla 无调用点）⇒ `UnknownPrimaryType` |

ADR-0160 的目的地址硬拦截下沉到 Rust（清单比 JS 宽：两网合约合并一张表、system address 判定按 u64 index）；制裁名单检查需要联网，留在 JS。新增 `PolicyRejection`：`BuilderNotAllowed` / `DestinationBlocked` / `AgentNotAllowed` / `ReservedForIntent`。

策略拒签（决策 Q8）：不亮原生面，带类型的 `PolicyRejection` 回 JS；JS 映射为 `SigningPolicyRejectedError`（mobile-only 谓词 `isSigningPolicyRejected`，不扩 `WalletErrorKind` 闭合集），shared-kernel 列为 preDispatch，不会被误报为「结果未确认」。

### 7. 原生确认面文案：构建期 codegen，运行时不经 JS（决策 Q6，修订 ADR-0094）

- 单一源头 `apps/mobile/modules/sigla-key-vault/i18n/native-signing/<locale>.json`，locale 全集取自 `@sigla/i18n-locales`（ADR-0094 registry），codegen 为类型化 Swift / Kotlin 源码（`IOS/NativeSigningStrings.swift`、`AND/NativeSigningStrings.kt`），**生成物入库**，CI `pnpm --filter mobile native-strings:check` 拦「改了源头没重生成」。
- 不用 `.strings` / `strings.xml`：缺 key 时运行时静默回落（iOS 直接回显 key），Android library 资源还会被 app 同名资源覆盖。类型化构造器缺参即编译失败。
- 只有不可变成员、构造器 private、没有任何 bridge 方法能读写文案；源头 JSON 不进 metro bundle。文案不留占位符（原生不做插值）。动作 / 字段按 Rust 原文名查，表外返回 nil / null ⇒ 确认面失败关闭，不拿原文顶替。Rust `tests/native_strings.rs` 双向对拍「放行动作集合 = 文案目录动作集合」。
- **locale 取系统语言**（iOS `Locale.preferredLanguages`、Android `Resources.getSystem()`），不取 App 内语言：后者存在 JS 的 kv-store 里，在威胁面内。代价：App 内语言与系统语言不同时，确认面跟系统语言走。回落顺序：精确标签 → 语言-脚本 / 语言-地区（zh-Hant / HK / MO → zh-TW）→ 语言 → en-US。

## Considered Options

- **RN `Modal` 内嵌原生 view**（JS 面里挂一个原生渲染的字段块）：拒绝。宿主仍是 RN 层级，JS 能遮挡、裁切、叠加或替换周围文案，确认按钮也在 JS 手里——用户看到的仍可被 JS 塑形。
- **会话绑定 preview 哈希**（SIGLA-1492 原 AC：保留签名会话，改绑 preview 字段哈希）：拒绝。会话仍是「一次认证、多次调用」的形状，每一签都要在 JS 与原生之间重新对一次内容；preview 哈希绑定的是展示，不是签名 digest，两者之间还有一层编码可漂移；Android 仍要跨调用持有解包 key（L-3 不消失）。原子批签把「展示什么」与「签什么」压进同一次原生调用。
- **CCTP 模板绑定**（JS 先要授权签名、Rust 对第二签按模板校验内嵌签名与字段）：拒绝。第一签签名会出原生、经 JS 回传，两签之间仍是 JS 拼接；Rust 只能事后校验，无法限制授权的有效期与 nonce 来源。意图签名让授权在原生内部生成、使用、销毁。
- **保留签名会话**（只加字段策略）：拒绝。L-5 / L-3 不消失，且 JS 确认面仍在，L-1 不关闭。
- **Privy / 外部钱包腿也上原生面**：拒绝，见决策 2——签名请求由 JS 送出，原生展示挡不住被攻破的 JS 直接调 SDK。

## Consequences

- 本地钱包 master 签名只剩一个入口 `confirmAndSign`；JS 面上能影响的只有「要签什么 payload」，用户在原生面上看到的就是 Rust 将要签的内容，策略外内容一签不出。
- 审计包 L-1 / L-3 / L-5 关闭（L-1 改写为 Privy / 外部钱包腿的残余），L-4 改写为残余项（金额与清单外收款方、`TokenDelegate` validator、`SendAsset` token index）。
- 原生代码面变大：两端确认面、内容构建器（`ConfirmationContentBuilder`，两端手工对齐）、文案 codegen；审计范围随之扩到这些文件。
- 签名活路径仍须 iOS + Android **真机** testnet 全量跑通（含篡改证据）方可上生产（SIGLA-1506，与 SIGLA-1493 合并执行）。

## 落地补记（SIGLA-1499 ~ SIGLA-1504 偏差与残余）

实现期的偏差，以代码与各票证据 comment 为准：

1. **提现在分离账户补足时是两面、两次 user presence**（SIGLA-1504 模拟器 testnet 实测）：~~funds 提现执行计划里「`UsdClassTransfer` Spot→Perps 补足缺口」与「`SendToEvmWithData`」是两次独立的 user-signed 写，第二腿要等第一腿落地才发，各自是一个单步批。合成一批要改 funds 提现执行器，未做。~~ **已由 [SIGLA-1508](https://linear.app/forsigner/issue/SIGLA-1508) 关闭**：`WithdrawExecutor` 在本地钱包 `nativeConfirmation` 下确认前构建 `[UsdClassTransfer, Withdraw|SendToEvmWithData]`，一面批签、按序广播；模拟器 / testnet 活签 QA 仍属残余。
2. **CCTP 意图 `gasLimit` 定值 300 000**（SIGLA-1504）：授权签名在原生里生成，确认前没有可估的 calldata。Arbitrum One 抽样 11 笔 `batchDepositForBurnWithAuth` gasUsed ≈ 176k，取约 1.7 倍；实付按 gasUsed 计，不增加成本。
3. **策略拒签与 `BatchExpired` 的文案仍不细分**：`SigningPolicyRejectedError` 在开启交易、资金、staking、vault 转账四处有固定文案（16 语种），但不分拒因；账户模式切换与桌面关联授权仍是通用失败文案；确认面超时（`BatchExpired`）没有专门文案。
4. **防截屏 / `FLAG_SECURE` / 防覆盖（tapjacking）与锁定码只做了代码级或模拟器级验证**：iOS 模拟器的 `simctl` 截图读原始帧缓冲、绕过安全层，判不了 `SecureContainerView`；Android 模拟机上 `FLAG_SECURE` 实测截图全黑，但第三方悬浮窗对 `filterTouchesWhenObscured` / `PARTIALLY_OBSCURED` / `setHideOverlayWindows` 的实际拦截没有可信场景；生物识别锁定在两端模拟器上都会回落设备密码，`Lockout` 错误码触发不到。全部归 SIGLA-1506 真机。
5. **CCTP 意图的 tx hash 签名前不可见**（决策 5 的代价，见上）。
6. **两壳 `ConfirmationContentBuilder` 无跨语言对拍**：Swift 用 swiftc 独立跑了 25 条断言、Kotlin 用临时 JUnit 跑了 9 例，均未入 CI（仓内无 Swift 测试宿主、未新增 testImplementation 依赖）。
7. **`SendAsset` 到 system address 不核对 `token` 与地址编码的 token index**：原生拿不到可信 spotMeta。
8. **gas 标签只写 wei、不写币种**（Arbitrum 上 ETH、HyperEVM 上 HYPE），确认面同时展示 `chainId`。
9. **Android 生命周期与 JS adapter 的补充失败关闭**：Activity 5 s 内没认领请求（如后台启动被系统拦下）⇒ `ConfirmationUnavailable`；`configChanges` 全收，旋转 / 切深色模式不重建 Activity；报错顺序 = tier 校验 → `prepare_batch`（策略拒）→ API 30 门（SIGLA-1503）。原生 adapter 与 master 句柄两处校验「返回条数 = 批长」，不符整批作废；交易链端口改为 `readSenderState` / `estimateGas` / `broadcast` 三件（CCTP 意图要不经 estimateGas 读 nonce 与 fee，SIGLA-1504）。
10. **开启交易两签的 nonce 不连续**：实测相差 6 ms（父票原文写「连续两个 nonce」）。HL 规则是 nonce 须大于该签名者已存 100 个最高 nonce 中的最小值、未用过，且落在（T − 2 天, T + 1 天）窗口内（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets>），不要求连续，满足。
