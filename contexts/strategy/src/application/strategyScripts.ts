import {
  USER_PROVENANCE,
  type Provenance,
  type StoredRunConfig,
  type StrategyScript,
  type StrategyVersion,
  type StrategyVersionSummary,
  type VersionOrigin,
} from "../domain/entities/strategy";
import { compileScript, type CompileResult } from "../domain/script/compileScript";
import type { ScriptIssue } from "../domain/signal/scriptError";
import { compileStructuredStrategy } from "../domain/structured/compileDefinition";
import type {
  InvalidStructuredStrategy,
  StructuredStrategyDefinition,
} from "../domain/structured/definition";
import { pinCustomObservations } from "../domain/structured/pinCustomObservations";
import { officialTemplate } from "../domain/templates/officialTemplates";
import type { RunConfig } from "../domain/value-objects/runConfig";
import { DSL_VERSION } from "../domain/value-objects/versions";
import {
  unknownObservationMarket,
  type UnknownObservationMarket,
} from "./archive/candleObservations";
import type {
  DeploymentRepository,
  MarketArchive,
  ObservationLibraryRepository,
  StrategyRepository,
} from "./ports";
import type { CreateScriptRequest, SaveVersionRequest } from "./requests";

// 策略脚本 / 版本 / 运行配置的用例（所有者 DO 内调用）。版本只追加：每次保存生成新版本，旧版本没有改写入口。

export interface Clock {
  now(): number;
}

export interface IdGenerator {
  newId(): string;
}

export interface UseCaseDeps extends Clock, IdGenerator {
  readonly repository: StrategyRepository;
}

export interface VersionSaveDeps extends UseCaseDeps {
  readonly archive: Pick<MarketArchive, "market">;
}

export interface ScriptDetail {
  readonly script: StrategyScript;
  readonly versions: readonly StrategyVersionSummary[];
  readonly runConfigs: readonly StoredRunConfig[];
}

export type ScriptNotFound = { readonly ok: false; readonly error: "script_not_found" };

export type DeleteScriptResult =
  | { readonly ok: true }
  | ScriptNotFound
  | { readonly ok: false; readonly error: "strategy_has_active_deployments" };

export type SaveVersionResult =
  | { readonly ok: true; readonly version: StrategyVersion }
  | { readonly ok: false; readonly error: "script_not_found" | "template_not_found" }
  | InvalidVersionContent
  | UnknownObservationMarket;

type InvalidVersionContent =
  | InvalidStructuredStrategy
  | {
      readonly ok: false;
      readonly error: "invalid_script";
      /** 静态校验的全部问题（行列号从 1 起）。 */
      readonly issues: readonly ScriptIssue[];
    };

type VersionSource = {
  readonly source: string;
  readonly definition?: StructuredStrategyDefinition;
};
type CompiledVersionSource =
  | ({ readonly ok: true; readonly compiled: Extract<CompileResult, { ok: true }> } & VersionSource)
  | InvalidVersionContent;

/** 有观察点库时（所有者的保存入口），结构化定义先钉住引用到的库副本再编译（SIG-202）。 */
export function compileVersionSource(
  content: { readonly source: string } | { readonly definition: unknown },
  library?: ObservationLibraryRepository,
): CompiledVersionSource {
  let version: VersionSource;
  if ("definition" in content) {
    const definition =
      library === undefined
        ? content.definition
        : pinCustomObservations(content.definition, (id, revision) =>
            library.getCustomObservation(id, revision),
          );
    const generated = compileStructuredStrategy(definition);
    if (!generated.ok) return generated;
    version = { source: generated.source, definition: generated.definition };
  } else {
    version = { source: content.source };
  }
  const compiled = compileScript(version.source, { structured: version.definition !== undefined });
  return compiled.ok
    ? { ok: true, ...version, compiled }
    : { ok: false, error: "invalid_script", issues: compiled.issues };
}

export function createScript(deps: UseCaseDeps, request: CreateScriptRequest): StrategyScript {
  const script: StrategyScript = {
    id: deps.newId(),
    name: request.name,
    description: request.description,
    createdAt: deps.now(),
  };
  deps.repository.createScript(script);
  return script;
}

/** 与部署启停共用队列，保证检查活跃部署与标记删除之间不会插入新部署。 */
export function deleteScript(
  deps: Clock & {
    readonly repository: StrategyRepository;
    readonly deployments: DeploymentRepository;
  },
  scriptId: string,
): DeleteScriptResult {
  if (deps.repository.getScript(scriptId) === null) return { ok: false, error: "script_not_found" };
  if (deps.deployments.listActive().some((deployment) => deployment.scriptId === scriptId)) {
    return { ok: false, error: "strategy_has_active_deployments" };
  }
  deps.repository.softDeleteScript(scriptId, deps.now());
  return { ok: true };
}

export function scriptDetail(deps: UseCaseDeps, scriptId: string): ScriptDetail | null {
  const script = deps.repository.getScript(scriptId);
  if (script === null) return null;
  return {
    script,
    versions: deps.repository.listVersions(scriptId),
    runConfigs: deps.repository.listRunConfigs(scriptId),
  };
}

/**
 * 保存新版本：官方模板、结构化定义、手写源码都走静态校验和转译（ADR-0225 第 4 条），参数声明静态取出，源码和产物一起存。
 * 不执行脚本——Workers 里不能求值，不可信代码只在沙箱里跑（SIGLA-1870）。这是策略页（HTTP）的入口：出处记「所有者自己」
 *（SIGLA-2187）。
 */
export async function saveVersion(
  deps: VersionSaveDeps,
  scriptId: string,
  request: SaveVersionRequest,
): Promise<SaveVersionResult> {
  if (deps.repository.getScript(scriptId) === null) return { ok: false, error: "script_not_found" };
  let content: CompiledVersionSource;
  let origin: VersionOrigin = { kind: "user" };
  if ("templateId" in request) {
    const template = officialTemplate(request.templateId);
    if (template === undefined) return { ok: false, error: "template_not_found" };
    content = compileVersionSource(template);
    origin = { kind: "official_template", templateId: template.id };
  } else {
    content = compileVersionSource(request, deps.repository);
  }
  if (!content.ok) return content;
  const unknown = await unknownObservationMarket(deps.archive, content.compiled.compiled);
  if (deps.repository.getScript(scriptId) === null) return { ok: false, error: "script_not_found" };
  if (unknown !== null) return unknown;
  return {
    ok: true,
    version: appendCompiledVersion(deps, scriptId, { ...content, origin }, USER_PROVENANCE),
  };
}

/** 校验转译通过的源码落成该脚本的下一个版本（源码与产物一起存），记下谁存的。 */
export function appendCompiledVersion(
  deps: UseCaseDeps,
  scriptId: string,
  {
    source,
    origin,
    definition,
    compiled,
  }: Extract<CompiledVersionSource, { ok: true }> & { readonly origin: VersionOrigin },
  provenance: Provenance | null,
): StrategyVersion {
  return deps.repository.appendVersion({
    id: deps.newId(),
    scriptId,
    createdAt: deps.now(),
    dslVersion: DSL_VERSION,
    source,
    compiled: compiled.compiled,
    ...(definition === undefined ? {} : { definition }),
    origin,
    params: compiled.params,
    provenance,
  });
}

export function createRunConfig(
  deps: UseCaseDeps,
  scriptId: string,
  config: RunConfig,
): StoredRunConfig | null {
  if (deps.repository.getScript(scriptId) === null) return null;
  const now = deps.now();
  const runConfig: StoredRunConfig = {
    id: deps.newId(),
    scriptId,
    createdAt: now,
    updatedAt: now,
    config,
  };
  deps.repository.createRunConfig(runConfig);
  return runConfig;
}

export function updateRunConfig(
  deps: UseCaseDeps,
  runConfigId: string,
  config: RunConfig,
):
  | { readonly ok: true; readonly runConfig: StoredRunConfig }
  | ScriptNotFound
  | { readonly ok: false; readonly error: "run_config_not_found" } {
  const runConfig = deps.repository.getRunConfig(runConfigId);
  if (runConfig === null) return { ok: false, error: "run_config_not_found" };
  if (deps.repository.getScript(runConfig.scriptId) === null) {
    return { ok: false, error: "script_not_found" };
  }
  const updatedAt = deps.now();
  if (!deps.repository.updateRunConfig(runConfigId, config, updatedAt)) {
    return { ok: false, error: "run_config_not_found" };
  }
  return { ok: true, runConfig: { ...runConfig, config, updatedAt } };
}
