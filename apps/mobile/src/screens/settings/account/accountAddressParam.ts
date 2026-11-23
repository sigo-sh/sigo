// 账户外壳路由（account-detail / account-remove-confirm）的 `?address=` 参数解码（SIGLA-1438）。
import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";

/** 路由参数里的地址：缺失 / 非法 ⇒ `undefined`（确认键不可用）。 */
export function parseAccountAddressParam(raw: string | string[] | undefined): Address | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    return normalizeAddress(asAddress(raw));
  } catch {
    return undefined;
  }
}
