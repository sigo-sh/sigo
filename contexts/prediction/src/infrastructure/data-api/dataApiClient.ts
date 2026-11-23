/**
 * dataApiClient — Polymarket Data API（账户读面）的 `ky` 实例（非-HL REST，ADR-0011 + ADR-0065 Addendum 6）。
 *
 * **全公开免鉴权、只认一个地址参数** ⇒ 本面零鉴权、零写路径、零签名（同 Gamma/CLOB 读端）。
 * 禁 axios、不走 HL SDK、不碰 clob-client-v2。
 * ky 默认 2 次重试（幂等 GET）+ 10s 超时——不手写重试。base URL 判官 = docs.polymarket.com。
 */
import ky from "ky";

// 尾随 `/` 让相对 input（`"positions"`）extend 而非替换末段（ky 2.x baseUrl 建议）。
export const DATA_API_BASE_URL = "https://data-api.polymarket.com/";

export const dataApiClient = ky.create({
  baseUrl: DATA_API_BASE_URL,
  timeout: 10_000,
});
