import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("test:evidence unified command", () => {
  it("选择 Kernel 时一次生成 canonical snapshot、CLI、静态页与 raw result，并诚实省略其他 suites", () => {
    const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).trim();
    const outputDirectory = mkdtempSync(join(tmpdir(), "sigla-evidence-command-"));
    temporaryDirectories.push(outputDirectory);

    const result = spawnSync(
      "pnpm",
      [
        "exec",
        "tsx",
        "tooling/test-evidence/src/evidence-cli.ts",
        "--suites=kernel",
        `--output=${outputDirectory}`,
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.match(/Sigla 本地测试证据地图/g)).toHaveLength(1);
    const snapshot = JSON.parse(readFileSync(join(outputDirectory, "snapshot.json"), "utf8")) as {
      suites: Array<{ id: string; status: string }>;
    };
    expect(snapshot.suites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "perps-kernel", status: "partial" }),
        expect.objectContaining({ id: "web-journeys", status: "omitted" }),
        expect.objectContaining({ id: "mobile-journeys", status: "omitted" }),
      ]),
    );
    expect(readFileSync(join(outputDirectory, "summary.txt"), "utf8")).toContain(
      "Sigla 本地测试证据地图",
    );
    expect(readFileSync(join(outputDirectory, "index.html"), "utf8")).toContain("完整能力证据");
    expect(readFileSync(join(repoRoot, ".test-evidence/kernel/vitest.json"), "utf8")).toContain(
      "testResults",
    );
    // 本用例整跑一遍 evidence-cli 子进程（tsx 启动 + 一次 vitest + 全仓测试资产扫描），
    // 默认 5s 兜不住，慢机器上恒超时
  }, 60_000);
});
