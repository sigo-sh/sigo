---
status: accepted
date: 2026-09-29
supersedes: []
amends:
  - 0043-embedded-wallet-deposit-auto-bridge-no-backend
superseded_by: []
amended_by: []
codified_in: []
---

# 充值流程活过弹窗，到账判据改为 HL 账本 `deposit` 条目

Status: accepted（2026-09-29）；部分 supersedes [ADR-0043](./0043-embedded-wallet-deposit-auto-bridge-no-backend.md) 第 3 条「复用 `useDepositCredit`（equity 轮询）做到账检测」

## 背景

PC 设计稿 `docs/design-system/Sigla/pc/deposit-flow.jsx` 把提交后的充值画成一条会继续走下去的流程：签名 → 入账中（时间线 + tx 链接）→ 较慢 → 已到账（汇总 + Start trading / Deposit more）。弹窗关掉后，右下角 toast 继续显示进度，点一下能重新打开弹窗。

现状（`apps/web/src/pages/funding/deposit/DepositDialogHost.tsx`）有两处结构性问题，UI 再怎么改也补不上：

1. **进度状态放在弹窗组件里。** `useDepositCredit` 用 `useState` 存基线，弹窗 `onOpenChange(false)` 就 reset。关弹窗即丢进度，toast 没有数据可读，「We'll notify you」这句承诺兑现不了。
2. **到账判据是 equity 上涨。** equity 里含未实现 PnL：持仓浮盈上涨会被误判成已到账（假阳性），浮亏下跌会盖住真实入账（假阴性）。另外判据里没有金额，页面上显示不出「到账了多少」。

## 决策

1. **Deposit Flow 状态放进 `@sigla/funds` headless store。** 按 master 地址分键，经壳注入的设备存储持久化，存 `stage / amount / asset / sourceNetwork / routeId / txHash / submittedAt`。弹窗和 toast 都从这个 store 读，关弹窗、换页、刷新都不终止流程。同一账户同一时刻最多一条进行中的流程。
2. **到账判据改成 HL 账本条目。** 走 `userNonFundingLedgerUpdates`（WS，经 shared-kernel 单连接，在 funds infrastructure 里解码），匹配 `time ≥ submittedAt` 且金额吻合的 `delta.type === "deposit"` 条目，账本 `hash` 作为「已到账」汇总里的入账凭证。文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions>。equity 基线判据整体删除，不留兜底。
   > **按 route 分支（2026-09-29，SIGLA-927 实测 → SIGLA-928 落地）**：CCTP 入账不是 `deposit` 而是 CoreDepositWallet → 本账户的 USDC `send`（扣 Circle fee 后金额、hash 与 Arbitrum tx 无关）。匹配器因此分两支：Legacy 按 `deposit` 条目的 `hash` = Arbitrum tx hash 精确匹配；CCTP 按「来源 CoreDepositWallet + 目的本账户 + `token` USDC + `time ≥ submittedAt − 60s` + 金额 ∈ [提交额 − maxFee, 提交额] + 账本 hash 去重」匹配，展示账本实际到账额。见 [FINDINGS](../spikes/hl-deposit-ledger-shape/FINDINGS.md)。Flow store 的键多带网络（`network:address`），避免跨网络切换后的 Flow 卡死在 `slow`。
3. **超过 3 分钟标为 `slow`，但不是终态。** 继续监听直到入账，文案改成「较慢，资金安全」，并给出区块浏览器链接。
4. **签名阶段不提供「Cancel」。** EIP-1193 请求没法从 dApp 这边撤回。设计稿里的 Cancel 如果只把界面退回表单，钱包那边却仍然可能签掉，这等于骗用户。所以按钮改成「Close」（流程继续，toast 显示「在钱包中确认」），并提示「要取消请在钱包里拒绝」。钱包拒绝后回到表单，显示「Nothing was sent」。
5. **embedded（B1）路径：** 时间线第一步写「Received on {network}」，链接到我们自动签的 bridge tx（用户转进 embedded 地址的那笔交易我们拿不到 hash，也不值得为它另开查询）。自动桥的余额轮询在弹窗首次打开时启动，弹窗关掉后继续跑，直到桥发出或登出为止，不再绑定 `open`。
6. **覆盖范围：** 所有最终以「向 HL bridge 转入 USDC」收尾的路线（CCTP、Legacy Bridge、embedded B1，以及 USDT 兑换路线的 deposit 腿）统一走 Deposit Flow。USDT 兑换路线在签名阶段保留自己的多步进度，deposit 腿上链后交给 Deposit Flow。HyperEVM route（Core↔EVM）和 Unit 收款地址不属于本 ADR，它们的入账事件形态不同，另行决定。
   > **HyperEVM 已裁决（2026-10-02）**：并入 Deposit Flow，判据为 system address 发来的 `spotTransfer`，见 [ADR-0158](./0158-hyperevm-deposit-joins-deposit-flow.md)。Unit 收款地址仍未决。
7. **路线标签按账户模式取**（见 CONTEXT.md「入账目的地」），不写死「Perp account」。

## 前置条件（阻塞实现）

HL 官方文档只写了 `deposit` delta 是 `{ type, usdc }`，**没有写明 CCTP 路线的入账会不会以同样的 `deposit` 类型出现**，以及 `usdc` 是扣费前还是扣费后的金额。实现前必须先在 testnet 实测 CCTP 和 Legacy 两条路线，结论记到 `docs/spikes/` 的 FINDINGS 里。如果 CCTP 入账形态不同，在第 2 条的匹配器里按 route 分支处理，不回退到 equity 判据。

## 考虑过的替代

- **只还原弹窗 UI，关弹窗仍然 reset**：改动最小，但 toast 做不出来，设计稿里「关掉也会通知你」的承诺没法兑现。否决。
- **保留 equity 基线，只把它搬进 store**：PnL 造成的假阳性、假阴性原样保留，而且拿不到到账金额。否决。
- **在 `apps/server` 做入账监测再推送给前端**：违反 ADR-0083（server 永不是金融状态的权威源），而且 HL 已经把账本推给客户端了。否决。
- **equity 当兜底、账本当主判据**：两套判据会有打架的边界情况，就是在留技术债。否决。

## 后果

- `useDepositCredit` 的公共签名要变（不再注入 `currentEquity`），web 和 mobile 两个壳都要迁移。mobile 的 `DepositScreen` 同步迁到新的 store。
- funds 新增一路 WS 订阅（`userNonFundingLedgerUpdates`），走 shared-kernel 的单一连接，不自己另开连接。
- 这些都属于签名活路径，web 和 mobile 各自在 testnet 跑通 QA 后才能上生产。

## 修订（2026-10-03）：账本检测以 HTTP 补查为准，WS 只作加速（SIGLA-953）

决策 2 首轮落地时只订 WS，并且只在进入 `crediting` 时补查一次 info。testnet 实测（CCTP 2 USDC，tx `0xbe08…2312`）：提交后约 9 s 入账本，挂载时那次补查早于入账；WS 增量又没送达，Flow 就永久停在 `slow`，刷新页面才转 `credited`。提现侧早已按「WS 可能静默断」（`docs/spikes/hl-withdraw-shape/FINDINGS.md` §3、§5）加了轮询，充值侧漏了。

现改为：判据不变，仍只认 HL 账本条目；但取数以 HTTP 补查（完整读取）为准，WS 推送只用来降延迟。funds 的三处账本检测（充值到账、提现取 HL hash、提现结果未知核实）统一走 headless 原语 `useFundsLedgerWatch`：挂载即订阅 WS 并立即补查，之后按 domain 给的节奏定时补查（充值见 `depositFlowLedgerPollMs`，一直查到离开 `crediting`）；回到前台、恢复联网、WS 订阅打开失败时立即补查一次；后台期间不定时补查（前后台与联网读 React Query `focusManager` / `onlineManager`，两壳已各自接好平台信号）。


## 2026-10-14 范围说明（ADR-0173）

[离线成交提醒](./0173-offline-fill-notices-product-scope-and-authority-boundary.md) 允许 server 保存授权绑定和短期投递引用、发送非金融的成交提示。金融读模型仍由客户端直连 HL；此许可不包括 Deposit Flow 入账监测或充值通知，不改变本文的权威源裁决。
