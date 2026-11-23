import {
  EVIDENCE_KINDS,
  type CapabilityDefinition,
  type EvidenceCatalog,
  type EvidenceKind,
  type RequirementLevel,
} from "./model.types";
import { isRecord, isStringArray } from "./snapshot-schema";
import type { ValidationIssue } from "./validation.types";

const REQUIREMENT_LEVELS: RequirementLevel[] = ["required", "optional", "not-applicable"];

export function readCatalog(input: unknown, issues: ValidationIssue[]): EvidenceCatalog {
  if (!Array.isArray(input)) {
    issues.push({ code: "invalid-catalog", message: "Catalog 必须是 capability 数组" });
    return [];
  }

  const capabilities: CapabilityDefinition[] = [];
  for (const item of input) {
    if (!isRecord(item) || typeof item["id"] !== "string" || typeof item["title"] !== "string") {
      issues.push({ code: "invalid-catalog", message: "Capability 必须包含字符串 id 与 title" });
      continue;
    }
    const capabilityId = item["id"];
    const requirements = item["requirements"];
    if (!isRecord(requirements)) {
      issues.push({ code: "invalid-catalog", message: `${capabilityId} 缺少 requirements` });
      continue;
    }
    if (item["dependsOn"] !== undefined && !isStringArray(item["dependsOn"])) {
      issues.push({
        code: "invalid-catalog",
        message: `${capabilityId}.dependsOn 必须是字符串数组`,
      });
    }

    for (const key of Object.keys(requirements)) {
      if (!EVIDENCE_KINDS.includes(key as EvidenceKind)) {
        issues.push({
          code: "invalid-evidence-kind",
          message: `${capabilityId} 使用未知证据类 ${key}`,
        });
      }
    }

    const normalizedRequirements = Object.fromEntries(
      EVIDENCE_KINDS.map((kind) => {
        const requirement = requirements[kind];
        if (
          !isRecord(requirement) ||
          !REQUIREMENT_LEVELS.includes(requirement["level"] as RequirementLevel) ||
          !isStringArray(requirement["scenarios"])
        ) {
          issues.push({ code: "invalid-requirement", message: `${capabilityId}.${kind} 要求无效` });
          return [kind, { level: "not-applicable", scenarios: [] }];
        }
        if (new Set(requirement["scenarios"]).size !== requirement["scenarios"].length) {
          issues.push({
            code: "duplicate-scenario",
            message: `${capabilityId}.${kind} scenario 重复`,
          });
        }
        return [kind, { level: requirement["level"], scenarios: requirement["scenarios"] }];
      }),
    ) as CapabilityDefinition["requirements"];

    capabilities.push({
      id: capabilityId,
      title: item["title"],
      ...(isStringArray(item["dependsOn"]) ? { dependsOn: item["dependsOn"] } : {}),
      requirements: normalizedRequirements,
    });
  }
  return capabilities;
}
