import { z } from "zod";

import type { CustomObservation } from "../../domain/entities/customObservation";
import type {
  Deployment,
  DeploymentMode,
  DeploymentStatus,
} from "../../domain/entities/deployment";
import {
  botProvenance,
  USER_PROVENANCE,
  type Provenance,
  type StrategyScript,
  type StrategyVersion,
} from "../../domain/entities/strategy";
import {
  checkCustomObservationCode,
  CustomObservationContentSchema,
} from "../../domain/structured/customObservation";
import type { StructuredStrategyDefinition } from "../../domain/structured/definition";
import { pinnedRevisions } from "../../domain/structured/pinCustomObservations";
import {
  unknownObservationMarket,
  type UnknownObservationMarket,
} from "../archive/candleObservations";
import type {
  DeploymentRepository,
  ObservationLibraryRepository,
  StrategyRepository,
} from "../ports";
import { BotContextSchema } from "../requests";
import {
  appendCompiledVersion,
  compileVersionSource,
  type UseCaseDeps,
  type VersionSaveDeps,
} from "../strategyScripts";

// 观察点库的用例（SIG-202，spec §14.8 / §14.9）：新建 / 修改只经 AI（Bot 的 strategy tool 走 `StrategyRpc`），App 只读库、看
// 「被哪些策略用」，以及把策略更新到新版观察点（存成新的策略版本）。库里改了不碰任何已有版本：版本里存的是保存时钉住的副本。

const content = CustomObservationContentSchema.shape;

/**
 * 新建或修改库里的一条：不给 `observationId` = 新建（修订 1），给了 = 追加下一个修订。修改要带 `baseRevision`（改的是读到的
 * 哪个修订，乐观锁）：库里已经有更新的修订就拒绝，免得两个对话互相覆盖。内容和库里最新修订完全相同时不追加。
 */
export const SaveCustomObservationRequestSchema = z
  .strictObject({
    observationId: z.uuid().optional(),
    baseRevision: z.number().int().min(1).optional(),
    name: content.name,
    description: content.description,
    output: content.output,
    inputs: content.inputs.default([]),
    code: content.code,
    bot: BotContextSchema.optional(),
  })
  .refine(
    (request) => (request.observationId === undefined) === (request.baseRevision === undefined),
    {
      message: "give baseRevision (the revision you read) together with observationId",
      path: ["baseRevision"],
    },
  );

/** 读库里的一条；不给修订号 = 最新的。 */
export const CustomObservationRequestSchema = z.strictObject({
  observationId: z.uuid(),
  revision: z.number().int().min(1).optional(),
});

/** 把策略最新版本里落后的观察点更新到库里最新修订（缺省全部），存成新版本。 */
const observationIds = z.array(z.uuid()).min(1).max(50).optional();
export const UpdateStrategyObservationsRequestSchema = z.strictObject({
  scriptId: z.uuid(),
  observationIds,
  bot: BotContextSchema.optional(),
});
/** HTTP `POST /scripts/:scriptId/observation-updates` 的请求体（策略 id 在路径里，出处记所有者自己）。 */
export const UpdateObservationsBodySchema = z.strictObject({ observationIds });

export type SaveCustomObservationRequest = z.output<typeof SaveCustomObservationRequestSchema>;
export type CustomObservationRequest = z.output<typeof CustomObservationRequestSchema>;
export type UpdateStrategyObservationsRequest = z.output<
  typeof UpdateStrategyObservationsRequestSchema
>;
export type UpdateObservationsBody = z.output<typeof UpdateObservationsBodySchema>;

/** 跑在某个版本上的部署（运行中 / 暂停中）。 */
export interface CustomObservationDeployment {
  readonly deploymentId: string;
  readonly mode: DeploymentMode;
  readonly status: DeploymentStatus;
}

/**
 * 一个策略版本在用这个观察点（稿的「Used by」）：每条策略的最新版本，以及在跑部署（运行中 / 暂停中）所用的版本，各一条；
 * 同一版既是最新又有部署时合成一条，两种来源分别由 `latestVersion` 与 `deployments` 标明。
 */
export interface CustomObservationUse {
  readonly scriptId: string;
  readonly scriptName: string;
  readonly versionId: string;
  readonly versionNumber: number;
  /** 这一版钉住的修订（同一条被几个观察点引用时取最旧的）。 */
  readonly revision: number;
  /** 钉住的修订比库里最新的旧：最新版本可以「更新到新版」存成新版本；部署要换版本才用得上新修订。 */
  readonly behind: boolean;
  /** 这一版是策略的最新版本。 */
  readonly latestVersion: boolean;
  /** 跑在这一版上的部署（运行中 / 暂停中）；没有为空。 */
  readonly deployments: readonly CustomObservationDeployment[];
}

/** 读库要的存储：观察点库与策略版本（同一个仓储），外加在跑的部署（「被谁用」）。 */
export interface ObservationLibraryDeps {
  readonly repository: StrategyRepository;
  readonly deployments: Pick<DeploymentRepository, "listActive">;
}

/** 库列表的一条：最新修订（不带代码）+ 读到哪些行情 + 被哪些策略用。 */
export interface CustomObservationListItem extends Omit<CustomObservation, "code"> {
  /** 代码直接读到的 DSL 行情 / 持仓全局名（`close`、`volume`、`strategy`…），给「Reads」用；绑定的输入另见 `inputs`。 */
  readonly reads: readonly string[];
  readonly usedBy: readonly CustomObservationUse[];
}

/** 一条的详情：某个修订（带代码，⋯ → View code）+ 库里最新的修订号。 */
export interface CustomObservationDetail extends CustomObservation {
  readonly reads: readonly string[];
  readonly usedBy: readonly CustomObservationUse[];
  readonly latestRevision: number;
}

/** 保存失败的一条问题：代码问题带 1 起的行列号（相对代码本身），`path` 是请求里的字段。 */
export interface CustomObservationIssue {
  readonly code: string;
  readonly path: readonly (string | number)[];
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

export type SaveCustomObservationResult =
  | { readonly ok: true; readonly observation: CustomObservationDetail }
  | { readonly ok: false; readonly error: "observation_not_found" }
  /** 改的不是库里最新的修订（别的对话先改了）：先读最新，再在它上面改。 */
  | { readonly ok: false; readonly error: "revision_conflict"; readonly latestRevision: number }
  | {
      readonly ok: false;
      readonly error: "invalid_observation";
      readonly issues: readonly CustomObservationIssue[];
    };

export type CustomObservationResult =
  | { readonly ok: true; readonly observation: CustomObservationDetail }
  | { readonly ok: false; readonly error: "observation_not_found" };

/** 「更新到新版」改了哪条观察点、从哪个修订到哪个。 */
export interface ObservationUpdate {
  readonly observationId: string;
  readonly name: string;
  readonly fromRevision: number;
  readonly toRevision: number;
}

type InvalidVersionContent = Extract<ReturnType<typeof compileVersionSource>, { ok: false }>;

export type UpdateStrategyObservationsResult =
  | {
      readonly ok: true;
      readonly script: StrategyScript;
      readonly version: StrategyVersion;
      readonly updates: readonly ObservationUpdate[];
    }
  /** `up_to_date`：选中的观察点在策略最新版本里都已是库里最新（或没被它引用）。 */
  | { readonly ok: false; readonly error: "script_not_found" | "up_to_date" }
  | InvalidVersionContent
  | UnknownObservationMarket;

function readsOf(observation: CustomObservation): readonly string[] {
  const checked = checkCustomObservationCode(observation.code, observation.inputs);
  return checked.ok ? checked.reads : [];
}

/** 每条策略的最新版本与在跑部署所用版本钉住的库引用 → 按库 ID 归拢成「被谁用」。 */
function usesByObservation(
  deps: ObservationLibraryDeps,
  latestRevision: (observationId: string) => number | undefined,
): ReadonlyMap<string, CustomObservationUse[]> {
  const { repository } = deps;
  const active = deps.deployments.listActive();
  const uses = new Map<string, CustomObservationUse[]>();
  for (const script of repository.listScripts()) {
    const versions = repository.listVersions(script.id);
    const latest = versions.at(-1);
    if (latest === undefined) continue;
    const deployed = new Map<string, Deployment[]>();
    for (const deployment of active) {
      if (deployment.scriptId !== script.id) continue;
      deployed.set(deployment.versionId, [
        ...(deployed.get(deployment.versionId) ?? []),
        deployment,
      ]);
    }
    // 最新版本在前，部署所用的旧版本按版本号从新到旧
    const used = versions.filter(({ id }) => id === latest.id || deployed.has(id)).reverse();
    for (const version of used) {
      const definition = repository.getVersion(version.id)?.definition;
      for (const [observationId, revision] of pinnedRevisions(definition)) {
        const list = uses.get(observationId) ?? [];
        list.push({
          scriptId: script.id,
          scriptName: script.name,
          versionId: version.id,
          versionNumber: version.number,
          revision,
          behind: revision < (latestRevision(observationId) ?? revision),
          latestVersion: version.id === latest.id,
          deployments: (deployed.get(version.id) ?? []).map(({ id, mode, status }) => ({
            deploymentId: id,
            mode,
            status,
          })),
        });
        uses.set(observationId, list);
      }
    }
  }
  return uses;
}

function detailOf(
  deps: ObservationLibraryDeps,
  observation: CustomObservation,
  latestRevision: number,
): CustomObservationDetail {
  const uses = usesByObservation(deps, (id) =>
    id === observation.id ? latestRevision : deps.repository.getCustomObservation(id)?.revision,
  );
  return {
    ...observation,
    reads: readsOf(observation),
    usedBy: uses.get(observation.id) ?? [],
    latestRevision,
  };
}

/** 库里全部自定义观察点（最新修订，按建立先后），每条带「被哪些策略用」。 */
export function listCustomObservations(deps: ObservationLibraryDeps): CustomObservationListItem[] {
  const observations = deps.repository.listCustomObservations();
  const latest = new Map(observations.map(({ id, revision }) => [id, revision]));
  const uses = usesByObservation(deps, (id) => latest.get(id));
  return observations.map((observation) => {
    const { code: _code, ...summary } = observation;
    return { ...summary, reads: readsOf(observation), usedBy: uses.get(observation.id) ?? [] };
  });
}

export function getCustomObservation(
  deps: ObservationLibraryDeps,
  request: CustomObservationRequest,
): CustomObservationResult {
  const latest = deps.repository.getCustomObservation(request.observationId);
  const observation =
    request.revision === undefined
      ? latest
      : deps.repository.getCustomObservation(request.observationId, request.revision);
  if (latest === null || observation === null) return { ok: false, error: "observation_not_found" };
  return { ok: true, observation: detailOf(deps, observation, latest.revision) };
}

function sameContent(
  observation: CustomObservation,
  request: SaveCustomObservationRequest,
): boolean {
  return (
    observation.name === request.name &&
    observation.description === request.description &&
    observation.output === request.output &&
    observation.code === request.code &&
    JSON.stringify(observation.inputs) === JSON.stringify(request.inputs)
  );
}

/**
 * 新建 / 修改库里的一条（只经 AI，spec §14.8）：代码先过与策略脚本同一套的静态校验，通过才追加修订。不改任何策略版本：
 * 用到它的策略要「更新到新版」才会存出新版本（回结果里的 `usedBy` 标出哪些落后了）。出处 = 请求带的 Bot 与对话。
 */
export function saveCustomObservation(
  deps: UseCaseDeps & ObservationLibraryDeps,
  request: SaveCustomObservationRequest,
): SaveCustomObservationResult {
  const existing =
    request.observationId === undefined
      ? undefined
      : deps.repository.getCustomObservation(request.observationId);
  if (existing === null) return { ok: false, error: "observation_not_found" };
  if (existing !== undefined && existing.revision !== request.baseRevision) {
    return { ok: false, error: "revision_conflict", latestRevision: existing.revision };
  }
  const checked = checkCustomObservationCode(request.code, request.inputs);
  if (!checked.ok) {
    return {
      ok: false,
      error: "invalid_observation",
      issues: checked.issues.map(({ line, column, message }) => ({
        code: "invalid_code",
        path: ["code"],
        line,
        column,
        message,
      })),
    };
  }
  if (existing !== undefined && sameContent(existing, request)) {
    return { ok: true, observation: detailOf(deps, existing, existing.revision) };
  }
  const { name, description, output, inputs, code } = request;
  const saved = deps.repository.appendCustomObservation({
    id: existing?.id ?? deps.newId(),
    savedAt: deps.now(),
    provenance: botProvenance(request.bot),
    name,
    description,
    output,
    inputs,
    code,
  });
  return { ok: true, observation: detailOf(deps, saved, saved.revision) };
}

/** 把定义里选中的 `custom` 引用改到库里最新修订；钉住的旧副本丢掉，保存时按新修订重新钉。 */
function definitionAtLatest(
  definition: StructuredStrategyDefinition,
  library: ObservationLibraryRepository,
  selected: ReadonlySet<string> | null,
): { readonly definition: unknown; readonly updates: readonly ObservationUpdate[] } {
  const updates = new Map<string, ObservationUpdate>();
  for (const [libraryId, revision] of pinnedRevisions(definition)) {
    if (selected !== null && !selected.has(libraryId)) continue;
    const latest = library.getCustomObservation(libraryId);
    if (latest === null || latest.revision <= revision) continue;
    updates.set(libraryId, {
      observationId: libraryId,
      name: latest.name,
      fromRevision: revision,
      toRevision: latest.revision,
    });
  }
  const observations = definition.observations.map((observation) => {
    const update = observation.kind === "custom" ? updates.get(observation.libraryId) : undefined;
    return update === undefined ? observation : { ...observation, revision: update.toRevision };
  });
  const { customObservations: _pinned, ...authored } = definition;
  return { definition: { ...authored, observations }, updates: [...updates.values()] };
}

/**
 * 「更新到新版观察点」（spec §14.9）：以策略的最新版本为底，把落后的自定义观察点改到库里最新修订，存成新的策略版本。旧版本、
 * 钉在旧版本上的回测与部署都不动；部署要换到新版本仍须所有者明确确认（换版本入口）。编写入口（Bot）用：出处 = 请求带的 Bot。
 */
export function updateStrategyObservations(
  deps: VersionSaveDeps,
  { scriptId, observationIds, bot }: UpdateStrategyObservationsRequest,
): Promise<UpdateStrategyObservationsResult> {
  return applyObservationUpdates(deps, scriptId, observationIds, botProvenance(bot));
}

/** 同上，所有者在 App 里点「Update」（HTTP）：出处记所有者自己。 */
export function updateStrategyObservationsFromApp(
  deps: VersionSaveDeps,
  scriptId: string,
  { observationIds }: UpdateObservationsBody,
): Promise<UpdateStrategyObservationsResult> {
  return applyObservationUpdates(deps, scriptId, observationIds, USER_PROVENANCE);
}

async function applyObservationUpdates(
  deps: VersionSaveDeps,
  scriptId: string,
  observationIds: readonly string[] | undefined,
  provenance: Provenance | null,
): Promise<UpdateStrategyObservationsResult> {
  const script = deps.repository.getScript(scriptId);
  if (script === null) return { ok: false, error: "script_not_found" };
  const latest = deps.repository.listVersions(script.id).at(-1);
  const base = latest === undefined ? null : deps.repository.getVersion(latest.id);
  if (base?.definition === undefined) return { ok: false, error: "up_to_date" };
  const selected = observationIds === undefined ? null : new Set(observationIds);
  const { definition, updates } = definitionAtLatest(base.definition, deps.repository, selected);
  if (updates.length === 0) return { ok: false, error: "up_to_date" };
  const compiled = compileVersionSource({ definition }, deps.repository);
  if (!compiled.ok) return compiled;
  // 新修订的代码可能读别的币：同保存版本，先确认归档里有（SIG-200）
  const unknown = await unknownObservationMarket(deps.archive, compiled.compiled.compiled);
  const current = deps.repository.getScript(scriptId);
  if (current === null) return { ok: false, error: "script_not_found" };
  if (unknown !== null) return unknown;
  const version = appendCompiledVersion(
    deps,
    script.id,
    { ...compiled, origin: { kind: "user" } },
    provenance,
  );
  return { ok: true, script: current, version, updates };
}
