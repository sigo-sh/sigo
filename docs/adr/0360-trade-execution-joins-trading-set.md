---
status: accepted
date: 2026-11-20
supersedes: []
amends:
  - 0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate
superseded_by: []
amended_by: []
codified_in:
  - ARCHITECTURE.md
  - scripts/arch-kernel-admission.mjs
---

# 0360. `trade-execution` 归入交易集：准入闸 `TRADING` 加一员，删 reverse 豁免

## Status

Accepted（2026-11-20，SIG-92，编排者代拍）。修订 [0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate](./0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) §2 的交易集成员表。

## 背景

[0320-trade-execution-environment-own-context-and-worker](./0320-trade-execution-environment-own-context-and-worker.md) 把 HL 写执行面从 bot 拆成 `contexts/trade-execution`。它值依赖 `@sigla/trading-kernel` 的 TWAP 排程与滑点上限，与 bot 同源。0323 §2 的交易集只列到 `perps / spot / outcome / bot / strategy / trade-settings`，反向闸因此报红，SIG-86 / SIG-87 合入时只能给一条 `reverse` 豁免，理由写明「待 ADR 明确归属后删」。

不入集的代价：SIG-84 / SIG-139 下沉到 shared-kernel 的 `crypto` / `encoding` / `guards` 会变成「只有交易集消费」而判红。

## 决定

1. `trade-execution` 归交易集：它是交易写面的执行体，消费的全是交易面机制，与 bot / strategy 同类。
2. `scripts/arch-kernel-admission.mjs` 的 `TRADING` 加 `trade-execution`，删对应 `reverse` 豁免。
3. `crypto` / `encoding` / `guards` 仍有交易集外的值消费方，不需要迁出，也不需要重排。

## 考虑过的选项

- **保留豁免、不入集**：豁免清单本就要求过期即删，且会继续卡住 shared-kernel 下沉；否决。
- **把 TWAP 排程 / 滑点上限搬出 trading-kernel**：它们是交易面专用机制，搬出违背 0323 的判据；否决。

## 后果

- 反向闸对 `trade-execution` 不再报红，豁免占用 1/3（只剩 `cloid`）。
- 以后拆出的交易执行类包按同一判据入集，写 ADR 修订本表。
