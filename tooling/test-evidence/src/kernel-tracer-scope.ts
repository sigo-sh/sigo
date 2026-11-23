import type { EvidenceSnapshot, SuiteScope } from "./model.types";

const OMITTED_SUITES: SuiteScope[] = [
  { id: "integration-tests", runner: "vitest", status: "omitted", evidenceKinds: ["integration"] },
  { id: "ui-state-tests", runner: "vitest", status: "omitted", evidenceKinds: ["uiState"] },
  { id: "visual-tests", runner: "playwright", status: "omitted", evidenceKinds: ["visual"] },
  { id: "web-journeys", runner: "playwright", status: "omitted", evidenceKinds: ["webJourney"] },
  { id: "mobile-journeys", runner: "maestro", status: "omitted", evidenceKinds: ["mobileJourney"] },
];

export function withKernelTracerScope(snapshot: EvidenceSnapshot): EvidenceSnapshot {
  return { ...snapshot, suites: [...snapshot.suites, ...OMITTED_SUITES] };
}
