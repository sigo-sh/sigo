/**
 * relayerClient — Polymarket **relayer-v2** 的 `ky` 实例。
 *
 * 本 context 目前只碰它一个**免鉴权 GET**：`/deployed`（deposit wallet 部署状态；OpenAPI `security: []`，
 * SDK 也在鉴权前就调它）⇒ **一个裸 ky 即可，不为它引 SDK 包**（ADR-0067 决策 5）。
 *
 * ⚠️ 与 `clobClient` / `gammaClient` 并列的**第三个** relayer 面，但它**只服务读**（部署状态查询）。
 * relayer 的**写**面（WALLET-CREATE 部署 / gasless approve 批）走票 03 的 beta SDK，**绝不手搓**
 * （DepositWallet 是 beacon 可升级合约，Batch 的 EIP-712 struct 会随实现变、官方从未公布——ADR-0067 决策 3）。
 */
import ky from "ky";

// 尾随 `/` 让相对 input（`"deployed"`）extend 而非替换末段（ky baseUrl 惯例）。
export const RELAYER_BASE_URL = "https://relayer-v2.polymarket.com/";

export const relayerClient = ky.create({
  baseUrl: RELAYER_BASE_URL,
  timeout: 10_000,
});
