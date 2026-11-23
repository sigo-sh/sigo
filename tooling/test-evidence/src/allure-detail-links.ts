import type { EvidenceAssociation, EvidenceSnapshot } from "./model.types";
import { isRecord } from "./snapshot-schema";

interface AllureDetail {
  id: string;
  name: string;
  labels: Map<string, string[]>;
}

export function readAllureSingleFileResults(reportHtml: string): unknown[] {
  return [
    ...reportHtml.matchAll(/d\("data\/test-results\/[^"\\]+\.json","([A-Za-z0-9+/=]+)"\)/g),
  ].map((match) => JSON.parse(Buffer.from(match[1]!, "base64").toString("utf8")) as unknown);
}

function readAllureDetails(input: unknown): AllureDetail[] {
  if (!Array.isArray(input)) throw new Error("Allure report test results 必须是数组");
  return input.flatMap((item) => {
    if (!isRecord(item) || typeof item["id"] !== "string" || typeof item["name"] !== "string") {
      return [];
    }
    if (!Array.isArray(item["labels"])) return [];
    const labels = item["labels"].reduce<Map<string, string[]>>((result, label) => {
      if (
        !isRecord(label) ||
        typeof label["name"] !== "string" ||
        typeof label["value"] !== "string"
      ) {
        return result;
      }
      return new Map(result).set(label["name"], [
        ...(result.get(label["name"]) ?? []),
        label["value"],
      ]);
    }, new Map());
    return [{ id: item["id"], name: item["name"], labels }];
  });
}

function matchesAssociation(detail: AllureDetail, association: EvidenceAssociation): boolean {
  return (
    detail.labels.get("capability")?.includes(association.capabilityId) === true &&
    detail.labels.get("evidenceKind")?.includes(association.evidenceKind) === true &&
    detail.labels.get("scenario")?.includes(association.scenarioId) === true
  );
}

export function addRunnerAllureDetailLinks(
  snapshot: EvidenceSnapshot,
  reportResults: unknown,
  reportIndexPath: string,
  runner: "playwright" | "maestro",
  runnerLabel: "Playwright" | "Maestro",
): EvidenceSnapshot {
  const details = readAllureDetails(reportResults);
  return {
    ...snapshot,
    evidence: snapshot.evidence.map((record) => {
      if (record.runner !== runner) return record;
      const detail = details.find(
        (candidate) =>
          candidate.name === record.name &&
          record.associations.every((association) => matchesAssociation(candidate, association)),
      );
      if (!detail) throw new Error(`Allure report 缺少 ${runnerLabel} 详情：${record.name}`);
      return {
        ...record,
        artifacts: [
          ...record.artifacts,
          {
            name: "Allure details",
            path: `${reportIndexPath}#${detail.id}`,
            mimeType: "text/html",
            role: "detail" as const,
          },
        ],
      };
    }),
  };
}
