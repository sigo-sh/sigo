/**
 * fetchSupportedAssets — 实时拉取 bridge 支持的链 / 资产 / 最小充值额（`GET /supported-assets`）。
 *
 * 🔴 **零硬编码**（ADR-0066 决策 5）：官方原话「**Always call `/supported-assets` for the current
 * list before initiating a deposit**」，且文档在这些「可枚举的事实」上系统性落后于实现
 * （13 vs 15 条链、最小额 $5 vs $7 …，findings §7，2026-07-17 实测复验仍然如此）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { SupportedAsset } from "../../domain/entities/SupportedAsset";
import { bridgeClient } from "./bridgeClient";
import type { SupportedAssetsDto } from "./bridgeDto";
import { mapSupportedAsset } from "./mapSupportedAsset";

/**
 * 全部可充值资产（实测 2026-07-17：**220 个资产 / 13 条链**）。
 *
 * 无法映射的行**丢弃**（不炸整表）：与「收款地址残缺就整面报错」不同——少列一个可充值代币只是
 * 少一个选项，用户还有 219 个；而一个残缺的**收款地址**会让钱进虚空。**两处的兜底策略刻意不同。**
 */
export async function fetchSupportedAssets(
  signal?: AbortSignal,
): Promise<readonly SupportedAsset[]> {
  const dto = await bridgeClient
    .get("supported-assets", { ...(signal ? { signal } : {}) })
    .json<SupportedAssetsDto>();

  const assets: SupportedAsset[] = [];
  for (const row of dto.supportedAssets ?? []) {
    const mapped = mapSupportedAsset(row);
    if (mapped) assets.push(mapped);
  }
  return assets;
}
