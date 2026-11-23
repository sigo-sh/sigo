---
status: accepted
date: 2026-10-17
supersedes: []
amends:
  - 0046-mobile-order-signer-embedded-master-direct-sign-by-custody
  - 0058-mobile-external-wallet-reown-appkit-agent-delegation
  - 0126-mobile-third-party-dependency-admission-criteria-and-first-batch
superseded_by: []
amended_by:
  - 0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing
  - 0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived
  - 0183-mobile-cloud-backup-app-level-asymmetric-sealing
  - 0207-paired-phone-signer-and-phone-sign-requests
codified_in: []
---

# 0177. mobile 内置钱包技术路线：原生密钥金库 + 统一 agent 代签 + 资金入口硬门 + `contexts/wallet`

Date: 2026-10-17

## Status

Accepted。

- **Spec 落盘**：合成稿 [SIGLA-1476](https://linear.app/forsigner/issue/SIGLA-1476) 的「术语与文档」交付物——本文 + [`contexts/wallet/CONTEXT.md`](../../contexts/wallet/CONTEXT.md) + [`contexts/account/CONTEXT.md`](../../contexts/account/CONTEXT.md) 改写 + [`CONTEXT-MAP.md`](../../CONTEXT-MAP.md) `wallet → account`——首落于 [SIGLA-1477](https://linear.app/forsigner/issue/SIGLA-1477)；本文件的「相对 SIGLA-1476」节是 Spec 票相对 develop 现状的偏差索引（不重写已上线代码去迁就 2026-10 草稿）。
- **实现**：SIGLA-1478 ~ SIGLA-1490 及后续钱包票已推进；决策条文仍以本文为准，被后继 ADR 部分取代处就地标注。

**部分 superseded by [ADR-0178](0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md)**（2026-10-18，本地钱包原生 WYSIWYS 确认面 + 原子批签 + 字段级策略）：落地补记 SIGLA-1482 §3、SIGLA-1484 §1–§3（对本地钱包）、SIGLA-1490 §4，以及 SIGLA-1478 §1–§2 的 CCTP 两签放行形状与决策 3 表中的 `usdSend`。各处已就地标注；其余条款不变。

**部分 superseded by [ADR-0182](0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived.md)**（2026-10-20，mobile 只支持内置钱包）：决策 4 来源 × 签名身份表、决策 6「`AccountSource` 六元」。**部分 superseded by [ADR-0183](0183-mobile-cloud-backup-app-level-asymmetric-sealing.md)**（2026-10-20，云备份非对称封装）：决策 5 的「创建流程强制进备份」与云备份信封格式。

**部分 superseded by [ADR-0207](0207-paired-phone-signer-and-phone-sign-requests.md)**（配对手机签名器）：后果里的 `SessionWallet.custody` 值域 `social | local | external` → `local | phone`（`social` / `external` 退役）。

来源：wayfinder map [SIGLA-1456](https://linear.app/forsigner/issue/SIGLA-1456) 的 16 张子票决议，合成 spec [SIGLA-1476](https://linear.app/forsigner/issue/SIGLA-1476)。决议明细以各票 resolution comment 为准，本文只收「为什么」与不可再议的条文。

Supersede（均为**部分** supersede，其余条款不变）：

- [ADR-0046](0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md) **§2**「mobile 本期 = Privy embedded only → master 直签」——改为 Privy 腿同样派本机 agent 代签交易 action（本文决策 4）。§1 表里「enclave/embedded → master 直签」那一行随之失效；**§3 `TradingSigner` seam 保留**，正是本文换 agent 来源不改下游的前提。
- [ADR-0058](0058-mobile-external-wallet-reown-appkit-agent-delegation.md) **§3**「agent 托管：本地 key 存 expo-secure-store + `agentOverride` 注入」与 **§4**「单一活跃身份」的剩余部分（ADR-0173 已取代其多账户半句）——agent 改住密钥金库静默档、经 `AgentSource` 正门注入；「哪条腿活着」改由账户来源（`AccountSource`）裁决（本文决策 4）。Reown AppKit 选型（§1）与 agent 一次批准长期复用（§5）不变。

Supersede（部分）[ADR-0126](0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md) 决策 2 的登记表 schema：扩 `ecosystem` / `status` / `version` 三个字段，判据 3 收窄到 npm 条目（见决策 7）。判据本身、三态与「不许加豁免既存白名单」不变——非 npm 条目不是豁免，它们本就不在 `package.json` 的评价域内。

延续：ADR-0013（agent = 我们本地控制的那把 key，链上 `extraAgents` 只当存活 oracle）· ADR-0045（角色纯度）· ADR-0055（AuthSession 唯一真聚合）· ADR-0102（四桶判据）· ADR-0126（准入判据）· ADR-0173（已保存账户）。

## 背景

mobile 今天只有 Privy 社交登录与外部钱包两条进入方式。要补齐：手机上新建 / 导入 / 备份自托管钱包、扫码关联桌面钱包、观察地址。三条约束把技术路线逼成本文的形状：

1. **上线前必须过第三方安全审计**（map 已拍板）。若私钥进 JS（Hermes heap 可被 dump、npm 供应链可投毒），审计面 = 整个 JS bundle。
2. **硬件不帮忙**：Secure Enclave / Android Keystore / StrongBox 都不支持 secp256k1（只有 P-256），签名私钥必然以明文进普通内存；硬件只能包一层 AES wrapping key（[`docs/research/expo-key-storage-and-signing.md`](../research/expo-key-storage-and-signing.md)）。问题于是变成「明文落在哪个进程空间、谁能把它要出来」。
3. **HL 协议事实**：零资产地址的一切 `/exchange` action（含 `approveAgent`）都被拒，必须先 ≥5 USDC 到账；新钱包无源链 gas，第一步只能是「展示收款地址」（[`docs/research/hl-fresh-address-to-tradable.md`](../research/hl-fresh-address-to-tradable.md)，引证 <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets>）。

开源对照（[`docs/research/mobile-wallet-key-layer-comparison.md`](../research/mobile-wallet-key-layer-comparison.md)）：Uniswap / Rainbow / Safe / Valora / MetaMask 五家里只有 Uniswap 把私钥与签名留在原生（Rust FFI），但它 JS 算 digest 让原生盲签、Keychain 无 ACL、生物识别是 JS 布尔门；其余四家签名全在 JS。

## 决策

### 1. 私钥层 = 原生密钥金库（Key Vault），不走「JS 先行再迁」（N vs J）

助记词与私钥的生成、导入、BIP-39 seed、BIP-32 派生、EIP-712 编码、EIP-1559 交易编码、secp256k1 签名、导出展示、销毁**全部在原生侧**；JS 只拿地址、签名、布尔与不透明句柄。

- 否决纯 JS（viem + `react-native-keychain`）：审计面 = 整个 bundle，且 `react-native-keychain` 10.0 自 2025-03 无发版（ADR-0126 判据④ 黄）。
- 否决「阶段 A 先 JS、阶段 B 再原生」：阶段 A 的代码在 B 落地时全部作废，而审计门在上线前，A 永远上不了线。
- 构建链可行性已实测：[`docs/spikes/key-vault-rust-expo-module/FINDINGS.md`](../spikes/key-vault-rust-expo-module/FINDINGS.md)（iOS / Android 模拟器端到端，原生签名与 viem 逐字节一致）。EAS 云端 5 个不确定点（FINDINGS §7）归实现票 SIGLA-1479。

### 2. 单一 Rust 核心 + 薄 Swift / Kotlin 壳，包成 Expo Module

- 密码学只写**一份** Rust：`k256`（secp256k1 + recid）· `bip39` / bip32 派生 · `alloy`（EIP-712、EIP-1559）· `argon2` + AEAD（云备份信封）· `zeroize`。经 **UniFFI** 出 Swift / Kotlin 绑定，Kotlin 侧运行时依赖 JNA。
- 理由：两套手写 Swift / Kotlin 必然漂移（Uniswap 两端 Argon2 参数不一致、备份互不兼容是现成反例）；`Data` / `ByteArray` 不保证清零，Rust 能；审计只审一份密码学。
- Swift / Kotlin 壳只做 Keychain / Keystore 读写与 ACL、生物识别 prompt、原生 view、错误映射。模块形态 = Expo Module（`expo-modules-core`），落 `apps/mobile/modules/sigla-key-vault/`。
- **源码构建、不提交二进制**：EAS 经 `eas-build-pre-install` 装 Rust toolchain + `cargo-ndk`。可复现、可审计。

### 3. 原生收 typed data / 完整交易，自己哈希；签名策略三档、原生内置、JS 不可扩展

- `signTypedData` 原样收 EIP-712 typed data、`signEvmTransaction` 收完整交易，**原生编码并哈希**。JS 永不传 32 字节 digest——否决 Uniswap「JS hash、原生盲签」形状，那等于 JS 被攻破即可让原生签任意 digest。（ADR-0178 起确认档与 EVM 交易档的入口统一为 `confirmAndSign(address, steps)`，`signEvmTransaction` 已删；「收完整结构、原生自己哈希」不变。）
- 三档策略（同一把 key 永不跨档，ADR-0045 角色纯度在原生层再钉一次）。档名用 wallet 的中性词汇（`SigningTier`：`confirmed` / `silent` / `evmTransaction`）；括号里是 account 侧的 HL 语义对应，wallet 不知道后者：

| 档 | 范围 | 门 |
|---|---|---|
| 确认档（master） | `HyperliquidSignTransaction:*` 系 user-signed action（`approveAgent` / `approveBuilderFee` / `usdSend` / `withdraw3` …） | 每次 user presence（生物识别或设备密码，无缓存）+ 原生确认面展示解码字段 |
| 静默档（agent） | `primaryType === "Agent"`（HL L1 phantom-agent 签名） | 静默，仅限标记为 agent 的 key |
| EVM 交易档 | 确认档 + 白名单：Arbitrum One / Sepolia、HyperEVM mainnet / testnet × USDC `transfer` 到 Bridge2 · 精确额度 `approve` 给 CCTP TokenMessenger · `depositForBurn` · Core system address ERC-20 transfer | 同确认档，calldata 解码进确认面 |

- 未知 domain / primaryType / `to` / selector、无限额 approve 一律拒签，不留通配。内置钱包因此**不可能**变成通用 EVM 钱包。

### 4. 统一签名模型：所有来源的交易 action 由本机 agent 代签，master 只签 user-signed action

- 交易 action（下单 / 撤单 / 杠杆 / 保证金 / TWAP）→ 本机 agent（密钥金库静默档）；user-signed action → 该来源的 master 签名器（本地钱包 = 确认档），**一律先过本机原生确认面 + user presence**，Privy TEE 也不例外。
- 来源 × 签名身份：

| 账户来源 | master 签名器 | agent |
|---|---|---|
| `social`（Privy） | Privy TEE（前置本机确认面） | 密钥金库 |
| `localSeed` / `importedKey` | 密钥金库确认档 | 密钥金库静默档 |
| `linkedDesktop` | 无（master 永远在桌面） | 密钥金库（桌面 master 批的那把） |
| `external`（Reown AppKit） | 外部钱包弹窗 | 密钥金库 |
| `watch` | 无 | 无 |

- **为什么推翻 ADR-0046 §2**：0046 的论据是「Privy enclave 已解决 master 泄露，再造一把本地 agent 是给已解决的问题造新风险」，前提是「本机没有安全密钥层」。密钥金库落地后前提消失；且 master 档每签要 user presence，若 master 直签下单 = 每单一次 Face ID，交易不可用——agent 代签是与决策 3 唯一自洽的解。附带收益：`TradingSigner.agentWallet` 在 mobile 恒为金库 agent，四种来源下游零分支；社交托管服务将来可替换（Privy → Turnkey 只换 master 签名器，[`docs/research/embedded-wallet-provider-comparison.md`](../research/embedded-wallet-provider-comparison.md)）。
- agent key **随机生成、不从 seed 派生、不备份**：派生会让恢复出同一 agent 地址，撞 HL「agent 地址禁复用、prune 后旧签名可重放」（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#api-wallet-pruning>）。每 (master, network, 设备) 一把 named `sigla-mobile`、`valid_until` 180 天、到期前 7 天翻 `NeedsApproval`；重新授权永远换新地址。named agent 名额 testnet 实测未强制 3 把（[`docs/spikes/hl-named-agent-fourth-approve/FINDINGS.md`](../spikes/hl-named-agent-fourth-approve/FINDINGS.md)），设计仍按「3 把就满」最坏假设。
- 退役：`agentOverride` 旁路、`embeddedToSessionWallet` 直签路径、`agentKeyStore`（expo-secure-store）、`encryptedLocalWalletSource` 的「每签解密进 JS」路径。

### 5. 资金入口硬门：未备份不展示收款地址

- 本地钱包（`localSeed` / `importedKey`）备份状态机 `unbacked → manualVerified | cloudBacked → fullyBacked`，`isBackedUp = state ≠ unbacked`。**未备份不展示收款地址与入金路径**；创建流程强制进备份，「稍后」只解锁浏览。
- 理由：HL 新钱包第一步必是收款（背景 3），风险出现的那一刻备份必须已存在。催办只在这一处做硬门，其余（只有一条备份腿）软提示。
- 手抄 + 3 词校验为基线；加密云备份为加法（iCloud ubiquity container / Drive `appDataFolder`），加密在 Rust：Argon2id t=3 / m=128 MiB / p=4 + AEAD 自描述信封，密码 ≥12 + zxcvbn ≥3、不落盘。Passkey PRF 不进 v1（[`docs/research/passkey-prf-react-native.md`](../research/passkey-prf-react-native.md)：iOS ≤17 不可用、PRF 输出过 JS），将来最多作并行第三腿，不单独满足本硬门。
- Enable Trading 顺序硬门：≥5 USDC 到账后才允许 `approveAgent` + `approveBuilderFee` 两签。

### 6. 新开 `contexts/wallet`（本地钱包），作 `contexts/account` 的上游 Supplier

- `contexts/wallet` 拥有：本地钱包聚合（`kind: seed | importedKey`、`vaultId` = index-0 地址、派生索引集、备份状态机）、`KeyVault` / `LocalWalletRepository` / `DeviceSecurityPolicy` 三个 port、云备份信封格式、签名策略档词汇、备份 / 恢复 / 派生 / 导出 application 命令。**不知道 HL、不知道 agent 语义**——agent key 对它只是「静默档的一把随机 key」。
- `contexts/account` 保留：`AccountSource` 与能力谓词（本文原定六元；**后继** ADR-0182 收成 mobile 三元）、`SessionWallet.custody`（本文原定 `social | local | external`；**后继** ADR-0207 收成 `local | phone`）、AuthSession、agent 授权与续期、已保存账户与切换；新增 `MasterSignerProvider` port 消费 wallet 发布的签名器。（`linkedDesktop` 确认存活随 ADR-0182 删除。）
- 判据（ADR-0102 四桶）：这些不变量与 HL 授权零耦合；塞进 account 会让它膨胀成上帝 context；**审计包 = `contexts/wallet` + 原生模块**，可圈定，不含 AuthSession。它拥有领域不变量（备份硬门、跨档禁令），故进 `contexts/` 不进 `packages/`。
- 依赖方向 `apps/mobile → account → wallet → shared-kernel`；wallet 不依赖任何 context。只开 `.` 门（headless）；`/testing` 门按需开放 fake `KeyVault`（SIGLA-1480）。原生模块是 wallet 的 infrastructure adapter，住 `apps/mobile`、由壳注入。
- `apps/server` 不参与（ADR-0083：server 永不是金融状态权威源，这里连密钥都不经过它）。

### 7. 第三方依赖登记（ADR-0126 判据⑥ 第③态）

`uniffi` / `k256` / `alloy` / `argon2` / `cargo-ndk` / JNA 均不在 Expo 矩阵内（③态）。预留条目登记在 [`apps/mobile/dependency-admissions.jsonc`](../../apps/mobile/dependency-admissions.jsonc)，状态 `reserved`；判据 ①②④ 的独立举证与复核触发条件由 SIGLA-1490 补全。它们是 cargo / gradle 生态、不进 `package.json`——登记表因此带 `ecosystem` 字段，SIGLA-627 的 `expo-matrix-guard` 判据 3（「表内包必须仍在 `package.json`」）只适用于 `ecosystem: "npm"`。

## Considered Options

- **私钥进 JS（viem 签，Keychain 存）**：拒绝，见决策 1。
- **两套手写 Swift / Kotlin 密码学**：拒绝，见决策 2。
- **复用 Uniswap 预编译 `ethers-rs-mobile`**：拒绝——依赖 `ethers-signers` 0.13（已停更），且是「原生盲签 digest」形状。只借其 FFI 结构。
- **Privy 腿继续 master 直签（保留 ADR-0046 §2）**：拒绝，见决策 4。两条腿两套模型正是要消的分叉。
- **agent 从 seed 派生（恢复即复原）**：拒绝，撞 HL agent 地址禁复用。
- **密钥材料 port 放 `contexts/account`**（SIGLA-1462 D7 原案）：to-spec 阶段改判，见决策 6。
- **未备份只软提示**：拒绝，资金会先于备份进入钱包。
- **Passkey PRF 替换密码腿**：v1 拒绝，见决策 5。

## Consequences

- mobile 只剩一个密钥层、一份审计面：Rust 核心 + 两层薄壳 + `contexts/wallet`。
- 新增原生构建依赖：Rust toolchain（≥1.85）、`cargo-ndk`、UniFFI bindgen；EAS 每平台多 4–6 min 冷编（未云端实测，FINDINGS §7）。
- 每个可交易来源首次都要 Enable Trading 两签（Privy 用户新增一次 `approveAgent`）；换机 / 重装 / 云恢复后 agent 一律重新授权（builder fee 不用）。（**后继**：ADR-0182 删掉 mobile 社交 / 外部 / 关联桌面后，本机可交易来源只剩本地钱包；「Privy 用户多一次 approveAgent」不再适用于 mobile。）
- 卸载重装 = 新设备：首启检测沙箱安装标记缺失即清空本 App 全部 Keychain 条目。
- `SessionWallet.custody` 值域最初改 `social | local | external`、删 `walletIndex`，lint 闸 `wallet-custody` 值域同步（SIGLA-1481 / SIGLA-1489）；**后继** ADR-0207 收成 `local | phone`，`social` / `external` 退役。
- 签名活路径（新建 → 备份 → 收款 → 桥入 → 两签 → 下单 → 提现）testnet 跑通 + 第三方审计通过方可上 mainnet（CLAUDE.md 铁律；SIGLA-1490）。
- 未决（map Not yet specified）：审计流程与审计包具体内容、App Store / Play 自托管钱包类目审核风险。（审计包目录已由 SIGLA-1490 落下，见落地补记。）

## 相对 SIGLA-1476（2026-10 合成稿）的偏差

合成稿是可拆实现票的决议坍缩；**以 develop 上已落地的 ADR / CONTEXT / 代码为准**，不回改工作实现去迁就草稿。下列是 Spec 条文与现状不一致、且必须写进 Spec 落盘合同的点（落地补记里已写过的实现取舍仍以各补记为准，这里只做索引 + 产品域后继否决）：

| Spec（SIGLA-1476） | develop 现状 | 出处 |
|---|---|---|
| `AccountSource` **六元**（`social` / `localSeed` / `importedKey` / `linkedDesktop` / `external` / `watch`） | mobile **三元**：`localSeed` / `importedKey` / `watch`；社交 / 外部 / 关联桌面**彻底删除** | [ADR-0182](0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived.md) 决策 1 |
| `WalletCustody` = `social \| local \| external`；「主钱包离线」只对 `external` | custody = `local \| phone`；`social` / `external` 退役；mobile 无「主钱包离线」概念（观察账户是永久无 master，不是离线） | [ADR-0207](0207-paired-phone-signer-and-phone-sign-requests.md)；account CONTEXT「钱包托管形态」 |
| 已保存账户上限 **10** | 总上限 **50**，每粒助记词仍最多 10 个派生 | ADR-0181 决策 7 / `SAVED_ACCOUNT_LIMIT` |
| 云备份 = 对称 Argon2id + AEAD 信封、按钱包；密码 **≥12** + zxcvbn ≥3 | App 级开关 + **非对称**封装（X25519/HPKE + Ed25519）；密码 **≥9** + zxcvbn ≥3 | [ADR-0183](0183-mobile-cloud-backup-app-level-asymmetric-sealing.md)；wallet CONTEXT「备份密码」 |
| 确认档 / EVM 交易档走 `signTypedData` + `signEvmTransaction`；JS 批次 / 签名会话 | 本地钱包唯一入口 `confirmAndSign` 原子批签；CCTP 走原生「入金意图」；签名会话删除 | [ADR-0178](0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md) |
| EVM 白名单含 TokenMessenger `approve` + `depositForBurn` + Core system address ERC-20 transfer | 按 funds 实发形状：CCTP extension / 不放 Core ERC-20 transfer 通配；意图步骤后授权签名不出原生 | 本文落地补记 SIGLA-1478；ADR-0178 决策 5 |
| Android 确认档 = 认证绑定 AES wrapping key | Keystore **RSA-2048 OAEP** 混合加密（写零弹窗、读每次一弹） | 本文落地补记 SIGLA-1479 §1 |
| ADR-0126 准入：`uniffi` / `k256` / `alloy` / `argon2` / `cargo-ndk` / JNA | 已全部 `admitted`，登记在 `apps/mobile/dependency-admissions.jsonc`，闸 `scripts/native-dependency-admissions.mjs` | 本文决策 7 + 落地补记 SIGLA-1490 §1 |

**仍成立、未被后继推翻的 Spec 硬核**（本文决策 1–3、5 资金硬门、6 context 切分）：N vs J（私钥永不进 JS）、单一 Rust 核心、typed data / 完整交易由原生自己哈希（永不收 digest）、统一 agent 代签交易 action、未备份不展示收款地址、`contexts/wallet` 作 account 上游 Supplier、依赖方向 `apps/mobile → account → wallet → shared-kernel`。

## 落地补记（SIGLA-1478，Rust 核心）

决策 3 的策略表在实现时按 `contexts/funds` 实际发出的签名形状落地，与上文表格有三处出入，以代码（`apps/mobile/modules/sigla-key-vault/rust/src/policy/`）为准：

> **已被 ADR-0178 部分取代**：§1 的 `ReceiveWithAuthorization` 与 §2 的 `batchDepositForBurnWithAuth` 不再接受 JS 递入（`ReservedForIntent`），只能由原生 CCTP 意图步骤生成（ADR-0178 决策 5）；`UsdSend` 剪出放行表，HL user-signed action 增字段级约束（决策 6）。

1. **确认档多一类 typed data**：`USD Coin` v2 × `ReceiveWithAuthorization`（EIP-3009）。funds 的 CCTP 入金走 Circle self-submitted extension：先签这份授权、再发 `batchDepositForBurnWithAuth`，不走「approve 给 TokenMessenger + `depositForBurn`」。授权钉死 `from` = 签名者、`to` = 本网 CCTP extension、`verifyingContract` = 本网 Circle USDC。
2. **EVM 交易档白名单**（每条钉死 `to`）：Arbitrum 的 `USDC.transfer(Bridge2)`、CCTP extension 的 `batchDepositForBurnWithAuth`（两笔 amount 相等、mintRecipient / destinationCaller = forwarder、hookData 收款方 = 签名者）；HyperEVM 的 `USDC.approve(CoreDepositWallet, 有限额度)`、`CoreDepositWallet.deposit`、原生 HYPE → `0x2222…2222`。票面的「TokenMessenger approve」规则不放（funds 从不发，放了只扩大可签面）。
3. **「Core system address ERC-20 transfer」不放行**：原生侧不知道合约 ↔ token index 的对应（spotMeta 是运行时数据），放行只能是「任意合约 + 收款方形状」的通配，违反「不留通配」。入金四条路线不经过它；真要支持某个 spot token，在 `registry.rs` 逐条登记后再加规则、过审计。

另：确认档 user-signed action 的放行清单是 Sigla 实际会发的 13 个 primaryType（不含 `ConvertToMultiSigUser` 等交出控制权的 action）；EVM 交易另限 `gasLimit` ≤ 1,000,000，gas 三项与最大 gas 成本进确认面；approve 的「精确额度」落为「有限额度（≤ 2^64−1）+ 额度原样上确认面」，单笔交易内无法证明它等于下一笔 deposit。

## 落地补记（SIGLA-1479，原生壳 + 构建链）

存储与 ACL 在实现时有下列取舍，以代码（`apps/mobile/modules/sigla-key-vault/{ios,android}`）为准，实测见 [FINDINGS §10](../spikes/key-vault-rust-expo-module/FINDINGS.md)：

1. **Android 确认档用 Keystore RSA-2048 OAEP 混合加密，不用认证绑定的 AES key**：每条密文用随机 AES-256-GCM DEK 加密、DEK 由 Keystore RSA 公钥包裹；私钥 `setUserAuthenticationParameters(0, BIOMETRIC_STRONG | DEVICE_CREDENTIAL)` + `setInvalidatedByBiometricEnrollment(false)` + `setUnlockedDeviceRequired(true)`，解包经 BiometricPrompt + `CryptoObject`。理由：认证绑定的对称 key 连**加密**都要认证，建一个钱包（seed + index-0 key）就要弹两次、派生账户也要两次；公钥加密不受认证约束 ⇒ 写零弹窗、读每次一弹，与 iOS `.userPresence` 逐条同语义。静默档仍是 AES-256-GCM wrapping key（不要求认证）。OAEP 主摘要 SHA-256、MGF1 SHA-1（Keystore 在 API 34 前只支持 MGF1-SHA1）。
2. **Android 最低 API 30**：确认档的 `setUserAuthenticationParameters` 与 BiometricPrompt 的 `DEVICE_CREDENTIAL + CryptoObject` 都是 API 30 起；更低版本创建 / 导入返回 `ERR_VAULT_DEVICE_UNSUPPORTED`（App 本身仍 minSdk 24，只是不能建本地钱包）。生物识别走框架 `android.hardware.biometrics.BiometricPrompt`，**不引 `androidx.biometric`**（零新增 gradle 依赖）。
3. **Android 关锁屏 = 整库作废**，与 iOS `WhenPasscodeSetThisDeviceOnly`（关密码即系统删条目）对齐：Android 只作废认证绑定 key、密文文件会残留成僵尸条目，故每次访问前检查——设备已无锁屏，或确认档包裹 key 已被永久作废 ⇒ 清空两把 Keystore key 与全部密文。
4. **iOS 确认档读取前显式 `LAContext.evaluatePolicy(.deviceOwnerAuthentication)`，再把同一个已认证 context 交给 Keychain**：真机上条目 ACL 由 Secure Enclave 强制；模拟器不强制 Keychain ACL（实测零弹窗），显式这一步让认证面两种环境一致。设备安全门 fail-closed：`canEvaluatePolicy(.deviceOwnerAuthentication)` 任何失败都按「无锁屏」拒绝。
5. **删除确认档 key / seed 要 user presence**：不可逆毁钥动作，JS 被攻破也不能静默删掉未备份的 seed；静默档 key 可重生成，删除不弹。
6. **软件级密钥保护只在 Debug 包 + 模拟器 / 模拟机放行**（自检页要跑）：该豁免上报 `software`（设置页显示软件级 / 降级，不写 unavailable）；非豁免的软件级上报 `softwareRefused` 并拒建。Release 包恒拒。iOS 真机报 `tee`（Keychain 数据保护密钥由 SEP 守），Android 读真实包裹 key 的 `KeyInfo`。（SIGLA-1512 把「物理软件级」与「构建拒建」拆成两档，避免 Debug 模拟机可签却显示不可用。）
7. **无锁屏的设备连静默档 key 也建不了**（iOS 全部条目 `WhenPasscodeSetThisDeviceOnly`，Android 同门）。这意味着无锁屏手机上任何来源（含 Privy 社交登录）都无法启用本机 agent 交易——签名模型切换票（决策 4）要在 UI 上给出「先设锁屏」引导。
8. **导入走原生句柄**：助记词 / 私钥由原生输入 view 收进原生暂存（单次、5 分钟过期），JS 只拿句柄调 `importMnemonic` / `importPrivateKey`；Debug 包另有 `debugStageSecretInput` 注入公开测试向量（iOS Release 不编入，Android Release 运行时拒绝）。
9. **构建链**：podspec 在 `pod install` 求值期按源码指纹调 `build-ios.sh`，gradle `buildRustCore` 挂 `preBuild`；工具链钉 `rust-toolchain.toml`；EAS `eas-build-pre-install` 只装工具链（每次现装，不走 `cache.paths`——EAS 的 cache 恢复晚于该钩子，实测反而冲突），编译由上面两处在原有步骤里触发。

## 落地补记（SIGLA-1482，签名模型切换）

决策 4 在实现时的落点与取舍，以代码为准：

1. **确认门挂在 master 句柄的 provider 上，不挂在命令上**（`contexts/account/src/application/master-signing/masterActionGate.ts`）：AuthSession 装上 `masterConfirmation` 后，快照里发布的 `masterWallet` 是包了门的句柄，`eth_signTypedData_v4` / `personal_sign` / `eth_sendTransaction` 先亮 `pendingMasterAction`（解码字段见 `domain/master-signing/masterActionPreview.ts`），确认面按 `id` 回话才放行。AuthSession 自己的两签与下游（funds 提现 / 转账、staking、vaults、通知签名）走同一个句柄，谁发起 master 签名都绕不过去。web 不装门，行为不变。
2. **确认之后的 user presence 按签名器是否自证在场分流**（`walletCapabilities.signerProvesPresence`）：`social`（Privy TEE）再过一次本机认证（原生模块新增 `confirmUserPresence`，与确认档读同一套 LAContext / BiometricPrompt 与错误映射）；`local` 由金库确认档 ACL 自己弹认证，`external` 由钱包 App 批准，都不弹第二次。拒绝 / 取消一律 viem `UserRejectedRequestError`（4001），`classifyWalletError` 归 userRejected。
3. **（本地钱包部分已被 ADR-0178 决策 1–2 取代：本地钱包改原生整屏确认面，Privy / 外部钱包腿仍是本条）确认面是 RN `Modal`，不是金库原生 view**：SheetHost 单槽，确认面要叠在发起动作的 sheet 之上。字段由 JS 解码，JS 被攻破时可以谎报——真正的 WYSIWYS（原生渲染 Rust `preview_*` 字段、本地钱包确认档签名前展示）留给 SIGLA-1490 审计前补齐；Privy / 外部钱包腿本就只能由 JS 解码。
4. **agent 源 = 持久化 agent 源 + 金库静默档托管**：`infrastructure/agent-keys/persistedAgentSource.ts` 收编原外部腿的选取 / 对账 / 摘除 / 替换状态机，托管经 `AgentKeyCustody` 注入——web 外部腿仍是 WebCrypto + IndexedDB（`encryptedLocalWalletSource` 留作 web 托管实现；本决策退役的是 mobile 的「每签解密进 JS」，mobile 从未走它），mobile 一律 `vaultAgentKeyCustody`：槽位索引（本机 KV，键 `sigla.agentKey.<network>.<master>`，只存地址）→ 金库静默档 key。索引落盘失败即删掉新 key、整次 Enable Trading 失败；索引指向的 key 不在金库即视为没有。
5. **续期一律换新地址**：金库源开 `freshKeyOnRenewal`——链上认过、但进入到期前 7 天窗口的 key 不再被选，Enable Trading 走 `provisionAgent` 换新 key 并销毁旧 key（同名 `sigla-mobile` 在链上顶替旧那把）。AuthSession 跨过 GRACE 边界时同时重算选取。web 外部腿默认关，续期仍重批同一把（行为不变）。
6. **named agent 按设备分名**：AuthSession 新增 `agentName` 依赖，mobile 传 `sigla-mobile`、web 缺省 `sigla-agent`——HL 同名重授权会顶替上一把，同名会让 web 与手机互相踢掉对方的 agent。
7. **退役**：`AuthSessionInputs.agentOverride` / `rotateAgentOverride` 与 AuthSession 里对应的轮换分支、`ChainReadinessInputs.requiresAgentApproval`（master 直签专用）、`TradingSigner` 的 `nextNonce` 注入与 `useTradingSigner` 的 master==agent 分支、mobile `agentKeyStore`（expo-secure-store 明文）、`buildAuthInputs`、`embeddedToSessionWallet`（改名 `privyToSessionWallet`，custody `social`，只作社交账户的 master 签名器）。旧明文 agent key 不迁移（金库没有「导入静默档 key」的口，也不该有）：冷启与移除账户时按 `sigla.agentKey.*` 键扫删，存量账户重批一次。
8. **设备无锁屏**：金库拒建静默档 key ⇒ Enable Trading 报 `isDeviceWithoutPasscode`，mobile 引导「先设锁屏密码」（决策 7 的 UI 引导）。


## 落地补记（SIGLA-1484，到账桥入 + 一面确认多签）

决策 4「每签先过确认面 + user presence」与产品要求「到账一次确认即桥入」「一次点击连签两道授权」冲突（testnet 入金走 CCTP = EIP-3009 授权 + 桥 tx 两签）。落点以代码为准：

> **已被 ADR-0178 部分取代**：本地钱包的 §1 批次改为原生原子批签（ADR-0178 决策 3–4），§2 签名会话整条删除，§3「签后现填 nonce / gas」改为确认前定死，CCTP 改为原生意图签名（决策 5）。§1 的 JS 批次只剩 Privy / 外部钱包腿在用；§4 不变。

1. **master 批次**（`contexts/account/src/domain/master-signing/masterBatch.ts` + `masterActionGate.wrapBatch` / `withMasterBatch`）：一件事的多签声明成计划（用途 + 按序步骤，步骤只认签名类别），首签亮一面列整批，user presence 只过一次，后续步骤 120 s 内按序直通；计划外 / 不按序 / 超时 / 出错即结束这一批、回到逐签；入金 mutation 落定即 `endMasterBatch` 收回残留窗口。字段约束仍只在原生策略。决策 4 的不变量收窄为「每**批**先过确认面 + user presence」，批次之外仍逐签。
2. **金库签名会话**（`KeyVault.openSigningSession(address, steps)` / `closeSigningSession`，签名可带会话 id）：一次认证换同一把确认档 key 按序签完 ≤4 步、2 分钟（到点原生主动收回）。会话在原生侧**绑定步骤**（typed data 的 primaryType / EVM 交易），不按序即整段作废——计划只在 JS 侧校验的话，被攻破的 JS 可拿这段认证签批次外的 master 动作（如提现）。iOS 持已认证 `LAContext`（交 `kSecUseAuthenticationContext` 复用，不持 key）；Android master key 是每次解包都要 CryptoObject 认证的 `setUserAuthenticationParameters(0, …)`，没有可复用凭据，故会话持一次解包出的 key blob、到期 / 用尽 / 关闭即清零——比 iOS 多一段 ≤2 分钟的内存驻留，交 SIGLA-1490 审计裁定。真机上 `LAContext` 复用是否被 Secure Enclave 接受归 SIGLA-1490 实测（模拟器不强制 Keychain ACL）。
3. **金库 master 补 `eth_sendTransaction`**（`vaultSessionWallet` + `createViemVaultTransactionGateway`）：读链补 nonce / gas（+20%）/ EIP-1559 fee → 金库按 EVM 交易档白名单签 → 广播。白名单外交易原生拒签，回归用例在 `rust/tests/policy_matrix.rs`（SIGLA-1478 已立）。
4. **到账桥入不再自动发**：mobile Deposit 屏改用壳内 `useArrivalBridge`（funds 零改动，只组合其已发布的余额读 / `useDeposit` / 报价与 gas 纯函数）——到账亮「存入」，用户点按才发，确认面一次覆盖整批；确认面 / 系统认证上取消回到「存入」而非报错。社交与本地钱包同一路径；手动签（外部钱包）的入金也套同一批次计划。funds 的 `useEmbeddedAutoDeposit` 仍是 web 的自动桥，不动。

## 落地补记（SIGLA-1490，testnet QA + 审计包 + 依赖准入）

审计包落 [`docs/security/mobile-wallet-audit-pack/`](../security/mobile-wallet-audit-pack/README.md)（User Story 61）。实现期的四项裁定：

1. **决策 7 的登记表全部 `admitted`**：20 条非 npm 条目逐条按 ADR-0126 判据 ①～⑤ 举证（`evidence` 字段），由新闸 `scripts/native-dependency-admissions.mjs`（挂 `pnpm arch:audit`）守构建清单 ↔ 登记表双向一致、版本线与 `Cargo.lock` 根包实际解析版本一致、进构建清单即必须 `admitted`。npm × Expo 矩阵仍归 SIGLA-627。
2. **判据④ 判版本线 ⇒ 三条直接依赖升线**：`argon2` 0.5 → 0.6、`chacha20poly1305` 0.10 → 0.11、`base64` 0.22 → 0.23——三条旧线 2022–2024 年后零发版，且不是被父依赖钉住（与被 alloy 钉住的 k256 0.13 / sha2 0.10 / hmac 0.12 / rand_core 0.6 不同，后者按「被钉」写复核条件）。信封格式不变：`envelope_vectors`（含 iOS 实封文件）全绿；chacha20poly1305 0.11 把清零改为可选 feature，`zeroize_audit` 编译期断言当场拦下，显式开 `zeroize`。代价是多一套 RustCrypto 新一代 trait crate（体积，非正确性），待 alloy 跟进 k256 0.14 收敛。
3. **Rust 核心进 CI**（`.github/workflows/key-vault-rust.yml`）：fmt / clippy / `cargo test --release` / `cargo deny check advisories sources`。此前策略矩阵、viem 向量、信封向量只在本机跑。
4. **（已作废：ADR-0178 删除签名会话，L-3 关闭）Android 签名会话 ≤2 分钟明文 blob 驻留（落地补记 SIGLA-1484 §2）裁定接受**：改「时间窗认证」key 会让窗内任意调用方都能解包，风险更大；残余前提是进程内存 dump（root 级）。记审计包已知限制 L-3。
