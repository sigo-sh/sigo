import { addRunnerAllureDetailLinks } from "./allure-detail-links";
import type { EvidenceSnapshot } from "./model.types";

export { readAllureSingleFileResults } from "./allure-detail-links";

export function addAllureDetailLinks(
  snapshot: EvidenceSnapshot,
  reportResults: unknown,
  reportIndexPath: string,
): EvidenceSnapshot {
  return addRunnerAllureDetailLinks(
    snapshot,
    reportResults,
    reportIndexPath,
    "playwright",
    "Playwright",
  );
}
