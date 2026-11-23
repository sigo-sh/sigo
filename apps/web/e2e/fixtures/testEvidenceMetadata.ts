import type { TestInfo } from "@playwright/test";
import { label } from "allure-js-commons";

import { readPlaywrightEvidenceMetadata } from "@sigla/test-evidence/playwright";

export async function publishTestEvidenceMetadata(testInfo: TestInfo): Promise<void> {
  if (process.env["SIGLA_TEST_EVIDENCE"] !== "1") return;
  const metadata = readPlaywrightEvidenceMetadata(testInfo.annotations);
  if (!metadata) return;

  await label("capability", metadata.capabilityId);
  await label("evidenceKind", metadata.evidenceKind);
  await label("platform", metadata.platform);
  await label("feature", metadata.capabilityId);
  for (const scenarioId of metadata.scenarioIds) {
    await label("scenario", scenarioId);
    await label("story", scenarioId);
  }
}
