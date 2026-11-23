import { relative } from "node:path";

import { isEvidenceTestMetadata } from "./evidence-test-metadata";
import type { EvidenceRecord, EvidenceSnapshot, EvidenceStatus } from "./model.types";
import { isRecord, isStringArray } from "./snapshot-schema";
import type { EvidenceTestMetadata } from "./vitest";

export interface VitestAdapterContext {
  workspace: string;
  repoRoot: string;
  suiteId: string;
  evidenceKinds: EvidenceSnapshot["suites"][number]["evidenceKinds"];
  suiteStatus?: EvidenceSnapshot["suites"][number]["status"];
  selection?: EvidenceSnapshot["suites"][number]["selection"];
  detail?: string;
  defaultLayer: EvidenceRecord["layer"];
  defaultPlatform: EvidenceRecord["platform"];
  environment: string;
  generatedAt: string;
  git: EvidenceSnapshot["git"];
}

interface VitestAssertion {
  ancestorTitles: string[];
  title: string;
  status: EvidenceStatus;
  duration: number;
  error?: string;
  evidence?: EvidenceTestMetadata;
}

function readAssertion(value: unknown): VitestAssertion | undefined {
  if (!isRecord(value)) return undefined;
  const meta = value["meta"];
  const evidence = isRecord(meta) ? meta["evidence"] : undefined;
  const status = value["status"];
  if (
    !isStringArray(value["ancestorTitles"]) ||
    typeof value["title"] !== "string" ||
    (status !== "passed" && status !== "failed" && status !== "skipped")
  ) {
    const testTitle = typeof value["title"] === "string" ? value["title"] : "unknown test";
    throw new Error(`Vitest assertion 无效：${testTitle}`);
  }
  if (evidence !== undefined && !isEvidenceTestMetadata(evidence)) {
    throw new Error(`Vitest evidence metadata 无效：${value["title"]}`);
  }

  const failureMessages = value["failureMessages"];
  const error = isStringArray(failureMessages) ? failureMessages.join("\n") : undefined;

  return {
    ancestorTitles: value["ancestorTitles"],
    title: value["title"],
    status,
    duration: typeof value["duration"] === "number" ? value["duration"] : 0,
    ...(error ? { error } : {}),
    ...(evidence ? { evidence } : {}),
  };
}

function toRepoRelativePath(repoRoot: string, absolutePath: string): string {
  return relative(repoRoot, absolutePath).replaceAll("\\", "/");
}

export function createSnapshotFromVitestJson(
  input: unknown,
  context: VitestAdapterContext,
): EvidenceSnapshot {
  if (!isRecord(input) || !Array.isArray(input["testResults"])) {
    throw new Error("Vitest JSON 缺少 testResults");
  }

  const evidence = input["testResults"].flatMap((testFile) => {
    if (!isRecord(testFile) || typeof testFile["name"] !== "string") {
      throw new Error("Vitest JSON testResult 缺少 name");
    }
    if (!Array.isArray(testFile["assertionResults"])) {
      throw new Error(`Vitest JSON ${testFile["name"]} 缺少 assertionResults`);
    }

    const sourceFile = toRepoRelativePath(context.repoRoot, testFile["name"]);
    return testFile["assertionResults"].flatMap((rawAssertion) => {
      const assertion = readAssertion(rawAssertion);
      if (!assertion) return [];
      const fullName = [...assertion.ancestorTitles, assertion.title].join(" > ");
      return [
        {
          id: `${context.workspace}:${sourceFile}#${fullName}`,
          runner: "vitest",
          workspace: context.workspace,
          layer: assertion.evidence?.layer ?? context.defaultLayer,
          platform: assertion.evidence?.platform ?? context.defaultPlatform,
          environment: context.environment,
          sourceFile,
          name: assertion.title,
          status: assertion.status,
          attempts: [
            {
              status: assertion.status,
              durationMs: assertion.duration,
              ...(assertion.error ? { error: assertion.error } : {}),
            },
          ],
          retry: 0,
          durationMs: assertion.duration,
          timestamp: context.generatedAt,
          mappingSource: assertion.evidence ? "explicit" : "unmapped",
          evidenceSource: "real",
          associations: assertion.evidence
            ? assertion.evidence.scenarioIds.map((scenarioId) => ({
                capabilityId: assertion.evidence!.capabilityId,
                evidenceKind: assertion.evidence!.evidenceKind,
                scenarioId,
              }))
            : [],
          artifacts: [],
        } satisfies EvidenceRecord,
      ];
    });
  });

  return {
    schemaVersion: 1,
    generatedAt: context.generatedAt,
    git: context.git,
    suites: [
      {
        id: context.suiteId,
        runner: "vitest",
        status: context.suiteStatus ?? "executed",
        evidenceKinds: context.evidenceKinds,
        ...(context.selection ? { selection: context.selection } : {}),
        ...(context.detail ? { detail: context.detail } : {}),
      },
    ],
    assets: [],
    assetDiagnostics: [],
    evidence,
  };
}
