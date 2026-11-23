import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { writeMaestroAllureResults } from "./maestro-allure";
import type { EvidenceSnapshot } from "./model.types";

let temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  temporaryDirectories = [];
});

describe("writeMaestroAllureResults", () => {
  it("把 canonical labels、稳定 history identity 与真实附件写成 Allure result", () => {
    const repoRoot = mkdtempSync(join(tmpdir(), "sigla-maestro-allure-"));
    temporaryDirectories = [...temporaryDirectories, repoRoot];
    const artifactDirectory = join(repoRoot, "artifacts");
    const resultsDirectory = join(repoRoot, "allure-results");
    mkdirSync(artifactDirectory);
    writeFileSync(join(artifactDirectory, "screen.png"), "real screenshot");
    const snapshot: EvidenceSnapshot = {
      schemaVersion: 1,
      generatedAt: "2026-08-09T00:00:00.000Z",
      git: { sha: "abc123", dirty: false },
      suites: [
        {
          id: "mobile-journeys",
          runner: "maestro",
          status: "executed",
          evidenceKinds: ["mobileJourney"],
        },
      ],
      assets: [],
      assetDiagnostics: [],
      evidence: [
        {
          id: "maestro:stable-id",
          runner: "maestro",
          workspace: "mobile",
          layer: "e2e",
          platform: "mobile",
          environment: "ios-simulator",
          sourceFile: "apps/mobile/.maestro/markets-nav.devclient.yaml",
          name: "Markets 行情列表可见",
          status: "passed",
          attempts: [{ status: "passed", durationMs: 1240 }],
          retry: 0,
          durationMs: 1240,
          timestamp: "2026-08-09T00:00:00.000Z",
          mappingSource: "explicit",
          evidenceSource: "real",
          associations: [
            {
              capabilityId: "perps.market-data.observe",
              evidenceKind: "mobileJourney",
              scenarioId: "observe-live-market",
            },
          ],
          artifacts: [
            {
              name: "Maestro screenshot",
              path: "artifacts/screen.png",
              mimeType: "image/png",
            },
          ],
        },
      ],
    };

    writeMaestroAllureResults(resultsDirectory, snapshot, repoRoot);

    const resultFile = readdirSync(resultsDirectory).find((file) => file.endsWith("-result.json"));
    expect(resultFile).toBeDefined();
    const result = JSON.parse(readFileSync(join(resultsDirectory, resultFile!), "utf8")) as {
      historyId: string;
      status: string;
      labels: Array<{ name: string; value: string }>;
      attachments: Array<{ name: string; source: string; type: string }>;
    };
    expect(result).toMatchObject({ historyId: "maestro:stable-id", status: "passed" });
    expect(result.labels).toEqual(
      expect.arrayContaining([
        { name: "capability", value: "perps.market-data.observe" },
        { name: "evidenceKind", value: "mobileJourney" },
        { name: "scenario", value: "observe-live-market" },
        { name: "platform", value: "mobile" },
        { name: "evidenceSource", value: "real" },
      ]),
    );
    expect(result.attachments).toHaveLength(1);
    expect(readFileSync(join(resultsDirectory, result.attachments[0]!.source), "utf8")).toBe(
      "real screenshot",
    );
  });
});
