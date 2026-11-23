import type { EvidenceSnapshot, SuiteScope } from "./model.types";

const OMITTED_SUITES: SuiteScope[] = [
  { id: "kernel-tests", runner: "vitest", status: "omitted", evidenceKinds: ["kernel"] },
  { id: "integration-tests", runner: "vitest", status: "omitted", evidenceKinds: ["integration"] },
  { id: "ui-state-tests", runner: "vitest", status: "omitted", evidenceKinds: ["uiState"] },
  { id: "visual-tests", runner: "playwright", status: "omitted", evidenceKinds: ["visual"] },
  { id: "web-journeys", runner: "playwright", status: "omitted", evidenceKinds: ["webJourney"] },
];

export function withMobileTracerScope(snapshot: EvidenceSnapshot): EvidenceSnapshot {
  return { ...snapshot, suites: [...snapshot.suites, ...OMITTED_SUITES] };
}
