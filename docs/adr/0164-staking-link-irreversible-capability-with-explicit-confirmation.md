---
status: accepted
date: 2026-10-06
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Staking Link：提供不可逆的账户链接能力，签名前加 Sigla 自有显式确认

Status: accepted（2026-10-06，SIGLA-1014）；契约来自 SIGLA-1011 spike（`.scratch/portfolio-link-staking/FINDINGS.md`，全文贴在 SIGLA-1011 收尾 comment）

## 背景

HL 允许把一个 staking 账户与一个 trading 账户链接，让 staking 方质押的 HYPE 计入 trading 方的手续费折扣档。官方文档（[fees § Staking linking](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees)）写明三件事：

- 「Linking is permanent. Unlinking is not supported.」
- 链接后 staking 方不再享有任何质押手续费折扣。
- 「the staking user will be able to unilaterally transfer all funds from the trading user」——对应另一个 user-signed action `stakingLinkDisableTradingUser`：锁死 trading 账户、一年后把其资金自动转给 staking 方，同样不可逆。

官方 `/portfolio` 顶栏有 `Link Staking` 入口（弹窗「Link Trading and Staking Accounts」），两步：trading 方签 `linkStakingUser { user: <staking>, isFinalize: false }`，staking 方切钱包后签 `{ user: <trading>, isFinalize: true }`。官方弹窗只有一段红色警示，地址合法即可签，**没有**自链接校验、没有签名前确认。

Sigla 是 HL 的第三方客户端（SIGLA-1008 要求顶栏与官方逐项对齐）。问题是：一个不可逆、且把资产控制权交给另一个地址的能力，要不要提供；提供的话，做到哪一步。

## 决策

1. **提供 Staking Link（只做 link）**。它是 HL 官方用户能完成的账户级操作，缺了它，持有质押的用户无法在 Sigla 内把折扣用到交易账户上，只能回官方站完成——Sigla 作为替代客户端的价值打折。能力归 `staking` context：`StakingExchange.linkStakingUser`（user-signed，master 钱包直签，与 `cDeposit` 同路径，见 `0107-staking-standalone-surface-and-master-signed-writes`）+ `useStakingLink` controller；web 弹窗住 `apps/web/src/pages/portfolio/header/`（Amendment SIGLA-1796：入口实际在 Portfolio Fees 卡 `View fee schedule` 旁，弹窗由 `PortfolioPage` 根组件装配；弹窗文件位置不变）。
2. **不提供 `stakingLinkDisableTradingUser`**。它就是「staking 方可单方面转走 trading 方全部资金」的那条执行路径，后果比 link 更重，且没有任何 HL 官方 UI 入口。`StakingExchange` 接口不声明它，内核与壳都不可达。要开放必须另写 ADR 推翻本条。
3. **签名前加 Sigla 自有的显式确认（勾选）**，在官方逐字警示之外：
   - 确认绑定到「当前角色 + 对端地址」：改地址或对调角色即失效，须重新勾选——用户确认的是**这一次链向谁**，不是一个跟着弹窗走的开关。
   - 未确认时签名按钮不可用；确认状态由内核派生，不靠 effect 清 state。
   - 选勾选而非「逐字输入警示」：两步流程两端各签一次，逐字输入两遍的摩擦大于其增量保护；勾选 + 绑定对端地址已经阻断「误点」与「改了地址却沿用旧确认」两类事故。
4. **自身地址挡回**（官方无）：链向自己是无效 action，且发生在不可逆路径上，不该等签完再看拒单。
5. **地址只校验 20 bytes hex，不校验 EIP-55 checksum**（官方用 viem `isAddress`，混合大小写时校验 checksum）。两步握手决定了手误地址无害：trading 方填错的 staking 地址没人能签 step 2，链接不会生效；staking 方填错的 trading 地址没有对应 request，finalize 被拒。校验口径与 Core Token Send 目的地守卫一致，`staking` 也不必为此引入 viem。
6. **状态读源 = `userFees.stakingLink`**，在 infrastructure 解码成判别联合 `unlinked | requested | linked{role, tradingUser, stakingUser}`。SDK 0.33.1 对 staking 方视角的形状类型声明有误（实际字段是 `tradingUser`，mainnet 8 对已链接账户实测），故不信 SDK 类型；认不出的形状抛错让弹窗显示「状态不可用」，不当成「未链接」放出表单。
7. **拒单原样透出**：同官方（把 HL `response` 直接 toast），经壳的 `formatWriteError` 清洗协议尾巴。

## 考虑过的替代

- **不提供，引导用户回官方站**：与 SIGLA-1008「顶栏动作簇对齐官方」目标冲突；风险由警示 + 显式确认 + 两步握手控制在可接受范围。否决。
- **逐字输入警示作为确认**：见决策 3，否决。
- **校验 EIP-55 checksum**：见决策 5，收益低于引入依赖的成本。否决。
- **签名后乐观写入 `requested` / `linked` 状态**：`requested` 的 wire 字段与 staking 方在 step 1 后看到的形状仍未实测；签名成功后只失效查询、回读权威值。

## 后果

- 新签名活路径：web 在 testnet 用**两个一次性地址**实签两步并对拍状态后才可上生产（CLAUDE.md 现状约束）；绝不用主测试账户——链接永久，污染后无法恢复。
- 未实测项（FINDINGS §4–5）：自链接 / 未 request 直接 finalize / 重复 request / 已链接再链的拒单码，`requested` 的完整形状。实测后若与本 ADR 假设不符（例如 staking 方在 step 1 后看到 `requested` 且带对端地址，可用于预填），以追加 Addendum 的方式修订。
- mobile 壳的同等入口另开票，复用 `useStakingLink`。

## Addendum A1（2026-10-06，SIGLA-1017 testnet 实签）

两个一次性地址（trading `0x8d18…b261` / staking `0x9169…3788`）实签：两步都经 Sigla web 弹窗签出，HL 均回 `ok`；拒单探针走 spike 脚本。证据：`.scratch/portfolio-link-staking/spike/run-5…10-*.log` + SIGLA-1017 comment。

- **前置条件（文档未写）**：发起 step 1 时，**被链的 staking 方必须已有质押 HYPE**，否则 `Staking link error: Staking user has no staked HYPE`。**staking 余额里未委托的 HYPE（`cDeposit` 后的 undelegated）即满足**，不必委托给 validator。该检查先于自链接检查。弹窗加一行提示（「The staking account must already hold HYPE in its staking balance.」），不做客户端预校验（需跨地址读对方 `delegatorSummary`，收益低）。
- **`requested` 形状**：只出现在 trading 方视角，`{ type: "requested", stakingUser }`；staking 方在 finalize 前读到的仍是 `null`。故 staking 方打开弹窗恒显示「Not linked」，无法得知有待确认请求——协议如此，不补。
- **拒单码**（全部原样透出，可读，不做映射——同决策 7）：
  - 自链接：`Staking link error: Cannot link a staking user to itself`
  - 未 request 直接 finalize / 已链接后再 finalize：`Staking link error: Trading user must request before staking user`
  - 已链接后 trading 方再发起：`Staking link error: Trading user already has a link established`
  - 重复 request（同一对端、未 finalize）：**受理**（`ok`），幂等，状态不变。
- **写后状态直接落缓存**（修正「后果」里「签名成功后只失效查询、回读权威值」）：实测签完立即回读被传输层 1s 去重吞成旧值（同页另有组件读同一 `userFees`），弹窗停在旧状态。HL `ok` 即权威确认 ⇒ 按 `stakingLinkStateAfter` 直接写入签名后状态（trading → `requested`；staking → `linked`），查询只标过期、下次打开再回读。
