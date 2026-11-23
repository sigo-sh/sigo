---
status: accepted
date: 2026-08-25
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing
codified_in: []
---

# ADR-0106: Funds 用 route-aware USDC CCTP / Legacy 契约

## 状态

Accepted（2026-08-25）；**mainnet CCTP 已于 2026-10-02 开启**（见下「安全门」解除记录）。`isCctpFundingEnabled()` 静态开关部分 superseded by [ADR-0145](./0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing.md)（默认 route 改听 HL `usdcRouting`）。

## 决策

`@sigla/funds` 发布 discriminated `FundingRoute`。同一 route 原子拥有 ERC-20 balance token、deposit/withdraw execution capability、fee/minimum policy、到账资产、用户警示与 HyperCore equity credit semantics。

Testnet 默认 route 是 Circle CCTP：Arbitrum 原生 USDC 经 EIP-3009 `ReceiveWithAuthorization` 与 Circle `CctpExtension.batchDepositForBurnWithAuth` 转入 HyperCore；反向通过 HL SDK `sendToEvmWithData`，CCTP domain 3、空 hook data 自动 forwarding。Legacy route 明确标记 `Arbitrum (Legacy Bridge)`，保留 USDC2 `transfer` / `withdraw3`。

NetworkConfig 只保管网络/合约事实；route 组合与金额 policy 归 funds。余额 React Query key 必含 route id 与 token address。Deposit fee 取 Circle fee API；Withdraw fee 取 HyperEVM `CoreDepositWallet.calculateCrossChainWithdrawalFee(true, 3)`。任一 fee source 失败时 CCTP 提交 fail closed，不降级到 legacy executor。

## 安全门

mainnet 地址已记录但 `isCctpFundingEnabled()` 为 false；在 Deposit CCTP、Withdraw CCTP、legacy Deposit、legacy Withdraw 四路 testnet tx/action 与源/目标余额证据齐全前，不得开启 mainnet。

**解除记录（2026-10-02）**：owner 确认四路 testnet 签名活路径在 web 与 mobile 两壳均已手动验收，`isCctpFundingEnabled()` 改为两网恒 `true`（保留作 kill switch，紧急下线改回 `this.current === "testnet"`）；同日一并打开 `isCoreEvmTransferEnabled()`（Core ↔ HyperEVM，含充提弹窗的 HyperEVM route）。四路的逐笔 tx / 余额证据由 owner 手动留存，未落进仓库；仓库内可引的 agent 侧证据只有 CCTP Deposit 一笔（Arbitrum Sepolia `0xe87ffe7de6da71ffaefb1d1c80f3971690f6a3101773c867ecabe02cf88ddc42`，MetaMask，2026-10-01）。开闸前已链上核对 mainnet 六个合约地址均有部署代码（Arbitrum：CctpExtension / MessageTransmitterV2 / USDC / Legacy Bridge；HyperEVM：CCTP forwarder / CoreDepositWallet）。

## 权威来源

- https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/usdc
- https://developers.circle.com/cctp/howtos/transfer-usdc-from-arbitrum-to-hypercore
- https://developers.circle.com/cctp/howtos/withdraw-usdc-from-hypercore-to-evm
- https://developers.circle.com/cctp/references/hypercore-contract-addresses
- https://github.com/circlefin/hyperevm-circle-contracts/blob/master/src/CoreDepositWallet.sol
