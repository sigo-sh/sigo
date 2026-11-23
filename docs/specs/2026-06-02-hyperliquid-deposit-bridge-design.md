# Hyperliquid Deposit (Bridge) MVP Design

日期：2026-06-02

> Status: ready for planning
> Scope: `packages/trade-core`（金额/地址/换算）+ `apps/web`（链上 tx + UI）
> 关联：[hyperliquid-auth-package-design](./2026-05-30-hyperliquid-auth-package-design.md)、[funkit-checkout-mock-frontend-design](../superpowers/specs/2026-05-31-funkit-checkout-mock-frontend-design.md)

## 背景

`@sigla/hyperliquid-auth` 已经把登录与交易权限编排打通：用户经 Privy email-first 登录拿到 master embedded wallet，approveAgent + approveBuilderFee 后进入 `TradingReady`。但 **Ready 之后 perp 账户里没有 USDC 就无法真实下单**——当前 `CTAReady` / `AccountActions` 的 Deposit 仍是 disabled 占位（funkit mock 设计是纯前端外壳，明确不接真实充值）。

本文档定义一个**真实充值 MVP**：让 master 钱包把 USDC 经 HL 原生 bridge 充进 perp 账户，为下单铺路。**只做钱包直转 bridge 这条最短真实路径**，不接 Fun.xyz / 卡 / CEX（那些是后续，复用 funkit adapter 边界）。

## 外部依据（HL 官方文档）

- How to start trading: https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading
  —— "You will need ETH and USDC on the Arbitrum network, since Hyperliquid's native bridge is between Hyperliquid and Arbitrum." 充值 = 在 Arbitrum 拿到 USDC 后点 Deposit、输金额、在 EVM 钱包确认 tx。email 账户会被创建一个区块链地址，充值经该地址入账。
- Bridge: https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/bridge
  —— "Deposits to the bridge are signed by the validators and are credited when more than 2/3 of the staking power has signed the deposit." 入账非即时（~1min 级）。
- Testnet faucet: https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/testnet-faucet
  —— testnet `/drip` 直接发 1000 mock USDC 入 perp 账户（**绕过 bridge**），且要求该地址先在 mainnet 充过值。⚠️ 因此 **faucet 验证不了本功能的链上路径**。
- Builder codes / nonces（已在 auth 包引用，本功能不涉及 HL 签名）。

> ⚠️ bridge 合约地址、USDC token 地址、最小充值额（疑似 5 USDC）必须在实现时从 HL 权威源（`@nktkas/hyperliquid` SDK 导出 / HL canonical config / github）取并核对，**禁止凭记忆硬编码**。本文档不写死任何 hex 地址。

## 决策

充值的本质是 **Arbitrum L1 上一笔 ERC-20 `transfer`**（master 钱包 → HL bridge 合约），不是 HL exchange action，因此 trade-core 的 `ExchangeRepository`（HL exchange endpoint）里**不应有 deposit**（现状只有 `withdraw3` 是对的）。

采用**混合切层**：

- **trade-core** 拥有「金额换算 + 网络地址常量」——属于金融算术与网络真相源，但**保持 viem-free、不发链上 tx**。
- **apps/web `modules/funding/`**（新模块）拥有「编 calldata + 发 Arbitrum tx + UI」——链上 send 天然需要 viem/wagmi，而这些依赖只在 app 层（trade-core 仅依赖 `@nktkas/hyperliquid`）。
- **入账检测**复用现有 `useAccountSummary`（5s 轮询 + 用户事件 invalidate），不新建轮询基建。

## 方案对比

### 方案 A：全部逻辑进 trade-core（手编 calldata + 裸 `eth_sendTransaction`）

优点：逻辑集中、UI 极薄。缺点：在 viem-free 的 trade-core 里手搓 ERC-20 calldata = 重造 viem 轮子；且给 trade-core 引入「首个链上 send」能力，扩大其职责面。不选。

### 方案 B：混合（金额/地址在 trade-core，发 tx 在 app）✅ 选定

优点：金融算术与地址真相源仍归 trade-core（符合分层硬规则）；链上 send 落在已有 viem/wagmi 的 app 层；trade-core 维持 viem-free 与「只签 HL typed data、不发链上 tx」的现状边界。缺点：充值逻辑跨两层，需约定清晰接口。

### 方案 C：全部进 app funding 模块

优点：最快。缺点：金额 `BigNumber` 换算落到 UI 层，违背「trade-core 拥有金融逻辑」的分层精神。不选。

## 充值模型（钱包 → bridge）

1. 用户处于 `TradingReady`（auth 包保证 master/agent/builderFee 就绪）。
2. **前置：master embedded wallet 需先持有 USDC + 少量 ETH gas**（Arbitrum）。新建 embedded 钱包初始为空——这一步由用户自备（外部转入 / 后续 Fun.xyz）；MVP 在 UI 引导，不自动 onramp。
3. 用户在充值弹窗输入金额（USDC）。
4. trade-core 纯函数把金额换算成最小单位（USDC decimals，全程 BigNumber，min-5 守卫 + NaN 守卫）。
5. app `useDeposit`：确保 master provider 链已切到 Arbitrum（Sepolia for testnet，对齐 `NetworkConfig.getChainId()`）；用 viem 编 ERC-20 `transfer(bridgeAddress, amountUnits)` calldata；经 master wallet provider `eth_sendTransaction` 发出（**plain transfer，无需 approve**）。
6. bridge 给 sender（= master）入账，>2/3 验证人签名后到账（~1min）。
7. 弹窗记录充值前 `accountValue` 基线，pending 期间手动 invalidate `useAccountSummary` 加速；`accountValue` 涨上来 → 成功。超时（默认 3min）→ "处理中，稍后查看" 兜底。

## 模块结构（app）

参考 funkit mock 文档的 host 模式，但本期落真实 wallet 路径，保留 adapter 边界供后续接入：

```text
apps/web/src/modules/funding/
  components/
    DepositDialogHost.tsx      # 挂 layout、监听 open-deposit-dialog、持本地 UI 状态
    DepositForm.tsx            # 金额输入 + Deposit 按钮 + 余额/gas 提示
    DepositPending.tsx         # pending/success/timeout 态
    FundWalletHint.tsx         # 引导：master Arbitrum 地址 + 需 ETH gas + faucet/入金入口
  hooks/
    useDeposit.ts              # mutation：切链 → 编 calldata → eth_sendTransaction
    useDepositCredit.ts        # 基线对比 useAccountSummary，判定到账
  types.ts
```

trade-core 改动：

- `NetworkConfig`：新增 `getBridgeAddress()` / `getUsdcAddress()` / `getUsdcDecimals()`，按 `mainnet|testnet` keyed（同 `ENDPOINT` / `SIGNATURE_CHAIN_ID` 模式）。地址常量待核对后填入。
- 新增纯函数（如 `infrastructure/network/` 或 `application/funding/`）：`toUsdcUnits(human: string): bigint`（BigNumber 换算 + min-5 守卫 + NaN 守卫）。不依赖 viem。

## 接入点

复用既有事件协议，不引第二个充值命令：

- `AccountActions.tsx`：Deposit 已 dispatch `CustomEvents["open-deposit-dialog"]`（保留）。
- `CTAReady.tsx`：Deposit 占位改为 enable + dispatch 同事件。
- 新增 `DepositDialogHost` 挂在 layout 层（Header 或 account actions 所在层），监听该事件开弹窗。

## 链与网络耦合

- 发 tx 前 `wallet_switchEthereumChain` 强制对齐 `NetworkConfig.getChainId()`（mainnet 42161 / testnet 421614）。
- 充值地址全部走 `NetworkConfig`，随当前网络切换；代码 network-agnostic。

## 错误处理

- 金额 < min（5 USDC）/ NaN → 表单层拦截，不发 tx。
- 余额不足 / gas（ETH）不足 → 显式提示，引导充钱包。
- 用户在钱包拒签 / tx revert → 局部错误态，可重试。
- tx 已上链但超时未入账 → 不报失败，转 "处理中，稍后查看"（bridge 入账异步）。

## 测试

- **trade-core 单测**：`toUsdcUnits` 金额换算（含千分位/小数/超精度/NaN/负数/min-5 边界）对齐 known vectors；`NetworkConfig` 双网络地址解析。
- **app 单测**：`useDeposit` 在 mock provider 上 calldata 编码正确（`transfer` selector + padded bridge 地址 + padded amount）、切链调用、拒签错误路径；`useDepositCredit` 基线对比逻辑。
- **真实链上 e2e**：推迟到手动凑出 funded 钱包时跑一次（Sepolia 或 mainnet 小额）。⚠️ testnet faucet 绕过 bridge、被 mainnet 历史卡，不能用于本功能 e2e。

## 分阶段实施

### Phase 1：trade-core 金额/地址底座
`NetworkConfig` 加 bridge/USDC/decimals（地址核对后填）+ `toUsdcUnits` 纯函数 + 单测。

### Phase 2：app `useDeposit` + `useDepositCredit`
切链、calldata、`eth_sendTransaction`、基线到账判定 + 单测（mock provider）。

### Phase 3：UI
`DepositDialogHost` / `DepositForm` / `DepositPending` / `FundWalletHint`，接 `open-deposit-dialog`。

### Phase 4：接入点启用
`CTAReady` / `AccountActions` 的 Deposit enable + dispatch；挂 host。

### Phase 5：手动 e2e 验证
凑 funded 钱包跑一次真实充值，确认 perp 入账后可下单。

## 非目标

- 不接 Fun.xyz / 卡 / CEX / 跨链 onramp（保留 funkit adapter 边界供后续）。
- 不自动给 embedded 钱包 onramp USDC/ETH（用户自备，MVP 仅 UI 引导）。
- 不动 withdraw / internal transfer，不改 trade-core 业务逻辑（除新增的 deposit 金额/地址底座）。
- 不在 trade-core 引入 viem/ethers，不让 trade-core 发链上 tx 以外的新职责。
- 不实现 HL testnet bridge 的特殊 mock USDC 获取流程。

## 待实现前确认

- bridge 合约地址 / USDC token 地址 / 最小充值额（mainnet + testnet）的权威来源与确切值（`@nktkas/hyperliquid` SDK 是否已导出？）。
- `NetworkConfig` 切网络时是否需要联动切 provider 链（与 auth 包 Privy chain 设置的关系）。
- pending 超时阈值（默认 3min）与文案。
- master provider 切链失败（钱包不支持/拒绝）的降级策略。
