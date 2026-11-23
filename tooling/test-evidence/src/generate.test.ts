import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { writeEvidenceArtifacts } from "./generate";
import type { EvidenceSnapshot } from "./model.types";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("writeEvidenceArtifacts", () => {
  it("从一个 schema-valid snapshot 同步生成 JSON、CLI 与静态 HTML", () => {
    const outputDirectory = mkdtempSync(join(tmpdir(), "sigla-test-evidence-"));
    temporaryDirectories.push(outputDirectory);
    const snapshot: EvidenceSnapshot = {
      schemaVersion: 1,
      generatedAt: "2026-08-09T00:00:00.000Z",
      git: { sha: "abc123", dirty: false },
      suites: [
        {
          id: "perps-kernel",
          runner: "vitest",
          status: "executed",
          evidenceKinds: ["kernel"],
        },
      ],
      assets: [],
      assetDiagnostics: [],
      evidence: [],
    };

    const artifacts = writeEvidenceArtifacts(outputDirectory, TEST_EVIDENCE_CATALOG, snapshot);

    expect(JSON.parse(readFileSync(artifacts.snapshotPath, "utf8"))).toEqual(snapshot);
    expect(readFileSync(artifacts.cliPath, "utf8")).toBe(artifacts.cliOutput);
    expect(artifacts.cliOutput).toContain("funds.withdraw");
    expect(readFileSync(artifacts.htmlPath, "utf8")).toContain("<!doctype html>");
  });

  it("输入不合法时拒绝写出会误导维护者的页面", () => {
    const outputDirectory = mkdtempSync(join(tmpdir(), "sigla-test-evidence-"));
    temporaryDirectories.push(outputDirectory);

    expect(() =>
      writeEvidenceArtifacts(outputDirectory, TEST_EVIDENCE_CATALOG, {
        schemaVersion: 2,
      }),
    ).toThrow("测试证据输入校验失败");
  });
});
