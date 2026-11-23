---
status: accepted # proposed | accepted | superseded | deprecated
date: 2026-11-20
supersedes: []
amends:
  - 0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing
  - 0189-mobile-user-foundation-stable-identity-and-social-profile
superseded_by: []
amended_by: []
codified_in:
  - contexts/users/CONTEXT.md
  - apps/mobile/AGENTS.md
---

# 0362. Mobile 新账户加进本机时，一次原生确认同时完成建号与 Sigla 登录

## Status

Accepted（大佬 2026-11-20 grilling 会话拍板，原则「在保证安全的前提下尽量最好的用户体验」）。落地票 SIG-231（金库 SIG-232 · 两壳接线 SIG-233），活文档见 `codified_in`。

## 背景

- 在已有助记词下建账户（`NewAccountScreen` → `accountSwitcher.deriveLocalAccount`）建完直接 `dismissAll` 回首页，Chats 立刻被「Sign in to Sigla」门挡住，用户刚刷完脸又要再点一次、再确认一次。
- 新建助记词 / 导入走 `WalletSignInScreen`：一个可「Not now」跳过的独立登录引导页，同样多一屏一次确认。
- Sigla 用户会话（users context，ADR-0189）≠ 交易 `AuthSession`：登录不授权交易、转账、builder fee。但会话能驱动 Bot；账户若已签 `AuthorizeBot`，会话即可间接指挥下单。
- 原生金库规则（ADR-0178、ADR-0189 §91）：SIWE 登录步骤 `IntentKind::SignIn` 必须经原生确认面 + user presence，Rust 逐字节重建规范登录原文后才签。
- 会话按「钱包 × API 环境」各存一份（`userSessionController.bindWallet` 切回即 restore），每个账户只需登录一次。
- 派生新账户本来就要一次 user presence（`KeyVaultService.deriveAccount` 读 seed 带 `reason`）；新建助记词 / 导入写 Keychain 不认证。
- 登录挑战由后端按地址签发，地址要等派生完才知道：确认那一刻登录原文还不存在。

## 决定

1. **范围**：把新地址加进本机的三个入口——已有助记词下建账户、新建助记词、导入助记词 / 私钥——一律「建号即登录」。iCloud 恢复（批量）与切换到从未登录的旧账户**不**自动登录，仍由 Chats 门兜底。
2. **一次确认、一次 Face ID**：三个入口的末步统一弹原生确认面（文案：创建 / 添加账户并登录 Sigla；注明不请求交易或转账权限），确认即一次 user presence。派生入口原先的系统 Face ID 框并入这次确认，不新增认证次数；新建 / 导入入口由此多出这一次确认，同时替代原登录引导页那一次。
3. **登录预授权（金库新能力）**：这次确认为「刚派生 / 刚写入的那一个 master 地址」签发一张登录预授权——仅限该地址、仅一次、60 秒内有效、只能用于 `SignIn`。壳随后取挑战，金库凭预授权 + 同一个已认证 `LAContext` 签名，**不再弹第二次确认面**；Rust 照旧逐字节核对规范登录原文、核对地址与签名 key，任一不符即拒并作废预授权。
4. **失败安静降级**：取消、超时、网络失败、本平台 / 本网络未开放（`nativeLoginAvailability !== "ready"`）⇒ 账户照常建好，不报错、不重试，回首页由 Chats「Sign in to Sigla」门兜底。
5. **删除 `WalletSignInScreen`**（`/wallet/sign-in`）：新建 / 导入后若需备份，直接进备份流程；「暂不登录」由在确认面上取消承担。

## 考虑过的选项

- **A. `SignIn` 降为静默档、不经确认**：单看体验最好，但被攻破的 JS（ADR-0178 L-1）可无感拿到本机**所有**账户的会话——冒充私信 / 资料 / 登录设备管理，已授权 Bot 的账户还能借 Bot 下单，与「业务登录不授权交易」相悖；金库按签名内容判权，分不出「刚建的」与「老账户」，无法只对新号放宽。建号场景下 A 与本决定用户感知相同（都只刷一次脸），A 的额外收益只落在本决定刻意不自动登录的场景。否决。
- **C. 建完自动弹第二个登录确认**：规则零改动，但多一次确认 + Face ID。否决，作为金库预授权落地受阻时的回退，回退须回报大佬。
- **保留可跳过的 `WalletSignInScreen`**：多一屏、与新流程重复。否决。

## 后果

- 建号后回首页即已登录，Chats 不再出登录门；三个入口体验一致。
- 金库多一种授权形态（确认面预授权、限地址 / 限次 / 限时），Rust 侧要有对应拒绝路径与测试；iOS 先行，Android 原生登录未开放，按决定 4 降级。
- 原生确认面要新增「建号并登录」意图文案（`IntentKind` 穷尽枚举 + `tests/native_strings.rs` 对拍）。
- 签名活路径：上生产前须 testnet 真机 QA 跑通三个入口（CLAUDE.md 现状约束）。
