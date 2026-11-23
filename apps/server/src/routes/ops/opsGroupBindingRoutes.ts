/**
 * 运营台市场绑定（Auto groups › Bindings，ADR-0280 §1 §2 §3 §5、ADR-0283 §5 §7，SIGLA-2346）：
 * 按市场或群键查、改绑（Move to group）/ 拆分（Split）/ 合并（Merge into）。虚群的绑定直接写 `source = operator`、
 * 不落地；跨来源拒绝；recurring 系列单期锁定；已落地的源群因此没有市场了 = 合并（归档 + 群头跳转）。
 * 写动作只给运营主管及以上，必填备注，写 D1 `ops_audit`。
 */
import { Hono, type Context } from "hono";
import { z } from "zod";

import {
  createD1AutoGroupBindingOps,
  createD1OpsGroupReader,
  groupKeyOrigin,
  groupMarketLabelOf,
  groupMarketTradable,
  isRecurringSeriesGroupKey,
  mergeOpsGroupKey,
  moveOpsGroupBindings,
  OpsGroupCollapseError,
  searchOpsGroups,
  type GroupMarketUniverse,
  type OpsGroupBindingDependencies,
  type OpsGroupBindingError,
  type OpsGroupListRow,
} from "@sigla/social/server";
import { requireOperatorRole } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { socialDb, socialServer } from "../social/socialServer";
import { readUserBody, userMethodGate } from "../users/userHttp";
import {
  audit,
  configErrorStatus,
  consoleActor,
  groupKeySchema,
  groupsOf,
  nowIso,
} from "./opsGroupConfigRoutes";
import { opsActor, opsNoteSchema, socialDatabase } from "./opsHttp";
import { opsGroupSearchDeps, opsMarketUniverse } from "./opsPeopleRoutes";

export const opsGroupBindingRoutes = new Hono<ServerEnv>();

// ── 查询与写动作────────────────────────────────────────────────────────────────

/** 绑定表的一行：落库的（auto / operator）或虚群现算、还没落库的（computed）。 */
interface BindingRowWire {
  readonly marketRef: string;
  readonly label: string;
  readonly source: "auto" | "operator" | "computed";
  readonly boundAt: string | null;
  readonly tradable: boolean | null;
}

function bindingRow(
  marketRef: string,
  source: BindingRowWire["source"],
  boundAt: string | null,
  universe: GroupMarketUniverse | null,
): BindingRowWire {
  return {
    marketRef,
    label: universe === null ? marketRef : groupMarketLabelOf(marketRef, universe),
    source,
    boundAt,
    tradable: universe === null ? null : groupMarketTradable(universe, marketRef),
  };
}

/** 一个群键的绑定：落库的全部未关闭绑定 + 虚群此刻会解析到它、还没落库的市场。 */
async function bindingsOf(
  c: Context<ServerEnv>,
  row: OpsGroupListRow,
  universe: GroupMarketUniverse | null,
): Promise<BindingRowWire[]> {
  if (row.groupKey === null) return [];
  const reader = createD1OpsGroupReader(socialDatabase(c));
  const stored = await reader.activeBindings(row.groupKey);
  const out = stored.map((binding) =>
    bindingRow(binding.marketRef, binding.source, binding.boundAt, universe),
  );
  if (row.lifecycle === "virtual")
    for (const market of row.matchedMarkets)
      if (!out.some((binding) => binding.marketRef === market.ref))
        out.push(bindingRow(market.ref, "computed", null, universe));
  return out;
}

/** 绑定页的查询：输入是群键就按群键查，否则按市场（币名或市场引用）。已删除的群不出现。 */
opsGroupBindingRoutes.all("/group-bindings", userMethodGate("GET"), async (c) => {
  const { q } = z.object({ q: z.string().trim().min(1).max(200) }).parse(c.req.query());
  const deps = opsGroupSearchDeps(c);
  const by = groupKeyOrigin(q) === null ? "market" : "key";
  const rows = (await searchOpsGroups(deps, by, q)).filter(
    (row) => row.lifecycle !== "deleted" && row.groupKey !== null,
  );
  const universe = await opsMarketUniverse(c);
  const groups = await Promise.all(
    rows.map(async (row) => {
      const bindings = await bindingsOf(c, row, universe);
      return {
        groupId: row.groupId,
        groupKey: row.groupKey,
        name: row.name,
        origin: row.origin,
        lifecycle: row.lifecycle,
        official: row.official,
        memberCount: row.memberCount,
        recurring: row.groupKey !== null && isRecurringSeriesGroupKey(row.groupKey),
        bindings,
      };
    }),
  );
  return c.json({ by, groups });
});

/** 改绑 / 合并用例的依赖：D1 绑定与登记、群 DO 落地与跳转、`ops_audit`（备注即审计原因）。 */
function bindingDeps(c: Context<ServerEnv>, note: string): OpsGroupBindingDependencies {
  return {
    search: opsGroupSearchDeps(c),
    bindings: createD1AutoGroupBindingOps(socialDb(c)),
    universe: () => opsMarketUniverse(c),
    land: (groupKey) => socialServer(c).marketGroups.landForOps(groupKey, c.get("nowMs")),
    redirect: (fromGroupId, target) =>
      groupsOf(c)
        .getByName(fromGroupId)
        .opsRedirect({
          actor: consoleActor(c),
          targetGroupId: target.groupId,
          targetName: target.name,
          now: nowIso(c),
          nowMs: c.get("nowMs"),
        }),
    audit: (entry) => audit(c, { ...entry, reason: note }),
    now: nowIso(c),
  };
}

const BINDING_ERROR_STATUS: Record<OpsGroupBindingError, 400 | 404 | 409> = {
  INVALID_GROUP_KEY: 400,
  SAME_GROUP_KEY: 400,
  CROSS_ORIGIN: 400,
  SERIES_LOCKED: 400,
  INVALID_MARKET: 400,
  KEY_TAKEN: 409,
  TARGET_ARCHIVED: 409,
  BINDING_CONFLICT: 409,
  TARGET_NOT_FOUND: 404,
  GROUP_NOT_FOUND: 404,
  BINDING_NOT_FOUND: 404,
};

/** 合并环节失败（改指已发生、审计已落）：群 DO 拒绝码与落地失败码按配置类状态回。 */
function collapseErrorResponse(c: Context<ServerEnv>, error: unknown): Response {
  if (error instanceof OpsGroupCollapseError) {
    return c.json({ error: error.code }, configErrorStatus(error.code));
  }
  throw error;
}

/**
 * 改绑（Move to group）/ 拆分（Split）：勾选的市场改指目标群键，写 `source = operator`。用例见
 * `moveOpsGroupBindings`（条件写守卫并发改绑 → 409 BINDING_CONFLICT；源群空了 = 合并）。
 */
opsGroupBindingRoutes.all("/group-bindings/move", userMethodGate("POST"), async (c) => {
  requireOperatorRole(opsActor(c), "lead");
  const body = await readUserBody(
    c,
    z.strictObject({
      action: z.enum(["move", "split"]),
      fromGroupKey: groupKeySchema,
      marketRefs: z.array(z.string().max(200)).min(1).max(500),
      targetGroupKey: groupKeySchema,
      note: opsNoteSchema,
    }),
  );
  try {
    const outcome = await moveOpsGroupBindings(bindingDeps(c, body.note), body);
    if (!outcome.ok) return c.json({ error: outcome.error }, BINDING_ERROR_STATUS[outcome.error]);
    return c.json({ ...outcome.value, targetGroupKey: body.targetGroupKey });
  } catch (error) {
    return collapseErrorResponse(c, error);
  }
});

/**
 * 合并 A → B（Merge into）：A 的全部绑定改指 B、A 归档 + 群头「Moved to B」（ADR-0280 §3）。
 * 不做撤销按钮，把市场挪回去即可；改绑后合并环节失败的群再合并一次即补完。
 */
opsGroupBindingRoutes.all("/group-bindings/merge", userMethodGate("POST"), async (c) => {
  requireOperatorRole(opsActor(c), "lead");
  const body = await readUserBody(
    c,
    z.strictObject({
      fromGroupKey: groupKeySchema,
      targetGroupKey: groupKeySchema,
      note: opsNoteSchema,
    }),
  );
  try {
    const outcome = await mergeOpsGroupKey(bindingDeps(c, body.note), body);
    if (!outcome.ok) return c.json({ error: outcome.error }, BINDING_ERROR_STATUS[outcome.error]);
    return c.json({ ...outcome.value, targetGroupKey: body.targetGroupKey });
  } catch (error) {
    return collapseErrorResponse(c, error);
  }
});
