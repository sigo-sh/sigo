import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { collectMaestroArtifacts } from "./maestro-artifacts";

let temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  temporaryDirectories = [];
});

describe("collectMaestroArtifacts", () => {
  it("收集 source Flow、JUnit、截图与日志，并忽略缺失 artifact 目录", () => {
    const repoRoot = mkdtempSync(join(tmpdir(), "sigla-maestro-artifacts-"));
    temporaryDirectories = [...temporaryDirectories, repoRoot];
    const flowPath = join(repoRoot, "apps/mobile/.maestro/markets.yaml");
    const junitPath = join(repoRoot, ".test-evidence/mobile/maestro-junit.xml");
    const artifactDirectory = join(repoRoot, ".test-evidence/mobile/maestro-artifacts");
    mkdirSync(join(artifactDirectory, "Markets 行情列表可见/logs"), { recursive: true });
    mkdirSync(join(artifactDirectory, "Markets 行情列表可见/takeScreenshot"), {
      recursive: true,
    });
    mkdirSync(join(flowPath, ".."), { recursive: true });
    writeFileSync(flowPath, "appId: pro.sigla.mobile.testnet\n---\n[]");
    writeFileSync(junitPath, "<testsuites />");
    writeFileSync(join(artifactDirectory, "Markets 行情列表可见/logs/maestro.log"), "log");
    writeFileSync(
      join(artifactDirectory, "Markets 行情列表可见/takeScreenshot/markets.png"),
      "png",
    );

    expect(collectMaestroArtifacts(flowPath, junitPath, artifactDirectory)).toEqual([
      { name: "Maestro Flow", path: flowPath, mimeType: "application/yaml", role: "source" },
      { name: "Maestro JUnit", path: junitPath, mimeType: "application/xml", role: "result" },
      {
        name: "Maestro log: maestro.log",
        path: join(artifactDirectory, "Markets 行情列表可见/logs/maestro.log"),
        mimeType: "text/plain",
        role: "log",
      },
      {
        name: "Maestro screenshot: markets.png",
        path: join(artifactDirectory, "Markets 行情列表可见/takeScreenshot/markets.png"),
        mimeType: "image/png",
        role: "screenshot",
      },
    ]);
    expect(collectMaestroArtifacts(flowPath, junitPath, join(repoRoot, "missing"))).toHaveLength(2);
  });
});
