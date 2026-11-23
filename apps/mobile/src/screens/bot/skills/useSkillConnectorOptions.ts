// Skill「需要的连接」可选项（SIGLA-2482，ADR-0307 §6.1）：所有者已有的连接 ∪ 本环境能连的目录项，按 connector 去重、自加 MCP 筛掉。连接与目录
// 由 `@sigla/connectors` 的 hook 取，筛选口径在 `@sigla/skills`（SIG-143 起改接）。品牌名不进 i18n。
import type { BotOwnerSession } from "@sigla/bot";
import { useConnections, useConnectorCatalog } from "@sigla/connectors";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { skillConnectorOptions, type SkillConnectorOption } from "@sigla/skills/shell";

export function useSkillConnectorOptions(
  session: BotOwnerSession | null | undefined,
  demand: MarketDataDemand,
): readonly SkillConnectorOption[] {
  const connections = useConnections(session, demand).data ?? [];
  const catalog = useConnectorCatalog(session, demand).data ?? [];
  return skillConnectorOptions([...connections, ...catalog]);
}
