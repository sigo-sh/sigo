import type { z } from "zod";

import type { ApprovalKindSpecs } from "@sigla/approval-protocol";

import { cardKindSet, type CardKindRegistration } from "./cardKinds";
import { connectorGrantsKey, type ConnectorGrants } from "./connectorGrants";
import type { ConnectorManifest } from "./connectorManifest";
import type { RunSource } from "./runSource";
import { undeclaredTextFields } from "./textTrust";
import {
  CONNECTOR_TOOL_TOKEN_LIMIT,
  RESIDENT_TOKEN_LIMIT,
  RESIDENT_TOOL_LIMIT,
  toolDefinitionTokens,
} from "./toolDefinition";
import {
  approvalKindOf,
  effectLabel,
  recoveryOf,
  type BuiltinToolPack,
  type CapabilityGate,
  type ToolContract,
  type ToolFacts,
  type ToolRecovery,
} from "./toolFacts";
import {
  TOOL_SEARCH_DESCRIPTION_MAX_CHARS,
  TOOL_SEARCH_LIST_MAX_CHARS,
  TOOL_SEARCH_NAME,
  toolSearchDescription,
  toolSearchListing,
  type ToolSearchGroup,
} from "./toolSearch";

// 注册表（ADR-0221 §3 / ADR-0288 §2–§4 / ADR-0294 §2–§3）：装配期对全部内置包与 Connector 清单做断言（含常驻集定额），任一不过
// 即抛——Worker 模块加载时构造，失败即启动失败。注册项是静态的，注册表只建一次；逐 step 变化的只有可见集。

const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;
const NAMESPACE_SEPARATOR = "__";
/** 目录 connector 的 tool 名去掉 `<connectorId>__` 前缀后须是 `<verb>_<noun>`（ADR-0288 §4）。 */
const CATALOG_VERB_NOUN_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
/** 自加 MCP 的通用卡（ADR-0293 §8）。 */
const OWNER_CARD_KINDS: ReadonlySet<string> = new Set(["mcp.write", "mcp.result"]);

/** 注册单位：connector 层是 Connector 清单，核心 / 账户 / 执行端是内置包（ADR-0288 §2）。装配序即 tool 定义序。 */
export type ToolRegistration = BuiltinToolPack | ConnectorManifest;

export function isConnectorManifest(
  registration: ToolRegistration,
): registration is ConnectorManifest {
  return "kind" in registration;
}

export class ToolRegistryError extends Error {
  constructor(message: string) {
    super(`tool registry: ${message}`);
    this.name = "ToolRegistryError";
  }
}

/** 注册断言的对象：一个 tool 与它所在的注册项。 */
export interface ToolAssertionSubject {
  readonly registration: ToolRegistration;
  readonly contract: ToolContract;
}

/**
 * 能力对事实表的扩展（ADR-0327 §3）：`fields` 声明本能力持有的 `facts.ext` 键与其 zod schema（装配期逐 tool 校验，未声明的键即
 * 失败）；`assert` 是该能力的跨字段断言（如影响级别与 `ext` 的搭配），回违规说明，空 = 通过。注册表不读 `ext` 的含义。
 */
export interface FactsExtension {
  readonly fields: Readonly<Record<string, z.ZodType>>;
  readonly assert?: (subject: ToolAssertionSubject) => readonly string[];
}

export interface ToolRegistryOptions {
  /** 各 tool 包登记的卡片 kind（`registerCardKinds`）；缺省没有登记，产卡的 tool 装配即失败。 */
  readonly cardKinds?: readonly CardKindRegistration[];
  /** 各能力对事实表的扩展：`ext` 键的 schema 与跨字段断言。 */
  readonly extensions?: readonly FactsExtension[];
  /** 审批种类声明表（`@sigla/approval-protocol`）：给了就断言每个 `{ approval: K }` 的 `K` 都已声明。 */
  readonly approvalKinds?: ApprovalKindSpecs<string, never>;
  /**
   * 按 bot 定的门（不随 Run 来源变）：`tool_search` 名单只按这几道门与连接授予收窄（{@link ToolRegistry.description}）。其余门只
   * 管可见集与能否加载，不改名单——同一线程的前缀不因它们抖动。
   */
  readonly listingGates?: readonly CapabilityGate[];
}

/** 本 Run 的可用范围：来源 + 此刻能否检索 + 所属 bot 的连接授予 + 开着的能力门。 */
export interface ToolScope {
  readonly source: RunSource;
  readonly searchAllowed: boolean;
  /**
   * 所属 bot 的连接授予（ADR-0290 §3）：只门控 connector 层，核心 / 账户层恒开。没有条目的 connector 整组不可见；`read` 只放只读
   * tool。
   */
  readonly connectorGrants: ConnectorGrants;
  /**
   * 本 Run 开着的能力门（ADR-0327 §3）：tool 的 `requires` 全在里面才可见，缺省都不开（fail-closed）。由组合根按权益与设置算出；
   * 熔断 / 额度耗尽一类只在调用时回错误码，不改门。
   */
  readonly enabledGates: ReadonlySet<CapabilityGate>;
}

/** 按 bot 定的门（不含 Run 来源）：`tool_search` 名单按它收窄（门只看 `listingGates` 里的），同一授予下逐字不变。 */
export type ToolGates = Pick<ToolScope, "connectorGrants" | "enabledGates">;

export interface ToolRegistry {
  /** 全部 tool 名，按注册序、注册项内按声明序。 */
  readonly names: readonly string[];
  contract(name: string): ToolContract | undefined;
  /** 未登记即抛（装配后按 `names` 取用时）。 */
  mustContract(name: string): ToolContract;
  /** 所在注册项 id（内置包 id 或 connector id）。 */
  registrationOf(name: string): string | undefined;
  /** 所在注册项（`tool_search` 按它定 BM25 索引文本：自加 MCP 只用所有者备注）。 */
  registration(name: string): ToolRegistration | undefined;
  /** 定义 token 估算（已加载集按它限额）。 */
  definitionTokens(name: string): number;
  recovery(name: string): ToolRecovery;
  /**
   * 给模型的 description：`tool_search` 按注册项分组内联门内的 deferred 全名（授予 off 的连接 / 没开的执行端连名字也不给模型看，
   * ADR-0294 §4），其余同契约。按 bot 的门定、不按 Run 来源收窄——同一线程的前缀不因 Run 来源抖动。
   */
  description(name: string, gates: ToolGates): string;
  /** 建审批的 tool 的审批种类（ADR-0218：tool 只构造意图，审批后才执行）；`read` / `unattended` → null。 */
  approvalKind(name: string): string | null;
  /**
   * 本 Run 此刻可见的 tool：connector 层只留所属 bot 授予级别以内的，来源在 `sources` 里，且耗检索配额的只在可检索时（所有者
   * 活跃 ∧ 平台未暂停，SIGLA-1664）。Routine 只能用所属 bot 的集合再按 `sources` 收窄，不能扩集（ADR-0221 §4）。
   */
  activeToolNames(scope: ToolScope): string[];
  /**
   * 本 step 的可见集（ADR-0294 §1）：`exposure` 声明恒生效——放直出 + 已加载的；本 Run 可加载的延迟集非空时 `tool_search`
   * 出现，为空不出现。按注册序。
   */
  visibleTools(context: ToolScope & { readonly loaded: ReadonlySet<string> }): string[];
  /** 本 Run 可用的 deferred tool：`tool_search` 的检索范围。 */
  loadableToolNames(scope: ToolScope): string[];
  /**
   * 已加载集里授予下调后不该再留的（ADR-0294 §6）：connector 层超出 bot 授予级别的，以及注册表里已经没有的。
   */
  ungrantedTools(names: readonly string[], grants: ConnectorGrants): string[];
}

export function createToolRegistry(
  registrations: readonly ToolRegistration[],
  options: ToolRegistryOptions = {},
): ToolRegistry {
  const cardKinds = cardKindSet(options.cardKinds ?? []);
  const extension = mergeExtensions(options.extensions ?? []);
  const approvalKinds = options.approvalKinds;
  const listingGates = new Set(options.listingGates ?? []);
  const entries = new Map<
    string,
    { readonly registration: ToolRegistration; readonly contract: ToolContract }
  >();
  const registrationIds = new Set<string>();

  for (const registration of registrations) {
    if (registrationIds.has(registration.id)) {
      throw new ToolRegistryError(`duplicate registration id "${registration.id}"`);
    }
    registrationIds.add(registration.id);
    if (isConnectorManifest(registration)) assertManifest(registration, { cardKinds });
    for (const contract of registration.tools) {
      assertContract(registration, contract, { cardKinds });
      assertExtension({ registration, contract }, extension);
      const kind = approvalKindOf(contract.facts.effect);
      if (kind !== null && approvalKinds !== undefined && approvalKinds[kind] === undefined) {
        throw new ToolRegistryError(`"${contract.name}" needs undeclared approval kind "${kind}"`);
      }
      if (entries.has(contract.name)) {
        throw new ToolRegistryError(`duplicate tool name "${contract.name}"`);
      }
      entries.set(contract.name, { registration, contract });
    }
  }

  // `tool_search` 的 description 内联分组名单：契约上是全量（装配期），给模型的按 bot 的门收窄（`description`），都不按
  // Run 来源收窄——tool 定义逐 Run 变会打穿 prompt cache 前缀；来源不可用的由 `runToolSearch` 按 `loadableToolNames` 过滤
  //（加载不了）。
  const searchEntry = entries.get(TOOL_SEARCH_NAME);
  if (searchEntry !== undefined) {
    entries.set(TOOL_SEARCH_NAME, {
      ...searchEntry,
      contract: {
        ...searchEntry.contract,
        description: toolSearchDescription(searchGroups(registrations, () => true)),
      },
    });
  }
  // 按门缓存：组合只有几种，description 不必逐 step 重拼。
  const searchDescriptions = new Map<string, string>();

  const names = [...entries.keys()];
  const definitionTokens = new Map(
    [...entries.values()].map(({ contract }) => [contract.name, toolDefinitionTokens(contract)]),
  );
  assertExposureBudget(registrations, entries, definitionTokens);
  const mustContract = (name: string): ToolContract => {
    const entry = entries.get(name);
    if (entry === undefined) throw new ToolRegistryError(`unknown tool "${name}"`);
    return entry.contract;
  };

  return {
    names,
    contract: (name) => entries.get(name)?.contract,
    mustContract,
    registrationOf: (name) => entries.get(name)?.registration.id,
    registration: (name) => entries.get(name)?.registration,
    definitionTokens: (name) => definitionTokens.get(name) ?? 0,
    recovery: (name) => {
      const { facts } = mustContract(name);
      return facts.recovery ?? recoveryOf(facts.effect);
    },
    description: (name, gates) => {
      if (name !== TOOL_SEARCH_NAME) return mustContract(name).description;
      const listed = [...listingGates].filter((gate) => gates.enabledGates.has(gate)).sort();
      const key = `${connectorGrantsKey(gates.connectorGrants)}|${listed.join(",")}`;
      let description = searchDescriptions.get(key);
      if (description === undefined) {
        description = toolSearchDescription(
          searchGroups(
            registrations,
            (tool) =>
              connectorEnabled(tool.name, gates.connectorGrants) &&
              (tool.facts.requires ?? []).every(
                (gate) => !listingGates.has(gate) || gates.enabledGates.has(gate),
              ),
            gates.connectorGrants,
          ),
        );
        searchDescriptions.set(key, description);
      }
      return description;
    },
    approvalKind: (name) => approvalKindOf(mustContract(name).facts.effect),
    activeToolNames,
    visibleTools: ({ loaded, ...scope }) => {
      const eligible = activeToolNames(scope);
      const kept = eligible.filter(
        (name) => mustContract(name).facts.exposure === "direct" || loaded.has(name),
      );
      const search = entries.get(TOOL_SEARCH_NAME);
      const searchable =
        search !== undefined &&
        search.contract.facts.sources.includes(scope.source) &&
        eligible.some((name) => mustContract(name).facts.exposure === "deferred");
      return searchable ? [...kept, TOOL_SEARCH_NAME] : kept;
    },
    ungrantedTools: (loadedNames, grants) =>
      loadedNames.filter((name) => !entries.has(name) || !connectorEnabled(name, grants)),
    loadableToolNames: (scope) =>
      activeToolNames(scope).filter((name) => mustContract(name).facts.exposure === "deferred"),
  };

  /**
   * 核心 / 账户 / 执行端层恒开；connector 层看所属 bot 的连接授予（ADR-0290 §3）：没授予整组不可见，`read` 只放只读 tool，
   * `write` 读写都放（HL 的 `write` 只表示能造交易意图，能不能自动执行仍归交易策略）。
   */
  function connectorEnabled(name: string, grants: ConnectorGrants): boolean {
    const { facts } = mustContract(name);
    if (facts.layer !== "connector" || facts.connector === undefined) return true;
    const access = grants[facts.connector];
    if (access === undefined) return false;
    return access.level === "write" || facts.effect === "read";
  }

  function activeToolNames({
    source,
    searchAllowed,
    connectorGrants,
    enabledGates,
  }: ToolScope): string[] {
    // `tool_search` 出不出现只归 `visibleTools`（延迟集非空才出现），不算在可用集里。
    return names.filter((name) => {
      const { facts } = mustContract(name);
      return (
        name !== TOOL_SEARCH_NAME &&
        connectorEnabled(name, connectorGrants) &&
        (facts.requires ?? []).every((gate) => enabledGates.has(gate)) &&
        facts.sources.includes(source) &&
        (searchAllowed || facts.quota !== "search")
      );
    });
  }
}

/**
 * `tool_search` 名单的分组（ADR-0294 §4）：每个注册项一组，组内是 `include` 放行的 deferred tool，组序与组内序同注册序；按 bot
 * 收窄时（给了 `grants`）connector 组头带授予了的连接别名。
 * 折叠次序：自加 MCP 先折、官方 connector 与执行端后折，核心 / 账户层与 venue 不折。
 */
function searchGroups(
  registrations: readonly ToolRegistration[],
  include: (contract: ToolContract) => boolean,
  grants?: ConnectorGrants,
): ToolSearchGroup[] {
  return registrations.map((registration) => {
    const names = registration.tools
      .filter(
        (contract) =>
          contract.name !== TOOL_SEARCH_NAME &&
          contract.facts.exposure === "deferred" &&
          include(contract),
      )
      .map((contract) => contract.name);
    if (!isConnectorManifest(registration)) {
      return {
        id: registration.id,
        fold: registration.layer === "execution" ? "connector" : "never",
        names,
      };
    }
    const aliases = grants?.[registration.id]?.aliases;
    return {
      id: registration.id,
      ...(aliases === undefined ? {} : { connections: aliases }),
      ...(registration.source === "owner"
        ? registration.ownerNote === undefined
          ? {}
          : { ownerNote: registration.ownerNote }
        : { title: registration.title }),
      fold:
        registration.kind === "venue"
          ? "never"
          : registration.source === "owner"
            ? "owner"
            : "connector",
      names,
    };
  });
}

/**
 * 暴露定额（ADR-0294 §2 / §3），装配期断言：
 * - venue 以外的 connector（官方目录与自加 MCP）一律 deferred；
 * - 官方清单单个 tool 定义 ≤ {@link CONNECTOR_TOOL_TOKEN_LIMIT}；
 * - 常驻集（最坏情况所有门都开：全部 direct tool，加按名单写满上限计的 `tool_search`）≤ {@link RESIDENT_TOOL_LIMIT} 个且定义
 *   合计 ≤ {@link RESIDENT_TOKEN_LIMIT}；
 * - 不折叠的组（核心 / 账户 / venue）全量列出也写得下名单上限。
 */
function assertExposureBudget(
  registrations: readonly ToolRegistration[],
  entries: ReadonlyMap<string, { readonly contract: ToolContract }>,
  definitionTokens: ReadonlyMap<string, number>,
): void {
  for (const registration of registrations) {
    if (!isConnectorManifest(registration)) continue;
    for (const { name, facts } of registration.tools) {
      if (registration.kind !== "venue" && facts.exposure !== "deferred") {
        throw new ToolRegistryError(
          `"${name}" belongs to ${registration.kind} connector "${registration.id}" and must be deferred`,
        );
      }
      const tokens = definitionTokens.get(name) ?? 0;
      if (registration.source === "catalog" && tokens > CONNECTOR_TOOL_TOKEN_LIMIT) {
        throw new ToolRegistryError(
          `"${name}" definition is ~${String(tokens)} tokens, over the ${String(CONNECTOR_TOOL_TOKEN_LIMIT)}-token limit`,
        );
      }
    }
  }
  const resident = [...entries.values()].filter(
    ({ contract }) => contract.facts.exposure === "direct",
  );
  const residentTokens = resident.reduce(
    (sum, { contract }) =>
      sum +
      (contract.name === TOOL_SEARCH_NAME
        ? toolDefinitionTokens({
            ...contract,
            description: "x".repeat(TOOL_SEARCH_DESCRIPTION_MAX_CHARS),
          })
        : (definitionTokens.get(contract.name) ?? 0)),
    0,
  );
  if (resident.length > RESIDENT_TOOL_LIMIT || residentTokens > RESIDENT_TOKEN_LIMIT) {
    throw new ToolRegistryError(
      `resident tool set is ${String(resident.length)} tools / ~${String(residentTokens)} tokens, over the ${String(RESIDENT_TOOL_LIMIT)} / ${String(RESIDENT_TOKEN_LIMIT)} budget`,
    );
  }
  const unfoldable = toolSearchListing(
    searchGroups(registrations, () => true).filter((group) => group.fold === "never"),
  );
  if (unfoldable.length > TOOL_SEARCH_LIST_MAX_CHARS) {
    throw new ToolRegistryError(
      `tool_search groups that never fold list ${String(unfoldable.length)} characters, over ${String(TOOL_SEARCH_LIST_MAX_CHARS)}`,
    );
  }
}

/**
 * 清单级断言（ADR-0288 §3 / §11）：资金写闸维度只属于 venue；卡片 kind 一律在 `<id>.` 命名空间且已登记。tool 级的影响级别
 * 断言在 `assertContract`。
 */
function assertManifest(
  manifest: ConnectorManifest,
  known: { readonly cardKinds: ReadonlySet<string> },
): void {
  if (manifest.policyDimensions !== undefined && manifest.kind !== "venue") {
    throw new ToolRegistryError(
      `connector "${manifest.id}" is ${manifest.kind} and cannot declare policyDimensions`,
    );
  }
  if ((manifest.auth === "oauth2") !== (manifest.oauth !== undefined)) {
    throw new ToolRegistryError(
      `connector "${manifest.id}" must declare oauth exactly when auth is oauth2`,
    );
  }
  if (manifest.oauth?.provider === "google" && manifest.oauth.readScopes.length === 0) {
    throw new ToolRegistryError(`connector "${manifest.id}" oauth must request read scopes`);
  }
  // 官方目录走 MCP 必须带叠加层，白名单与 tool 一一对应（ADR-0288 §1，ADR-0291 §3.4）。
  const catalogMcp = manifest.implementation === "mcp" && manifest.source === "catalog";
  if (catalogMcp !== (manifest.mcp !== undefined)) {
    throw new ToolRegistryError(
      `connector "${manifest.id}" must declare an mcp overlay exactly when it is a catalog mcp connector`,
    );
  }
  if (manifest.mcp !== undefined) {
    const overlay = Object.keys(manifest.mcp.tools).sort();
    const names = manifest.tools.map((tool) => tool.name).sort();
    if (overlay.join(",") !== names.join(",")) {
      throw new ToolRegistryError(
        `connector "${manifest.id}" mcp overlay must list exactly its tools`,
      );
    }
    for (const entry of Object.values(manifest.mcp.tools)) {
      if (!/^sha256:[0-9a-f]{64}$/.test(entry.schemaHash)) {
        throw new ToolRegistryError(`connector "${manifest.id}" mcp overlay has a bad schema hash`);
      }
    }
  }
  // 有写 tool 的 oauth connector 必须声明写 scope：开写的增量授权按它要（ADR-0290 §4）。
  if (
    manifest.oauth?.provider === "google" &&
    manifest.tools.some((tool) => tool.facts.effect !== "read") &&
    (manifest.oauth.writeScopes ?? []).length === 0
  ) {
    throw new ToolRegistryError(`connector "${manifest.id}" has write tools but no write scopes`);
  }
  // 出网白名单只放裸主机名（ADR-0288 §8）：协议恒 https、不带端口与路径，`ConnectorHttp` 按主机全等比对。
  for (const host of manifest.egress) {
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) {
      throw new ToolRegistryError(
        `connector "${manifest.id}" egress "${host}" must be a bare host`,
      );
    }
  }
  if (
    manifest.kind === "service" &&
    manifest.implementation === "native" &&
    manifest.egress.length === 0
  ) {
    throw new ToolRegistryError(`native service connector "${manifest.id}" must declare egress`);
  }
  for (const kind of manifest.cardKinds) {
    // 自加 MCP 只用两张通用卡（ADR-0293 §8），不在自己的命名空间
    if (manifest.source === "owner") {
      if (!OWNER_CARD_KINDS.has(kind)) {
        throw new ToolRegistryError(
          `owner-added connector "${manifest.id}" card kind "${kind}" must be a generic mcp.* card`,
        );
      }
      continue;
    }
    if (!kind.startsWith(`${manifest.id}.`)) {
      throw new ToolRegistryError(
        `connector "${manifest.id}" card kind "${kind}" must be namespaced "${manifest.id}."`,
      );
    }
    if (!known.cardKinds.has(kind)) {
      throw new ToolRegistryError(
        `connector "${manifest.id}" declares unregistered card kind "${kind}"`,
      );
    }
  }
}

function assertContract(
  registration: ToolRegistration,
  { name, facts, output }: ToolContract,
  known: { readonly cardKinds: ReadonlySet<string> },
): void {
  if (!TOOL_NAME_PATTERN.test(name)) throw new ToolRegistryError(`invalid tool name "${name}"`);
  if (isConnectorManifest(registration)) {
    assertConnectorTool(registration, name, facts);
  } else {
    if (facts.layer !== registration.layer || facts.connector !== undefined) {
      throw new ToolRegistryError(
        `"${name}" declares layer ${facts.layer}/${facts.connector ?? "-"} but pack "${registration.id}" is ${registration.layer}`,
      );
    }
    if (facts.layer === "execution") {
      // 执行端层（ADR-0261 §1）：每个执行端一个包，名字前缀即包 id；可见性一律经能力门（缺省不可见）。
      const prefix = `${registration.id}${NAMESPACE_SEPARATOR}`;
      if (!name.startsWith(prefix)) {
        throw new ToolRegistryError(`"${name}" must be prefixed "${prefix}"`);
      }
      if ((facts.requires ?? []).length === 0) {
        throw new ToolRegistryError(
          `"${name}" is execution-layer and must require a capability gate`,
        );
      }
    } else if (name.includes(NAMESPACE_SEPARATOR)) {
      throw new ToolRegistryError(
        `"${name}" is ${facts.layer}-layer and must not carry a namespace prefix`,
      );
    }
  }
  if (facts.effect === "unattended" && facts.layer !== "execution") {
    throw new ToolRegistryError(`"${name}" has effect unattended but is ${facts.layer}-layer`);
  }
  if (facts.effect !== "read" && facts.recovery === "rerun") {
    throw new ToolRegistryError(
      `"${name}" has effect ${effectLabel(facts.effect)} and cannot be rerun`,
    );
  }
  // 出参字符串逐字段声明信任级（ADR-0220 §3）：connector 层 tool 漏声明即启动失败。
  if (facts.layer === "connector" && output !== undefined) {
    const undeclared = undeclaredTextFields(output);
    if (undeclared.length > 0) {
      throw new ToolRegistryError(
        `"${name}" output has text fields without a trust tier: ${undeclared.join(", ")}`,
      );
    }
  }
  for (const kind of facts.cardKinds) {
    if (!known.cardKinds.has(kind)) {
      throw new ToolRegistryError(`"${name}" emits unregistered card kind "${kind}"`);
    }
  }
}

/** connector 层 tool（ADR-0288 §3 / §4）：层与归属、命名、卡片不出清单声明。 */
function assertConnectorTool(manifest: ConnectorManifest, name: string, facts: ToolFacts): void {
  if (facts.layer !== "connector" || facts.connector !== manifest.id) {
    throw new ToolRegistryError(
      `"${name}" declares layer ${facts.layer}/${facts.connector ?? "-"} but connector "${manifest.id}" is connector/${manifest.id}`,
    );
  }
  const prefix = `${manifest.id}${NAMESPACE_SEPARATOR}`;
  if (!name.startsWith(prefix))
    throw new ToolRegistryError(`"${name}" must be prefixed "${prefix}"`);
  if (manifest.source === "catalog" && !CATALOG_VERB_NOUN_PATTERN.test(name.slice(prefix.length))) {
    throw new ToolRegistryError(`"${name}" must be named "${prefix}<verb>_<noun>"`);
  }
  for (const kind of facts.cardKinds) {
    if (!manifest.cardKinds.includes(kind)) {
      throw new ToolRegistryError(
        `"${name}" emits card kind "${kind}" not declared by connector "${manifest.id}"`,
      );
    }
  }
}

interface MergedExtension {
  readonly fields: ReadonlyMap<string, z.ZodType>;
  readonly asserts: readonly NonNullable<FactsExtension["assert"]>[];
}

function mergeExtensions(extensions: readonly FactsExtension[]): MergedExtension {
  const fields = new Map<string, z.ZodType>();
  const asserts: NonNullable<FactsExtension["assert"]>[] = [];
  for (const extension of extensions) {
    for (const [key, schema] of Object.entries(extension.fields)) {
      if (fields.has(key)) throw new ToolRegistryError(`ext fact "${key}" is declared twice`);
      fields.set(key, schema);
    }
    if (extension.assert !== undefined) asserts.push(extension.assert);
  }
  return { fields, asserts };
}

/** `ext` 只放已声明的键、值过持有能力的 schema；再跑各能力的跨字段断言（ADR-0327 §3）。 */
function assertExtension(subject: ToolAssertionSubject, extension: MergedExtension): void {
  const { name, facts } = subject.contract;
  for (const [key, value] of Object.entries(facts.ext ?? {})) {
    const schema = extension.fields.get(key);
    if (schema === undefined)
      throw new ToolRegistryError(`"${name}" has undeclared ext fact "${key}"`);
    if (!schema.safeParse(value).success) {
      throw new ToolRegistryError(`"${name}" ext fact "${key}" is malformed`);
    }
  }
  for (const assert of extension.asserts) {
    const [violation] = assert(subject);
    if (violation !== undefined) throw new ToolRegistryError(violation);
  }
}
