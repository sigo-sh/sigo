import { parseAllDocuments } from "yaml";

import type { EvidenceTestMetadata } from "./model.types";
import { isRecord } from "./snapshot-schema";

export function readMaestroFlowMetadata(flowYaml: string): EvidenceTestMetadata {
  const document = parseAllDocuments(flowYaml)[0];
  if (!document || document.errors.length > 0) {
    throw new Error("Maestro Flow evidence metadata 无效");
  }
  const flow = document.toJS() as unknown;
  if (!isRecord(flow) || !isRecord(flow["env"])) {
    throw new Error("Maestro Flow evidence metadata 无效");
  }
  const env = flow["env"];
  const scenarios =
    typeof env["SIGLA_SCENARIOS"] === "string"
      ? env["SIGLA_SCENARIOS"]
          .split(",")
          .map((scenario) => scenario.trim())
          .filter(Boolean)
      : [];
  if (
    typeof env["SIGLA_CAPABILITY"] !== "string" ||
    env["SIGLA_EVIDENCE_KIND"] !== "mobileJourney" ||
    scenarios.length === 0 ||
    env["SIGLA_PLATFORM"] !== "mobile"
  ) {
    throw new Error("Maestro Flow evidence metadata 无效");
  }
  return {
    capabilityId: env["SIGLA_CAPABILITY"],
    evidenceKind: "mobileJourney",
    scenarioIds: scenarios,
    platform: "mobile",
    layer: "e2e",
  };
}
