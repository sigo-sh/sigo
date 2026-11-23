// 市场 → 自动群的入口用例（ADR-0280 §2 §4，SIGLA-2298）：按市场找群（预览 / 群链接 `/groups/market/<market>`）与
// 首次加入即落地。跨群不变量在 D1（群键唯一、绑定、模板），群本身在群 DO；HL 市场快照经端口注入
// （apps/server 用 perps / spot / outcome 三道 `/server` 门拼）。
import type {
  AutoGroupTemplate,
  AutoGroupTemplateKind,
} from "../../domain/group/autoGroupTemplate";
import { groupChannelIdOf, groupIdOf } from "../../domain/group/groupIdentity";
import {
  formatGroupMarketRef,
  groupKeyOrigin,
  groupKeyVirtualProfile,
  marketsBoundToGroupKey,
  parseGroupMarketRef,
  resolveMarketGroup,
  type GroupMarketUniverse,
} from "../../domain/group/groupMarketBinding";
import type { GroupMemberSnapshotInput } from "../../domain/standing/socialStanding";
import type {
  GroupHttpError,
  MarketGroupJoinResponse,
  MarketGroupResponse,
  MarketGroupsResponse,
  MarketGroupSummary,
} from "../../domain/value-objects/groupProtocol";
import type { GroupHost } from "./entry/groupEntry";
import type { GroupAuthorityView } from "./groupAuthority";
import type { GroupOutcome } from "./groupOutcome";

/** D1 里的自动群登记（群键唯一 + 市场绑定）。 */
export interface AutoGroupRegistry {
  /** 市场当前（未关闭）的绑定 → 群键；没有 = null。 */
  activeBinding(marketRef: string): Promise<string | null>;
  /** 已落地的群键 → groupId；没落地 = null。 */
  groupIdOf(groupKey: string): Promise<string | null>;
  /**
   * 幂等认领群键：`INSERT … ON CONFLICT(group_key) DO NOTHING` + 回读——并发两人首次加入，回读到的是同一个 groupId。
   */
  claim(input: {
    readonly groupKey: string;
    readonly groupId: string;
    readonly templateKind: AutoGroupTemplateKind;
    readonly now: string;
  }): Promise<string>;
  /** 写自动绑定（已有未关闭绑定的市场不动：绑定是粘性的）。 */
  bind(groupKey: string, marketRefs: readonly string[], now: string): Promise<void>;
}

export interface MarketGroupsDependencies {
  /** 是否已设用户名（ADR-0278 §4）。 */
  readonly users: { isNamed(userId: string): Promise<boolean> };
  readonly host: Pick<GroupHost, "view" | "preview" | "join" | "materialize">;
  /** 成员快照（与群入口同一个：`GroupEntryService.snapshotOf`）。 */
  readonly snapshotOf: (
    userId: string,
    nowMs: number,
  ) => Promise<GroupOutcome<GroupMemberSnapshotInput>>;
  /** ULID 生成（测试可钉）。 */
  readonly newUlid: () => string;
  /** 按调用现取（SOCIAL_DB 未绑定时由壳在真用到时失败）。 */
  readonly registry: () => AutoGroupRegistry;
  /** 当前版本模板（读失败由实现退回内置 v1，不上抛）。 */
  readonly template: (kind: AutoGroupTemplateKind) => Promise<AutoGroupTemplate>;
  /** 三个 context 的市场快照（实现方缓存；读不到由实现决定怎么失败）。 */
  readonly universe: () => Promise<GroupMarketUniverse>;
}

export interface MarketGroupsService {
  /** 按市场找群（与身份无关）。 */
  read(rawMarket: string): Promise<MarketGroupResponse>;
  /** 批量版（ADR-0284 §5「我的市场」）：按请求顺序回，只到成员数 / 在线数。 */
  summaries(markets: readonly string[]): Promise<MarketGroupsResponse>;
  /** 加入；虚群首次加入即落地（幂等）。不可交易的市场没有群 → GROUP_NOT_FOUND。 */
  join(
    actorId: string,
    rawMarket: string,
    nowMs: number,
  ): Promise<GroupOutcome<MarketGroupJoinResponse, GroupHttpError>>;
  /** 运营在虚群上动手时先落地（不加成员）。 */
  materializeByKey(
    groupKey: string,
    nowMs: number,
  ): Promise<
    GroupOutcome<{ readonly groupId: string; readonly materialized: boolean }, GroupHttpError>
  >;
  /** 运营改绑 / 合并让源群空了时落地目标群键（元数据解析不到也按群键本身落地）。 */
  landForOps(groupKey: string, nowMs: number): Promise<GroupOutcome<string, GroupHttpError>>;
}

const NONE: MarketGroupResponse = {
  state: "none",
  groupId: null,
  name: null,
  origin: null,
  official: false,
  memberCount: 0,
  onlineCount: 0,
  messages: [],
  headSeq: 0,
};

/**
 * 一个市场此刻对应的群：已落地的给 groupId 与群视图，没落地的给现算资料（虚群）。
 * 「D1 已认领、群 DO 还没建」（认领后落地失败 / isolate 中途死掉）按虚群处理：下一次加入照常走落地，
 * `claim` 回读到同一个 groupId、群 DO 按群键幂等补建，不会把这个市场的群永久卡死。
 */
type Located =
  | { readonly kind: "none" }
  | {
      readonly kind: "materialized";
      readonly groupKey: string;
      readonly groupId: string;
      readonly view: GroupAuthorityView;
    }
  | {
      readonly kind: "virtual";
      readonly groupKey: string;
      readonly origin: "asset" | "outcome";
      readonly name: string;
      readonly official: boolean;
      readonly universe: GroupMarketUniverse;
    };

type VirtualGroup = Extract<Located, { readonly kind: "virtual" }>;

/** 市场 → 自动群服务（SIG-42，ADR-0280 §2 §4）：按市场找群、加入即落地、运营落地。拒绝用结果联合，HTTP 映射留在壳。 */
export function createMarketGroups(deps: MarketGroupsDependencies): MarketGroupsService {
  async function locate(rawMarket: string): Promise<Located> {
    const ref = parseGroupMarketRef(rawMarket);
    if (ref === null) return { kind: "none" };
    const market = formatGroupMarketRef(ref);
    // 规则 1：持久化的绑定（落地时写的自动绑定与运营覆盖）说了算，不再看 HL 元数据怎么变（§2 粘性）。
    const bound = await deps.registry().activeBinding(market);
    if (bound !== null) {
      const groupId = await deps.registry().groupIdOf(bound);
      const view = groupId === null ? null : await deps.host.view(groupId, null);
      if (groupId !== null && view !== null)
        return { kind: "materialized", groupKey: bound, groupId, view };
    }
    const universe = await deps.universe();
    const resolved = resolveMarketGroup(ref, universe, bound);
    if (resolved === null) return { kind: "none" };
    // 同一群键可能已经经别的市场落地（比如先有人从 BTC perp 进了群，再从 UBTC 现货打开）。
    const groupId = await deps.registry().groupIdOf(resolved.groupKey);
    const view = groupId === null ? null : await deps.host.view(groupId, null);
    if (groupId !== null && view !== null)
      return { kind: "materialized", groupKey: resolved.groupKey, groupId, view };
    return { kind: "virtual", ...resolved, universe };
  }

  /** 认领群键 → 群 DO 按群键幂等建群。认领输家拿到赢家的 groupId，群 DO 判谁先到，另一方 `materialized = false`。 */
  async function claimAndMaterialize(
    profile: {
      readonly groupKey: string;
      readonly origin: "asset" | "outcome";
      readonly name: string;
      readonly official: boolean;
    },
    nowMs: number,
  ): Promise<
    GroupOutcome<{ readonly groupId: string; readonly materialized: boolean }, GroupHttpError>
  > {
    const now = new Date(nowMs).toISOString();
    const template = await deps.template(profile.origin);
    const groupId = await deps.registry().claim({
      groupKey: profile.groupKey,
      groupId: groupIdOf(deps.newUlid()),
      templateKind: profile.origin,
      now,
    });
    const outcome = await deps.host.materialize(groupId, {
      groupId,
      groupKey: profile.groupKey,
      origin: profile.origin,
      name: profile.name,
      official: profile.official,
      template,
      defaultChannelId: groupChannelIdOf(deps.newUlid()),
      staffChannelId: groupChannelIdOf(deps.newUlid()),
      rulesMessageId: deps.newUlid(),
      now,
      nowMs,
    });
    if (!outcome.ok) return outcome;
    return { ok: true, value: { groupId, materialized: outcome.value.materialized } };
  }

  /** 虚群落地（ADR-0280 §4）：落地后持久化此刻解析到这个群键的全部可交易市场（§2）。 */
  async function materializeVirtual(
    located: Omit<VirtualGroup, "kind">,
    nowMs: number,
  ): Promise<
    GroupOutcome<{ readonly groupId: string; readonly materialized: boolean }, GroupHttpError>
  > {
    const landed = await claimAndMaterialize(located, nowMs);
    if (!landed.ok) return landed;
    await deps
      .registry()
      .bind(
        located.groupKey,
        marketsBoundToGroupKey(located.groupKey, located.universe),
        new Date(nowMs).toISOString(),
      );
    return landed;
  }

  async function read(rawMarket: string): Promise<MarketGroupResponse> {
    const located = await locate(rawMarket);
    if (located.kind === "none") return NONE;
    if (located.kind === "virtual")
      return {
        state: "virtual",
        groupId: null,
        name: located.name,
        origin: located.origin,
        official: located.official,
        memberCount: 0,
        onlineCount: 0,
        messages: [],
        headSeq: 0,
      };
    const { view } = located;
    // 预览与身份无关（ADR-0284 §1）：群 DO 只读默认频道最新 3 条 + 扇出在线数。
    const preview = await deps.host.preview(located.groupId);
    return {
      state: view.archived ? "archived" : "active",
      groupId: located.groupId,
      name: view.name,
      origin: view.origin === "user" ? null : view.origin,
      official: view.official,
      memberCount: view.memberCount,
      onlineCount: preview?.onlineCount ?? 0,
      messages: preview?.messages ?? [],
      headSeq: preview?.headSeq ?? 0,
    };
  }

  async function materializeByKey(
    groupKey: string,
    nowMs: number,
  ): Promise<
    GroupOutcome<{ readonly groupId: string; readonly materialized: boolean }, GroupHttpError>
  > {
    const existing = await deps.registry().groupIdOf(groupKey);
    if (existing !== null && (await deps.host.view(existing, null)) !== null)
      return { ok: true, value: { groupId: existing, materialized: false } };
    const universe = await deps.universe();
    const profile = groupKeyVirtualProfile(groupKey, universe);
    if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
    return materializeVirtual(
      {
        groupKey,
        origin: profile.origin,
        name: profile.name,
        official: profile.official,
        universe,
      },
      nowMs,
    );
  }

  return {
    read,

    /** 复用单市场的解析与群 DO 读，响应与身份无关（壳按自己的收件箱标「已加入」）。 */
    async summaries(markets) {
      const items = await Promise.all(
        markets.map(async (market): Promise<MarketGroupSummary> => {
          const group = await read(market);
          return {
            market,
            state: group.state,
            groupId: group.groupId,
            name: group.name,
            origin: group.origin,
            official: group.official,
            memberCount: group.memberCount,
            onlineCount: group.onlineCount ?? 0,
          };
        }),
      );
      return { items };
    },

    async join(actorId, rawMarket, nowMs) {
      if (!(await deps.users.isNamed(actorId))) return { ok: false, error: "USERNAME_REQUIRED" };
      // 撤权中不能加入新群（ADR-0282 §8）；信任档 / 同意随快照写进成员行（SIGLA-2302）。
      const snapshot = await deps.snapshotOf(actorId, nowMs);
      if (!snapshot.ok) return snapshot;
      if (snapshot.value.suspended) return { ok: false, error: "SOCIAL_SUSPENDED" };
      const located = await locate(rawMarket);
      if (located.kind === "none") return { ok: false, error: "GROUP_NOT_FOUND" };
      let groupId: string;
      let materialized = false;
      if (located.kind === "materialized") {
        groupId = located.groupId;
      } else {
        const landed = await materializeVirtual(located, nowMs);
        if (!landed.ok) return landed;
        ({ groupId, materialized } = landed.value);
      }
      const joined = await deps.host.join(groupId, {
        userId: actorId,
        now: new Date(nowMs).toISOString(),
        nowMs,
        snapshot: snapshot.value,
      });
      if (!joined.ok) return joined;
      return { ok: true, value: { groupId, role: joined.value.role, materialized } };
    },

    materializeByKey,

    /**
     * 先按 HL 元数据落地（同 `materializeByKey`）；只有运营绑定、元数据解析不到的群键，按群键本身落一个群
     * （群名取群键末段），与「运营动作即落地」同一语义（ADR-0280 §3 §4，SIGLA-2346）。认领与建群按群键幂等，重试安全。
     */
    async landForOps(groupKey, nowMs) {
      const byMetadata = await materializeByKey(groupKey, nowMs);
      if (byMetadata.ok) return { ok: true, value: byMetadata.value.groupId };
      const origin = groupKeyOrigin(groupKey);
      if (origin === null) return { ok: false, error: "GROUP_NOT_FOUND" };
      const landed = await claimAndMaterialize(
        {
          groupKey,
          origin,
          name: groupKey.slice(groupKey.lastIndexOf(":") + 1).slice(0, 40),
          official: false,
        },
        nowMs,
      );
      return landed.ok ? { ok: true, value: landed.value.groupId } : landed;
    },
  };
}
