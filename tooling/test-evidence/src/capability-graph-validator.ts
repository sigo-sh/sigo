import type { EvidenceCatalog } from "./model.types";
import type { ValidationIssue } from "./validation.types";

export function validateCapabilityGraph(catalog: EvidenceCatalog, issues: ValidationIssue[]): void {
  const ids = new Set<string>();
  for (const capability of catalog) {
    if (ids.has(capability.id)) {
      issues.push({
        code: "duplicate-capability",
        message: `Capability ID 重复：${capability.id}`,
      });
    }
    ids.add(capability.id);
  }

  for (const capability of catalog) {
    for (const dependency of capability.dependsOn ?? []) {
      if (!ids.has(dependency)) {
        issues.push({
          code: "unknown-dependency",
          message: `${capability.id} 依赖未知能力 ${dependency}`,
        });
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(catalog.map((capability) => [capability.id, capability]));
  function visit(capabilityId: string): boolean {
    if (visiting.has(capabilityId)) return true;
    if (visited.has(capabilityId)) return false;
    visiting.add(capabilityId);
    const hasCycle = (byId.get(capabilityId)?.dependsOn ?? []).some((dependency) =>
      visit(dependency),
    );
    visiting.delete(capabilityId);
    visited.add(capabilityId);
    return hasCycle;
  }

  if ([...ids].some((capabilityId) => visit(capabilityId))) {
    issues.push({ code: "dependency-cycle", message: "Capability dependency 存在环" });
  }
}
