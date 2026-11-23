// 运营台市场绑定的改绑 / 拆分 / 合并用例（ADR-0280 §2 §3 §5、ADR-0283 §7，SIGLA-2346）。
// 跨 D1 绑定表、自动群登记、群 DO 三处编排：
//  * 改指绑定是一个 D1 事务，带「此刻仍归源群」的条件守卫（并发改绑整批失败 → BINDING_CONFLICT，不覆盖别人的改动）；
//  * 已落地的源群因此没有市场了 = 合并：落地目标 → 源群 DO 归档 + 跳转 → 登记退休；
//  * 只要改指已经发生，审计一定落（含 outcome）：合并环节失败时审计记 `collapse: failed` 后再上抛，
//    运营对源群再点一次 Merge into 即可补完（每一步都按群键幂等）。
import {
  parseGroupMarketRef,
  resolveMarketGroup,
  type GroupMarketUniverse,
} from "../../../domain/group/groupMarketBinding";
import {
  groupBindingDenialOf,
  type GroupBindingAction,
  type GroupBindingDenial,
  type GroupBindingTargetState,
} from "../../../domain/group/moderation/groupBindingRules";
import {
  BindingConflictError,
  type AutoGroupBindingOps,
} from "../../../infrastructure/d1/d1AutoGroups";
import { searchOpsGroups, type OpsGroupSearchDependencies } from "./opsGroupSearch";

export type OpsGroupBindingError =
  | GroupBindingDenial
  | "INVALID_MARKET"
  | "GROUP_NOT_FOUND"
  | "BINDING_NOT_FOUND"
  | "BINDING_CONFLICT";

export type OpsGroupBindingOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: OpsGroupBindingError };

/** 审计条目（壳写 `ops_audit`，ADR-0283 §7）。 */
export interface OpsGroupBindingAudit {
  readonly action: "group.bindings.move" | "group.bindings.split" | "group.merge";
  readonly targetKind: "group_key" | "group";
  readonly targetId: string;
  readonly detail: Record<string, unknown>;
}

export interface OpsGroupBindingDependencies {
  readonly search: OpsGroupSearchDependencies & {
    readonly reader: OpsGroupSearchDependencies["reader"] & {
      activeBindings(groupKey: string): Promise<readonly unknown[]>;
    };
  };
  readonly bindings: AutoGroupBindingOps;
  /** HL 市场快照；读不到 = null（只影响虚群现算绑定的判定）。 */
  readonly universe: () => Promise<GroupMarketUniverse | null>;
  /** 按群键落地目标群（幂等），回 groupId；落地被拒回拒绝码（与 `redirect` 同一形状）。 */
  readonly land: (
    groupKey: string,
  ) => Promise<
    { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string }
  >;
  /** 源群 DO 归档 + 群头「Moved to …」跳转。 */
  readonly redirect: (
    fromGroupId: string,
    target: { readonly groupId: string; readonly name: string },
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
  readonly audit: (entry: OpsGroupBindingAudit) => Promise<void>;
  readonly now: string;
}

/** 合并环节（落地目标 / 跳转）被拒：改指已发生、审计已落，壳按 `code` 回状态。 */
export class OpsGroupCollapseError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
    this.name = "OpsGroupCollapseError";
  }
}

export interface OpsGroupKeyState {
  readonly state: GroupBindingTargetState;
  readonly groupId: string | null;
  readonly name: string | null;
}

/** 群键此刻的状态：活着的已落地群 / 已归档 / 虚群（有市场会解析到它，或运营绑过）/ 什么都没有。 */
export async function opsGroupKeyState(
  deps: Pick<OpsGroupBindingDependencies, "search">,
  groupKey: string,
): Promise<OpsGroupKeyState> {
  const rows = await searchOpsGroups(deps.search, "key", groupKey);
  const active = rows.find((row) => row.lifecycle === "active");
  if (active !== undefined) return { state: "active", groupId: active.groupId, name: active.name };
  const virtual = rows.find((row) => row.lifecycle === "virtual");
  if (virtual !== undefined) return { state: "virtual", groupId: null, name: virtual.name };
  if ((await deps.search.reader.activeBindings(groupKey)).length > 0)
    return { state: "virtual", groupId: null, name: null };
  const archived = rows.find((row) => row.lifecycle === "archived");
  if (archived !== undefined)
    return {
      state: "archived",
      groupId: archived.groupId,
      name: archived.name,
    };
  return { state: "none", groupId: null, name: null };
}

interface CollapseInput {
  readonly fromGroupKey: string;
  readonly fromGroupId: string;
  readonly targetGroupKey: string;
}

async function landOrThrow(deps: OpsGroupBindingDependencies, groupKey: string): Promise<string> {
  const landed = await deps.land(groupKey);
  if (!landed.ok) throw new OpsGroupCollapseError(landed.error);
  return landed.value;
}

/** 合并：落地目标 → 源群归档 + 跳转 → 登记退休（顺序保证任一步失败后再 Merge into 一次能补完）。 */
async function collapseInto(
  deps: OpsGroupBindingDependencies,
  input: CollapseInput,
): Promise<string> {
  const target = await opsGroupKeyState(deps, input.targetGroupKey);
  const targetGroupId =
    target.state === "active" && target.groupId !== null
      ? target.groupId
      : await landOrThrow(deps, input.targetGroupKey);
  const targetRow = await deps.search.reader.find(targetGroupId);
  const redirect = await deps.redirect(input.fromGroupId, {
    groupId: targetGroupId,
    name: targetRow?.name ?? input.targetGroupKey,
  });
  if (!redirect.ok) throw new OpsGroupCollapseError(redirect.error);
  await deps.bindings.retire(input.fromGroupKey, deps.now, targetGroupId);
  return targetGroupId;
}

type CollapseOutcome =
  | { readonly collapse: "done"; readonly targetGroupId: string }
  | { readonly collapse: "failed"; readonly error: string };

/** 合并环节带审计兜底：失败也写一条 `collapse: failed` 的审计再上抛。 */
async function collapseAudited(
  deps: OpsGroupBindingDependencies,
  input: CollapseInput,
  audit: (collapse: CollapseOutcome) => Promise<void>,
): Promise<string> {
  let targetGroupId: string;
  try {
    targetGroupId = await collapseInto(deps, input);
  } catch (error) {
    await audit({
      collapse: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  await audit({ collapse: "done", targetGroupId });
  return targetGroupId;
}

/**
 * 改绑（Move to group）/ 拆分（Split）：勾选的市场改指目标群键，写 `source = operator`。
 * 不落地任何群：虚群的绑定直接写（新群键在有人加入时按模板落地）。已落地的源群因此没有市场了 = 合并（归档 + 跳转）。
 */
export async function moveOpsGroupBindings(
  deps: OpsGroupBindingDependencies,
  input: {
    readonly action: Exclude<GroupBindingAction, "merge">;
    readonly fromGroupKey: string;
    readonly targetGroupKey: string;
    readonly marketRefs: readonly string[];
  },
): Promise<
  OpsGroupBindingOutcome<{
    readonly moved: number;
    readonly archived: boolean;
    readonly targetGroupId: string | null;
  }>
> {
  const marketRefs = [...new Set(input.marketRefs)];
  const markets = marketRefs.map((marketRef) => ({
    marketRef,
    market: parseGroupMarketRef(marketRef),
  }));
  if (markets.some(({ market }) => market === null)) return { ok: false, error: "INVALID_MARKET" };
  const [source, target] = await Promise.all([
    opsGroupKeyState(deps, input.fromGroupKey),
    opsGroupKeyState(deps, input.targetGroupKey),
  ]);
  if (source.state !== "active" && source.state !== "virtual")
    return { ok: false, error: "GROUP_NOT_FOUND" };
  const denial = groupBindingDenialOf({
    action: input.action,
    fromGroupKey: input.fromGroupKey,
    targetGroupKey: input.targetGroupKey,
    target: target.state,
  });
  if (denial !== null) return { ok: false, error: denial };

  // 勾选的市场此刻必须归源群：有落库绑定看绑定，没有看现算解析（虚群的绑定还没落库）。
  const [bound, universe] = await Promise.all([
    deps.bindings.activeBindings(marketRefs),
    deps.universe(),
  ]);
  const stored: string[] = [];
  const computed: string[] = [];
  for (const { marketRef, market } of markets) {
    const boundKey = bound.get(marketRef);
    if (boundKey !== undefined) {
      if (boundKey !== input.fromGroupKey) return { ok: false, error: "BINDING_NOT_FOUND" };
      stored.push(marketRef);
      continue;
    }
    const resolved =
      universe === null || market === null
        ? null
        : (resolveMarketGroup(market, universe, null)?.groupKey ?? null);
    if (resolved !== input.fromGroupKey) return { ok: false, error: "BINDING_NOT_FOUND" };
    computed.push(marketRef);
  }

  let moved: number;
  try {
    moved = await deps.bindings.assign({
      fromGroupKey: input.fromGroupKey,
      toGroupKey: input.targetGroupKey,
      stored,
      computed,
      now: deps.now,
    });
  } catch (error) {
    if (error instanceof BindingConflictError) return { ok: false, error: "BINDING_CONFLICT" };
    throw error;
  }

  const audit = (extra: Record<string, unknown>) =>
    deps.audit({
      action: input.action === "split" ? "group.bindings.split" : "group.bindings.move",
      targetKind: "group_key",
      targetId: input.fromGroupKey,
      detail: {
        targetGroupKey: input.targetGroupKey,
        marketRefs,
        moved,
        ...extra,
      },
    });
  const fromGroupId = source.state === "active" ? source.groupId : null;
  if (fromGroupId === null || (await deps.bindings.marketRefs(input.fromGroupKey)).length > 0) {
    await audit({ archived: false });
    return {
      ok: true,
      value: { moved, archived: false, targetGroupId: target.groupId },
    };
  }
  const targetGroupId = await collapseAudited(
    deps,
    {
      fromGroupKey: input.fromGroupKey,
      fromGroupId,
      targetGroupKey: input.targetGroupKey,
    },
    (collapse) => audit({ archived: collapse.collapse === "done", ...collapse }),
  );
  return { ok: true, value: { moved, archived: true, targetGroupId } };
}

/**
 * 合并 A → B（Merge into）：A 的全部绑定改指 B（recurring 系列之后的每一期也跟随）、A 归档 + 群头「Moved to B」；
 * 不搬历史、不迁成员（ADR-0280 §3）。改绑后合并环节失败的群（已无绑定、仍活着）再合并一次即补完。
 */
export async function mergeOpsGroupKey(
  deps: OpsGroupBindingDependencies,
  input: { readonly fromGroupKey: string; readonly targetGroupKey: string },
): Promise<
  OpsGroupBindingOutcome<{
    readonly moved: number;
    readonly targetGroupId: string;
  }>
> {
  const [source, target] = await Promise.all([
    opsGroupKeyState(deps, input.fromGroupKey),
    opsGroupKeyState(deps, input.targetGroupKey),
  ]);
  const fromGroupId = source.state === "active" ? source.groupId : null;
  if (fromGroupId === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  const denial = groupBindingDenialOf({
    action: "merge",
    fromGroupKey: input.fromGroupKey,
    targetGroupKey: input.targetGroupKey,
    target: target.state,
  });
  if (denial !== null) return { ok: false, error: denial };
  const moved = await deps.bindings.assignAll({
    fromGroupKey: input.fromGroupKey,
    toGroupKey: input.targetGroupKey,
    now: deps.now,
  });
  const targetGroupId = await collapseAudited(
    deps,
    {
      fromGroupKey: input.fromGroupKey,
      fromGroupId,
      targetGroupKey: input.targetGroupKey,
    },
    (collapse) =>
      deps.audit({
        action: "group.merge",
        targetKind: "group",
        targetId: fromGroupId,
        detail: { targetGroupKey: input.targetGroupKey, moved, ...collapse },
      }),
  );
  return { ok: true, value: { moved, targetGroupId } };
}
