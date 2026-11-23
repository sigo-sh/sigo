---
status: accepted
date: 2026-06-27
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 内嵌钱包自托管导出走 Privy 托管 modal，且与交易门控解耦

Status: accepted

## 背景

邮箱/社交登录用户的 master 钱包是 **Privy 内嵌钱包**（`walletClientType === "privy"`，见 [ADR-0042](./0042-login-identity-vs-account-identity-in-auth-context.md) / [ADR-0043](./0043-embedded-wallet-deposit-auto-bridge-no-backend.md)）。在此之前 Sigla **没有任何导出私钥的入口**——内嵌钱包用户拿不出自己的 key，等于被托管锁死，没有自托管逃生口。官方 `app.hyperliquid.xyz` 的 settings 下拉有「Export Email Wallet」正是为此。

一次真实事故暴露了缺口的代价：某用户的内嵌钱包地址在 HL 上的 `userRole` 是 `agent`（曾被批准为别人 master 的 agent），充值的 USDC 桥进 HL 后困在这个 agent 账户里——app 正确判 `WrongRole` 拦截交易，但用户**没有任何途径**把钱转走，因为唯一能动这把钱的 key 在 Privy 托管的内嵌钱包里，而 Sigla 不给导出。

Privy v3.28 提供两条导出路径：

- `useExportWallet()` —— 弹 Privy **托管 modal**，私钥在**独立 origin 的 iframe** 内组装，"neither your application nor Privy can access the private key—only the user can"。
- `useGetWalletPrivateKey()` —— headless，把私钥**字符串返回到 app 运行时**。

## 决策

**1. 只用托管 modal（`useExportWallet`），拒绝 headless 拿 key。**

私钥绝不进 Sigla 的 JS 运行时。导出是自托管逃生口，安全模型压倒便利——key 进运行时就多了一条 XSS 窃取 / 日志泄漏 / 供应链 exfil 的面。便利场景（如 app 内一键把内嵌钱包余额转去 master）不足以正当化把 key 拉进代码；那类需求若成立，单独立项做服务端授权的 session signer，而非裸读私钥。

**2. 导出与交易门控（`WalletState`）完全解耦。**

只要 `authenticated && masterWallet.walletClientType === "privy"`（内嵌 master），无视 `WrongRole / NeedsAgent / NeedsBuilderFee / Connected / Ready` 任何态，一律可导出。理由：自托管主权与「能否在 Sigla 下单」是正交维度；且 **`WrongRole` 这种卡死态恰恰最需要导出**（上述事故即逃生口）。把导出也门控掉 = 把用户彻底锁死。

**3. 仅 embedded master 露出入口；external（MetaMask 等）不渲染。**

外部钱包的私钥不归 Privy 管，`exportWallet` 对它会报错；显示该项是误导。判据 = `walletClientType === "privy"`（与充值分两支同一判据）。

落地：能力封装成 `@sigla/hyperliquid-auth` 发布的 `useExportEmbeddedWallet()`（薄封装 Privy hook + 上述闸门，非内嵌 master 返回 `null`）；UI 入口 `ExportWalletEntry` 挂在 `PopoverFrame` 页脚——一处插入即覆盖全部账户状态 CTA（含 WrongRole），保证逃生口在卡死态可达。

## 考虑过的替代

- **headless `useGetWalletPrivateKey` + app 内建转账**：能把「导出 + 取回」一步做进 app，但私钥进运行时违背自托管安全模型。出局（便利不抵安全）。
- **只放 `/settings` 下拉（照搬 HL 位置）**：WrongRole 态用户基本到不了 settings（`CTAWrongRole` 只有 Logout），逃生口失效。出局。
- **导出挂交易门控之后（仅 Ready 可导）**：与决策 2 相悖，正好把最需要导出的卡死态排除。出局。

## 后果

- 内嵌钱包用户获得标准自托管逃生口，与官方 HL 行为对齐；本次事故的取回有了产品内路径（导出 key → 本地一次性脚本签 `usdSend`，key 不进产品代码）。
- 一次性运维（救困在 agent 账户的资金）刻意不做进 app：导出后走本地脚本，不为单次场景把 headless key 拉进长期功能。
- 导出动作走 Privy 托管 iframe，无签名活路径、不碰 HL `/exchange`，故不在「testnet QA 才可上生产」铁律范围内；但 `walletClientType === "privy"` 判据须随登录态回归一并验。
- 本决策不修复触发事故的 `DepositDialogHost` 未拦 `WrongRole` 的口子——那是独立 bug，单独修。
