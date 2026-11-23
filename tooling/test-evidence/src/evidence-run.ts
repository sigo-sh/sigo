import { execFileSync } from "node:child_process";

import { writeEvidenceArtifacts, type EvidenceArtifacts } from "./generate";
import type { EvidenceCatalog, EvidenceDesignation, EvidenceSnapshot } from "./model.types";

export interface EvidenceRunContext {
  repoRoot: string;
  generatedAt: string;
  git: EvidenceSnapshot["git"];
}

interface FinalizeEvidenceRunInput {
  outputDirectory: string;
  catalog: EvidenceCatalog;
  snapshot: EvidenceSnapshot;
  designations?: EvidenceDesignation[];
  silent?: boolean;
}

export interface FinalizedEvidenceRun {
  artifacts: EvidenceArtifacts;
  consoleOutput: string;
}

function runGit(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function createEvidenceRunContext(
  cwd: string,
  generatedAt = new Date(),
): EvidenceRunContext {
  const repoRoot = runGit(["rev-parse", "--show-toplevel"], cwd);
  return {
    repoRoot,
    generatedAt: generatedAt.toISOString(),
    git: {
      sha: runGit(["rev-parse", "HEAD"], repoRoot),
      dirty: runGit(["status", "--porcelain"], repoRoot).length > 0,
    },
  };
}

export function finalizeEvidenceRun({
  outputDirectory,
  catalog,
  snapshot,
  designations = [],
  silent = false,
}: FinalizeEvidenceRunInput): FinalizedEvidenceRun {
  const artifacts = writeEvidenceArtifacts(outputDirectory, catalog, snapshot, designations);
  const consoleOutput = silent
    ? ""
    : `${artifacts.cliOutput}\nSnapshot: ${artifacts.snapshotPath}\nPage: ${artifacts.htmlPath}\n`;
  return { artifacts, consoleOutput };
}
