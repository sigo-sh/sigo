import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { evaluateEvidenceMap } from "./evaluator";
import type { EvidenceCatalog, EvidenceDesignation } from "./model.types";
import { renderEvidenceCli, renderEvidenceHtml } from "./renderers";
import { isEvidenceSnapshot } from "./snapshot-schema";
import { validateEvidenceSystem } from "./validator";

export interface EvidenceArtifactPaths {
  snapshotPath: string;
  cliPath: string;
  htmlPath: string;
}

export interface EvidenceArtifacts extends EvidenceArtifactPaths {
  cliOutput: string;
}

export function writeEvidenceArtifacts(
  outputDirectory: string,
  catalog: EvidenceCatalog,
  snapshotInput: unknown,
  designations: EvidenceDesignation[] = [],
): EvidenceArtifacts {
  const validationIssues = validateEvidenceSystem(catalog, snapshotInput, designations);
  if (validationIssues.length > 0 || !isEvidenceSnapshot(snapshotInput)) {
    const codes = validationIssues.map((issue) => issue.code).join(", ");
    throw new Error(`测试证据输入校验失败：${codes}`);
  }

  const evidenceMap = evaluateEvidenceMap(catalog, snapshotInput);
  const snapshotPath = join(outputDirectory, "snapshot.json");
  const cliPath = join(outputDirectory, "summary.txt");
  const htmlPath = join(outputDirectory, "index.html");
  const cliOutput = renderEvidenceCli(evidenceMap, snapshotInput);
  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(snapshotPath, `${JSON.stringify(snapshotInput, null, 2)}\n`, "utf8");
  writeFileSync(cliPath, cliOutput, "utf8");
  writeFileSync(htmlPath, renderEvidenceHtml(evidenceMap, snapshotInput), "utf8");

  return { snapshotPath, cliPath, htmlPath, cliOutput };
}
