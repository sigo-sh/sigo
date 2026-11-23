// 本构建认的 Sigla 站点（二维码 `https://<站点>/pair/<id>`，由 Web / 桌面构建期 `SIGLA_PUBLIC_WEB_ORIGIN` 按网络各一拼出）：
// testnet 包只认 testnet 站点、mainnet 包只认正式站点——扫到另一网的码直接当「不是 Sigla 登录码」，不把请求发错环境。
import { siglaWebOrigin } from "../api/siglaOrigins";

export function pairingSiteOrigins(): readonly string[] {
  return [siglaWebOrigin()];
}
