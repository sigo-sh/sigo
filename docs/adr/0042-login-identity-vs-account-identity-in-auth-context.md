---
status: accepted
date: 2026-06-27
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 登录身份（email）与账户身份（master 地址）在 auth context 边界分列

`useHyperliquidAuth()` 在 context **顶层**新增 `loginEmail: string | null`（Privy 邮箱登录时为邮箱地址，外部钱包登录为 `null`），与既有的 `masterWallet`（账户身份）**并列两个独立字段**——不把 email 塞进 `SiglaWallet`。账户入口的 trigger 标签据此回退显示：有 `loginEmail` 显示邮箱（截断），否则显示 master 地址。对齐官方 HL「邮箱登录右上角显示邮箱、点开 popover 露地址可复制」的身份展示模式。

## 背景与依据

- **真实痛点**：邮箱登录撞 [[WrongRole]]（内嵌钱包被 HL `/info userRole` 判为 agent）时，trigger 只显示截断地址、popover 又只有错误文案 + Disconnect——用户**全程看不到也复制不了完整地址**，无法自查是哪个地址被 flag。
- **官方 HL 是参照基准**：testnet 上邮箱登录，右上角显示 `0xzion.penx@gma…`（登录身份），点开 popover 显示 `0x58F0…8BC5`（账户身份）+ copy。两个身份分列、各司其职。
- **两个身份本就不同**：**登录身份** = 用户「怎么进来的」（邮箱 / 外部钱包），是 Privy 的概念；**账户身份** = 用户「在 HL 上是谁」（master EVM 地址），是协议的概念。一个 master 地址可以来自邮箱登录的内嵌钱包，也可以来自外部钱包——登录方式与账户地址正交。
- **数据现成**：Privy 的 `usePrivy().user.email?.address` 直接给邮箱，provider 本就握着 `user`（`useHyperliquidWallets` 已读 `user.id`），接 email 是纯增量、不引新依赖。`loginMethods` 只开了 `["email","wallet"]`，无社交登录，故只需处理 email 一种。

## 考虑过的方案

- **塞进 `SiglaWallet.email`**：拒绝——钱包是账户身份的载体，不该知道「你是用邮箱还是外部钱包进来的」。把登录方式挂到钱包类型上是语义错位，且外部钱包登录时这个字段恒空、徒增噪声。
- **始终显示地址，仅 popover 内加一行邮箱**：拒绝——没达成「对齐 HL 标签」的诉求；且 HL popover 内其实只有地址（截图底部带信封的「Manage addresses…」是 Chrome 自动填充、非 HL UI），邮箱只在 trigger。
- **trigger 同时显示邮箱 + 地址**：拒绝——右上角空间不够，挤。

## 后果

- account 发布的身份从「单一 master 地址」扩为**两个并列只读身份**：登录身份（`loginEmail`，见 CONTEXT [[登录身份]]）+ 账户身份（`masterWallet` / master 地址，见 CONTEXT [[读账户身份]]）。与 [ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)「读身份 / 写能力」解耦正交：那条拆的是「读 vs 写」，这条拆的是「怎么登录 vs 是谁」。
- trigger 标签逻辑单一真源：`loginEmail ? 截断邮箱 : formatAddress(masterAddress)`。`PopoverFrame` 从 context 直接读 `loginEmail`（全局恒定、不随 walletState 变），address 仍走 prop（随状态取 master / flagged 地址）。
- 「账户身份地址 + copy」下沉 `PopoverFrame`，所有连上态（含 [[WrongRole]]）一致拥有可复制地址，消灭「报错态看不到地址」的盲区。
- 纯只读展示，不碰任何签名活路径——无 testnet QA 闸，`/verify` 浏览器自查即可。
- ⚠️ [[WrongRole]] 文案对邮箱用户的指引仍不准（「请切换到 master wallet」假设用户能换钱包，邮箱用户无此动作）——本 ADR **不**纠偏文案，留 follow-up（`.scratch/account-identity-display/`），因补救方案依赖「内嵌钱包为何被 agent 化」的单独排查。
