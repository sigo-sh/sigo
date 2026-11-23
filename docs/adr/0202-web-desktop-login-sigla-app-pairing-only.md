---
status: accepted
date: 2026-10-27
supersedes:
  - 0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors
amends:
  - 0196-web-desktop-login-external-wallet-and-sigla-app-pairing
superseded_by: []
amended_by: []
codified_in: []
---

# 0202. Web / 桌面只用 Sigla App 扫码登录，取消外部钱包登录

Date: 2026-10-27

## Status

Accepted（大佬拍板，最终决策）。设计稿已改在 Sigla Design canvas 的 Desktop 页（`web-login` 只剩扫码；`web-trade` 删除旧 Connect wallet 弹窗，未登录入口统一为「Log in」；canvas version `1793068941-8d1c`）。2026-10-29 已实现：扫码配对登录（SIGLA-1701…1705）+ 外部钱包腿与 Privy 删除（SIGLA-1706）。

部分取代 [ADR-0196](./0196-web-desktop-login-external-wallet-and-sigla-app-pairing.md)：

- §1「登录方式只有两种」中的「外部钱包」一行——删除。Web / 桌面只剩「用 Sigla App 扫码」。
- §2 中「钱包签 `approveAgent`」「钱包连上后签 SIWE」等外部钱包分支——随之失效。ADR-0196 对 [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md)「外部钱包不额外签 SIWE」的 supersede 因此不再有对象。
- 连带取代 [ADR-0092](./0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors.md) 剩下的外部钱包腿（D1 的 wagmi connector 栈、D2 的 `LoginIntent` 仲裁、D4 的外部钱包本地 agent key）。ADR-0092 的邮箱腿已由 ADR-0196 删除，至此 ADR-0092 整体失效。

ADR-0196 其余部分不变：§2 一台设备 = 一个 users 会话 + 一个 named agent、§3 扫码配对防 QRLJacking、§4 mobile 不兼做 WalletConnect 钱包、「Spike」节三项、否决「Web 内置钱包」。

## Context

ADR-0196 给 Web / 桌面留了两条登录路：Sigla App 扫码与外部钱包。外部钱包是为没装 App 的老 HL 用户留的入口。

两条路并存的代价：

- **两套 master 模型**。扫码腿的 master 在手机金库，所有 master 动作走原生确认面（[ADR-0178](./0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md) 所见即所签）；外部钱包腿的 master 在浏览器扩展 / WalletConnect / Ledger，提现、转账、`approveAgent` 都在浏览器里弹签名。同一个「提现」在两条腿上是两套交互、两套错误态、两套测试。
- **浏览器签名面**。外部钱包腿要求 Web 在浏览器里发起 master 签名请求，钓鱼页、恶意扩展、仿冒弹窗都落在这个面上；扫码腿的 master 签名只发生在手机原生确认面。
- **身份根不唯一**。mobile 已收成纯内置钱包（[ADR-0182](./0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived.md)），手机是身份根。外部钱包用户在 Web 上有账户、在 mobile 上没有，ADR-0196 想消除的三端身份分裂会以另一种形式回来。
- **维护面**。wagmi connector 栈、EIP-6963 发现、WalletConnect project id、外部钱包的本地 agent key 持久化、`LoginIntent` 仲裁，都只为这一条腿存在。

## Decision

### 1. Web / 桌面唯一登录方式：用 Sigla App 扫码

| 方式 | master 在哪 | agent | users 会话 |
|---|---|---|---|
| 用 Sigla App 扫码 | 手机金库 | Web 本地生成，手机签 `approveAgent` | 手机为本设备签 SIWE |

- 登录面只有二维码与配对流程（ADR-0196 §3 不变）。
- 无 App 的用户，登录面给「下载 Sigla App」入口，App 负责建钱包或导入助记词 / 私钥。
- 已用 MetaMask 等外部钱包的 HL 用户：在 Sigla App 里导入该地址的助记词或私钥（mobile `importedKey` / `localSeed`，ADR-0182 §1），再扫码登录 Web。

### 2. Web / 桌面上所有 master 动作都去手机

提现、转账、开启交易（未入金账户扫码后补签 `approveAgent` / `approveBuilderFee`）、撤销设备，一律推到手机原生确认面。Web 只发起请求、展示进度，不在浏览器里签任何 master 动作。日常下单仍由本设备 agent 代签（ADR-0196 §2 不变）。

### 3. 删除外部钱包相关实现，不留兼容层

- `apps/web` 壳：wagmi config 与 connectors、`useWalletConnect`、`wagmiToSessionWallet`、Connect wallet 弹窗与其 store、外部钱包 agent key 持久化、`loginIntentStore`；只为此存在的依赖 `wagmi`、`@wagmi/core`（`viem` 另有用处，删前核对）。
- `contexts/account`：`LoginIntent` 的 `external` 分支及只服务外部钱包 master 的会话状态。
- 桌面壳（[ADR-0198](./0198-desktop-shell-electron-bundled-web-renderer.md)）复用 Web 渲染层，随之生效，不另做。
- 具体删除清单与顺序在实现票里定；删除前核对存量用户（见 Consequences）。

## Consequences

- **硬件钱包用户进不来**：Ledger 等私钥导不出的钱包无法导入 Sigla App，这类用户不能用 Sigla Web / 桌面。接受这个代价；mobile 将来如支持硬件钱包另开 ADR。
- **外部钱包用户的迁移成本**：要先装 App 并把助记词 / 私钥导入手机，等于把密钥从扩展或冷存储搬进手机金库。登录面文案与 App 导入流程要讲清这一步。
- **ADR-0196「Spike」节的权重上升**：HL named agent 数量上限直接决定一个地址能同时登录几台 Web / 桌面设备，现在没有绕开它的第二条路。实现前必须先做。
- **未入金新账户**：扫码只带会话，入金后在手机上开启交易（ADR-0196 §2 已写）。Web 开启交易弹窗的文案改为「Confirm on your phone」，设计稿已同步。
- **开发与 E2E 的登录路径**：wallet-mock 连接流（[ADR-0050](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md) 层二）失去对象。本地开发与 E2E 需要一条不经手机的测试登录路径（例如沿用 dev 自动登录），只进开发 / 测试构建，不进生产包；由实现票定方案。
- **存量用户**：ADR-0092 与 ADR-0182 记载两壳当时均无存量用户。删除外部钱包实现前要再核一次 Web 生产环境；若已有外部钱包用户，先出迁移通知再删。
- 词汇表 `contexts/account/CONTEXT.md` 中登录意图、外部钱包 master 等条目，随删除 PR 同步改写。

## Rejected Alternatives

- **保留外部钱包作为次要入口**：两套 master 模型与浏览器签名面都还在，维护与测试成本不降；身份根仍不唯一。
- **外部钱包只读登录（看账户不交易）**：仍要保留 connector 栈与地址仲裁，换来的只读能力用观察地址即可替代，不值得。
- **Sigla App 兼做 WalletConnect 钱包，让 Web 走 WalletConnect 连手机**：ADR-0196 §4 已否决；SIWE + 设备会话不在 WalletConnect 模型内，且等于重新引入外部钱包那套浏览器签名交互。
- **Web 内置钱包**：ADR-0196 已否决，理由不变（私钥必然进 JS）。
