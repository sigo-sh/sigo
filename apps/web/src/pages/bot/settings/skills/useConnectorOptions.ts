// connector id → 品牌名（详情页「需要的连接」）：可选项与编辑器同一份（`useSkillConnectorOptions`）；不认识的（已下线 / 列表没拉到）回
// id 本身。品牌名不进 i18n。
import type { BotOwnerSession } from "@sigla/bot";
import { useConnections, useConnectorCatalog } from "@sigla/connectors";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { skillConnectorOptions, type SkillConnectorOption } from "@sigla/skills/shell";

/**
 * 「需要的连接」可选项：所有者已有的连接 ∪ 本环境能连的目录项，按 connector 去重、自加 MCP 筛掉。连接与目录由 bot 的 hook 取，
 * 筛选口径在 `@sigla/skills`（连接 context 搬出后这里改接 `@sigla/connectors`）。
 */
export function useSkillConnectorOptions(
  session: BotOwnerSession | null | undefined,
  demand: MarketDataDemand,
): readonly SkillConnectorOption[] {
  const connections = useConnections(session, demand).data ?? [];
  const catalog = useConnectorCatalog(session, demand).data ?? [];
  return skillConnectorOptions([...connections, ...catalog]);
}

export function useConnectorTitles(
  session: BotOwnerSession,
  demand: MarketDataDemand,
): (connectorId: string) => string {
  const options = useSkillConnectorOptions(session, demand);
  const titles = new Map(options.map((option) => [option.connectorId, option.title]));
  return (connectorId) => titles.get(connectorId) ?? connectorId;
}
