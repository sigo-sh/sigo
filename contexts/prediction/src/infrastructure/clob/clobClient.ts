/**
 * clobClient — Polymarket **CLOB** read 端的 `ky` 实例（非-HL REST，ADR-0011 + ADR-0065 决策 3）。
 *
 * 与 `gammaClient`（发现面）并列的第二个 API 面：盘口 / 价格 / prices-history，主键 = token id。
 * 读端全公共免鉴权（findings/01 §5.2）。禁 axios、不走 HL SDK。ky 默认 2 次幂等 GET 重试 + 10s 超时。
 */
import ky from "ky";

// 尾随 `/` 让相对 input（`"prices-history"`）extend 而非替换末段（ky 2.x baseUrl 建议）。
export const CLOB_BASE_URL = "https://clob.polymarket.com/";

export const clobClient = ky.create({
  baseUrl: CLOB_BASE_URL,
  timeout: 10_000,
});
