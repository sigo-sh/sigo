import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { isSupportedTestAssetPath, normalizeTestAssetPath, scanTestAssets } from "./asset-scanner";
import type { EvidenceDesignation, ScannableTestFile, TestAssetScanResult } from "./model.types";

const IGNORED_DIRECTORIES = new Set([
  ".git",
  ".scratch",
  ".test-evidence",
  ".turbo",
  ".worktrees",
  "coverage",
  "dist",
  "node_modules",
]);

export function scanRepositoryTestAssets(
  repoRoot: string,
  designations: EvidenceDesignation[] = [],
): TestAssetScanResult {
  const files: ScannableTestFile[] = [];
  const workspaceNames: Record<string, string> = {};

  function visit(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) continue;
      const absolutePath = join(directory, entry.name);
      const sourceFile = normalizeTestAssetPath(relative(repoRoot, absolutePath));
      if (entry.isDirectory()) {
        visit(absolutePath);
        continue;
      }
      if (entry.name === "package.json" && sourceFile !== "package.json") {
        const packageJson = JSON.parse(readFileSync(absolutePath, "utf8")) as unknown;
        if (
          typeof packageJson === "object" &&
          packageJson !== null &&
          "name" in packageJson &&
          typeof packageJson.name === "string"
        ) {
          workspaceNames[normalizeTestAssetPath(relative(repoRoot, directory))] = packageJson.name;
        }
      }
      if (isSupportedTestAssetPath(sourceFile)) {
        files.push({ path: sourceFile, content: readFileSync(absolutePath, "utf8") });
      }
    }
  }

  visit(repoRoot);
  return scanTestAssets(files, { workspaceNames, designations });
}
