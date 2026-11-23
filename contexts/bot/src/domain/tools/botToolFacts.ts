import { z } from "zod";

import {
  approvalKindOf,
  isConnectorManifest,
  TAINT_SOURCE_KINDS,
  type FactsExtension,
  type TaintSource,
  type ToolAssertionSubject,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";
import { isOneOf } from "@sigla/shared-kernel/server";

// bot 持有的事实扩展（ADR-0327 §3「能力特有事实进 `facts.ext`，由持有方 zod schema 装配期校验」）：本批 schema 由 bot 提供，随各能力
// 批（execution-target …）搬走；对外写的已随 connectors 搬走（`@sigla/connectors/server` 的 `EXTERNAL_WRITE_FACTS_EXTENSION`）。注册表只校验键与形状、跑这里的跨字段断言，不读含义；读含义走本文件的访问器。

/** 资金写（`venue_write`）的 `ext` 键：该 tool 用到的闸维度（ADR-0218），须在所属清单的 `policyDimensions` 里。 */
export interface VenueWriteExt {
  readonly policyDimensions?: readonly string[];
}

const VENUE_WRITE = "venue_write";

function extOf(facts: ToolFacts): Readonly<Record<string, unknown>> {
  return facts.ext ?? {};
}

/** 资金写 tool 用到的闸维度（不是资金写 / 没声明 → 空）。 */
export function policyDimensionsOf(facts: ToolFacts): readonly string[] {
  const parsed = z.array(z.string()).safeParse(extOf(facts)["policyDimensions"]);
  return parsed.success ? parsed.data : [];
}

/**
 * 调用即污染的 tool（执行端，事实表 `taintSource: { kind }`）这次调用记的来源：`ref` = tool 名（所有者只有一台云电脑；桌面节点的
 * 来源也只记 tool 名，ADR-0292 §1）。不是调用即污染 → null。
 */
export function callTaintSource(
  contract: Pick<ToolContract, "name" | "facts">,
): TaintSource | null {
  const declared = contract.facts.taintSource;
  if (typeof declared !== "object") return null;
  const kind = z.enum(TAINT_SOURCE_KINDS).parse(declared.kind);
  return { kind, ref: contract.name };
}

/** 资金写（ADR-0218 / ADR-0288 §3）的断言：只在官方目录、原生实现的 venue 清单里，闸维度取清单的子集。 */
function assertVenueWrite({ registration, contract }: ToolAssertionSubject): string[] {
  const { name, facts } = contract;
  const venueWrite = approvalKindOf(facts.effect) === VENUE_WRITE;
  if (extOf(facts)["policyDimensions"] !== undefined && !venueWrite) {
    return [`"${name}" declares policyDimensions but is not a venue_write`];
  }
  if (!isConnectorManifest(registration)) return [];
  if (venueWrite) {
    if (registration.kind !== "venue") {
      return [
        `"${name}" is venue_write but connector "${registration.id}" is ${registration.kind}`,
      ];
    }
    if (registration.implementation === "mcp" || registration.source === "owner") {
      return [
        `"${name}" is venue_write but connector "${registration.id}" is ${registration.source}/${registration.implementation}`,
      ];
    }
  }
  for (const dimension of policyDimensionsOf(facts)) {
    if (!(registration.policyDimensions ?? []).includes(dimension)) {
      return [
        `"${name}" uses policy dimension "${dimension}" not declared by connector "${registration.id}"`,
      ];
    }
  }
  return [];
}

/** 调用即污染只给执行端，种类须在污染来源词表里（ADR-0292 §1）。 */
function assertCallTaint({ contract }: ToolAssertionSubject): string[] {
  const declared = contract.facts.taintSource;
  if (typeof declared !== "object") return [];
  if (contract.facts.layer !== "execution") {
    return [`"${contract.name}" taints on call but is ${contract.facts.layer}-layer`];
  }
  return isOneOf(TAINT_SOURCE_KINDS, declared.kind)
    ? []
    : [`"${contract.name}" taints on call with unknown kind "${declared.kind}"`];
}

/** bot 本批提供的事实扩展：组合根原样交给注册表。 */
export const BOT_FACTS_EXTENSIONS: readonly FactsExtension[] = [
  { fields: { policyDimensions: z.array(z.string()) }, assert: assertVenueWrite },
  { fields: {}, assert: assertCallTaint },
];
