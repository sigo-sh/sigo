import { credentialRejectReason } from "@sigla/bot/server";
import {
  CreateRoutineRequestSchema,
  RoutineService,
  type RoutineServiceDeps,
  type RoutineTradeGrants,
} from "@sigla/routines/server";
import { routineAutoTradeBudgetOf } from "@sigla/trade-execution/server";

import type { OwnerStores } from "../../src/owner/ownerStores";
import { OWNER_TEMPLATES, type OwnerTemplate } from "../../src/owner/ownerTemplates";
import { createConnectorConditionReader, createRoutineHost } from "../../src/owner/routineHost";
import {
  FromTemplateRequestSchema,
  TemplateInstantiationService,
} from "../../src/owner/templateInstantiation";
import { SCHEDULE, setup } from "./ownerStoresHarness";

/**
 * Routine 交易授权的替身（SIG-91：授权与已花在交易执行环境）：bot 侧用例里没有执行环境，授权记在 `grants`（routineId → 预算），已花按「一分没花」回。
 * 不要授权的用例用 `noTradeGrants`。`reachable.value = false` 模拟执行环境不可达（`list` 回 null，SIG-47）。
 */
export function tradeGrantsReplica(grants: Map<string, string> = new Map()): {
  readonly grants: Map<string, string>;
  readonly reachable: { value: boolean };
  readonly tradeGrants: RoutineTradeGrants;
} {
  const reachable = { value: true };
  return {
    grants,
    reachable,
    tradeGrants: {
      list: (routineIds) =>
        Promise.resolve(
          !reachable.value
            ? null
            : routineIds.flatMap((routineId) => {
                const budgetUsd = grants.get(routineId);
                return budgetUsd === undefined
                  ? []
                  : [
                      {
                        ...routineAutoTradeBudgetOf(budgetUsd, []),
                        routineId,
                        since: "2026-10-24T08:00:00.000Z",
                      },
                    ];
              }),
        ),
      revoke: (routineId) => {
        grants.delete(routineId);
        return Promise.resolve();
      },
    },
  };
}

type ServiceOverrides = Omit<RoutineServiceDeps, "host" | "connectors" | "templates"> & {
  readonly db: OwnerStores;
  readonly templates?: readonly OwnerTemplate[];
};

const TEMPLATE_CONTEXT = new WeakMap<
  RoutineService,
  { readonly db: OwnerStores; readonly templates: readonly OwnerTemplate[] | undefined }
>();

/** 核心装配好宿主 / 连接 / skills 端口的 RoutineService（与 `apps/bot` 的装配同源）；`db` 是核心仓储，routines 自己只认其中的 routines 那一份。 */
export function routineServiceOf(deps: ServiceOverrides): RoutineService {
  const service = new RoutineService({
    ...deps,
    templates: deps.templates ?? OWNER_TEMPLATES,
    host: createRoutineHost(deps.db),
    connectors: createConnectorConditionReader(deps.db),
  });
  TEMPLATE_CONTEXT.set(service, { db: deps.db, templates: deps.templates });
  return service;
}

/** 模板实例化（核心的编排用例，ADR-0327 规则四）：跨 Bot / connectors / skills / routines，所以不在 `RoutineService` 上。 */
export function instantiateTemplate(
  service: RoutineService,
  request: ReturnType<typeof FromTemplateRequestSchema.parse>,
  limits: { readonly maxActive: number },
) {
  const context = TEMPLATE_CONTEXT.get(service);
  if (context === undefined) throw new Error("service was not built by routineServiceOf");
  return new TemplateInstantiationService({
    db: context.db,
    routines: service,
    accessRejection: byokAccess(context.db),
    ...(context.templates === undefined ? {} : { templates: context.templates }),
  }).instantiate(request, limits);
}

export const noTradeGrants: RoutineTradeGrants = tradeGrantsReplica().tradeGrants;

// RoutineService 单测共用的主缝摆设：真实 schema + repository（node:sqlite 替身），只把 schedule / 条件端口换成记录器。
// 起始时刻 2026-10-24T08:00Z = 柏林 10:00（CEST）；10-25 03:00 起柏林回到 CET（UTC+1）。

export const LIMITS = { maxActive: 20 };

/** 单测默认生效式：模型接入可用、所有者活跃、平台未暂停。 */
export const ACTIVE_ACTIVATION = {
  modelAccess: "ok" as const,
  ownerStatus: "active" as const,
  access: "ok" as const,
};

/** 条件触发器侧端口的记录器：节拍对齐次数 + 当次主 DEX 币集合（null = 读 meta 失败）。 */
export function conditionPorts(coins: readonly string[] | null = ["BTC", "ETH"]) {
  const ports = {
    syncs: 0,
    syncTicks: () => {
      ports.syncs += 1;
      return Promise.resolve();
    },
    perpCoins: () =>
      coins === null
        ? Promise.reject(new Error("429 Too Many Requests"))
        : Promise.resolve(new Set(coins)),
  };
  return ports;
}
/** 单测按 BYOK 口径摆：模型接入可用 = 凭证可用（托管口径由 apps/bot 集成测试覆盖）。 */
export function byokAccess(repos: Pick<ReturnType<typeof setup>["repos"], "modelCredential">) {
  return () => Promise.resolve(credentialRejectReason(repos.modelCredential.forSlot("chat")));
}

export const START = "2026-10-24T08:00:00.000Z";

export function harness(
  templates?: readonly OwnerTemplate[],
  coins?: readonly string[] | null,
  desktopNodes?: readonly {
    readonly nodeId: string;
    readonly name: string;
    readonly enabled: boolean;
  }[],
  /** 发布闸关着的 connector（SIG-21，现读）；缺省 = 都开着。 */
  closedConnectors?: RoutineServiceDeps["closedConnectors"],
) {
  const db = setup();
  const armed = new Map<string, string>();
  const conditions = conditionPorts(coins);
  const { grants, reachable, tradeGrants } = tradeGrantsReplica();
  let runSeq = 0;
  const service = routineServiceOf({
    db: db.repos,
    tradeGrants,
    conditions,
    activation: () => Promise.resolve(ACTIVE_ACTIVATION),
    alarms: {
      arm: (routineId, fireAt) => {
        armed.set(routineId, fireAt);
        return Promise.resolve();
      },
      disarm: (routineId) => {
        armed.delete(routineId);
        return Promise.resolve();
      },
    },
    now: () => new Date(START),
    newRunId: () => `run-${String((runSeq += 1))}`,
    ...(templates === undefined ? {} : { templates }),
    ...(desktopNodes === undefined ? {} : { desktopNodes: () => desktopNodes }),
    ...(closedConnectors === undefined ? {} : { closedConnectors }),
  });
  return { ...db, service, armed, conditions, grants, grantsReachable: reachable };
}

export function form(overrides: Record<string, unknown> = {}) {
  return CreateRoutineRequestSchema.parse({
    name: "Morning brief",
    task: "Summarize the market",
    trigger: SCHEDULE,
    ...overrides,
  });
}

export function connect(repos: ReturnType<typeof setup>["repos"]): string {
  const credentialId = repos.modelCredential.add({
    provider: "deepseek",
    region: null,
    keyLast4: "abcd",
    sealedKey: {
      keyCiphertext: new Uint8Array([1]),
      keyNonce: new Uint8Array([2]),
      dekWrapped: new Uint8Array([3]),
      kekVersion: 1,
    },
  });
  const choice = { credentialId, modelId: "deepseek-v4-pro" };
  repos.modelSlots.set({ chat: choice, check: choice });
  return credentialId;
}
