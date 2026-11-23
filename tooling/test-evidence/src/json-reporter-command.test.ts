import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runJsonReporterCommand } from "./json-reporter-command";

const temporaryDirectories: string[] = [];

function makeTemporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "sigla-json-reporter-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("runJsonReporterCommand", () => {
  it("测试失败但 reporter 已写出 JSON 时继续生成证据", () => {
    const directory = makeTemporaryDirectory();
    const outputFile = join(directory, "vitest.json");
    const execute = vi.fn(() => {
      writeFileSync(outputFile, '{"testResults":[]}', "utf8");
      return { status: 1, signal: null };
    });

    expect(
      runJsonReporterCommand("pnpm", ["vitest", "run"], process.cwd(), outputFile, execute),
    ).toBe(1);
  });

  it("命令失败且没有 reporter JSON 时明确报错", () => {
    const directory = makeTemporaryDirectory();
    const outputFile = join(directory, "vitest.json");
    writeFileSync(outputFile, "stale output", "utf8");

    expect(() =>
      runJsonReporterCommand("pnpm", ["vitest", "run"], process.cwd(), outputFile, () => ({
        status: 1,
        signal: null,
      })),
    ).toThrow("未生成 JSON");
  });
});
