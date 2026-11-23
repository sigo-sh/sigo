import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { scanRepositoryTestAssets } from "./repository-asset-scanner";

const temporaryDirectories: string[] = [];

function writeFixture(root: string, path: string, content: string): void {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("scanRepositoryTestAssets", () => {
  it("从 workspace package.json 解析名称并排除 node_modules、生成物与 scratch", () => {
    const repoRoot = mkdtempSync(join(tmpdir(), "sigla-asset-scan-"));
    temporaryDirectories.push(repoRoot);
    writeFixture(repoRoot, "contexts/perps/package.json", '{"name":"@sigla/perps"}');
    writeFixture(repoRoot, "apps/web/package.json", '{"name":"web"}');
    writeFixture(repoRoot, "contexts/perps/src/PnL.test.ts", "it('pnl', () => {})");
    writeFixture(repoRoot, "apps/web/e2e/specs/order-flow.spec.ts", "test('order', () => {})");
    writeFixture(
      repoRoot,
      "apps/web/e2e/live-parity/trade-read.live-parity.ts",
      "test('parity', () => {})",
    );
    writeFixture(
      repoRoot,
      "apps/web/e2e/testnet-write/place-order.testnet-write.ts",
      "test('write', () => {})",
    );
    writeFixture(repoRoot, "node_modules/pkg/ignored.test.ts", "it('ignored', () => {})");
    writeFixture(repoRoot, ".scratch/ignored.test.ts", "it('ignored', () => {})");
    writeFixture(repoRoot, ".test-evidence/ignored.test.ts", "it('ignored', () => {})");
    writeFixture(
      repoRoot,
      ".worktrees/other/contexts/perps/src/ignored.test.ts",
      "it('ignored', () => {})",
    );

    const result = scanRepositoryTestAssets(repoRoot);

    expect(result.assets.map((asset) => asset.id)).toEqual([
      "playwright:web:apps/web/e2e/live-parity/trade-read.live-parity.ts",
      "playwright:web:apps/web/e2e/specs/order-flow.spec.ts",
      "playwright:web:apps/web/e2e/testnet-write/place-order.testnet-write.ts",
      "vitest:@sigla/perps:contexts/perps/src/PnL.test.ts",
    ]);
  });
});
