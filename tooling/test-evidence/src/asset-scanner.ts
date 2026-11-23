import type {
  EvidenceDesignation,
  ScannableTestFile,
  TestAsset,
  TestAssetInference,
  TestAssetScanResult,
} from "./model.types";

interface AssetScannerOptions {
  workspaceNames: Record<string, string>;
  designations?: EvidenceDesignation[];
}

interface InferenceRule {
  id: string;
  capabilityId: string;
  matches(sourceFile: string): boolean;
  explain(sourceFile: string): string;
}

const INFERENCE_RULES: InferenceRule[] = [
  {
    id: "perps-pnl",
    capabilityId: "perps.position.pnl",
    matches: (sourceFile) => sourceFile.startsWith("contexts/perps/") && /pnl/i.test(sourceFile),
    explain: (sourceFile) => `路径 ${sourceFile} 包含 Perps PnL 高信号术语`,
  },
  {
    id: "perps-liquidation",
    capabilityId: "perps.position.liquidation",
    matches: (sourceFile) =>
      sourceFile.startsWith("contexts/perps/") && /liquidation/i.test(sourceFile),
    explain: (sourceFile) => `路径 ${sourceFile} 包含 Perps liquidation 高信号术语`,
  },
  {
    id: "perps-cancel-order",
    capabilityId: "perps.order.cancel",
    matches: (sourceFile) =>
      sourceFile.startsWith("apps/web/e2e/") && /cancel-order/i.test(sourceFile),
    explain: (sourceFile) => `路径 ${sourceFile} 命中 cancel-order Web Journey 规则`,
  },
  {
    id: "perps-market-list",
    capabilityId: "perps.market-data.observe",
    matches: (sourceFile) =>
      sourceFile.startsWith("apps/mobile/.maestro/") && /markets-nav/i.test(sourceFile),
    explain: (sourceFile) => `路径 ${sourceFile} 命中 Markets 行情 Maestro 规则`,
  },
];

export function normalizeTestAssetPath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function isSupportedTestAssetPath(path: string): boolean {
  const sourceFile = normalizeTestAssetPath(path);
  return (
    /^apps\/mobile\/\.maestro\/.*\.ya?ml$/i.test(sourceFile) ||
    /^apps\/web\/e2e\/.*(?:\.spec|\.live-parity|\.testnet-write)\.[cm]?[jt]sx?$/i.test(
      sourceFile,
    ) ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(sourceFile)
  );
}

function classifyRunner(sourceFile: string): TestAsset["runner"] | undefined {
  if (/^apps\/mobile\/\.maestro\/.*\.ya?ml$/i.test(sourceFile)) return "maestro";
  if (
    /^apps\/web\/e2e\/.*(?:\.spec|\.live-parity|\.testnet-write)\.[cm]?[jt]sx?$/i.test(sourceFile)
  ) {
    return "playwright";
  }
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(sourceFile)) return "vitest";
  return undefined;
}

function resolveWorkspace(sourceFile: string, workspaceNames: Record<string, string>): string {
  const workspaceRoot = Object.keys(workspaceNames)
    .filter((candidate) => sourceFile === candidate || sourceFile.startsWith(`${candidate}/`))
    .sort((left, right) => right.length - left.length)[0];
  return workspaceRoot ? workspaceNames[workspaceRoot]! : "root";
}

function inferPlatform(sourceFile: string): TestAsset["platform"] {
  if (sourceFile.startsWith("apps/web/")) return "web";
  if (sourceFile.startsWith("apps/mobile/")) return "mobile";
  if (sourceFile.startsWith("apps/server/")) return "server";
  return "core";
}

function inferLayer(sourceFile: string, runner: TestAsset["runner"]): TestAsset["layer"] {
  if (runner === "playwright" || runner === "maestro") return "e2e";
  return sourceFile.includes(".integration.test.") ? "integration" : "unit";
}

function inferSuiteId(runner: TestAsset["runner"], workspace: string, sourceFile: string): string {
  if (runner === "playwright") {
    if (sourceFile.endsWith(".live-parity.ts")) return "web-live-parity";
    if (sourceFile.endsWith(".testnet-write.ts")) return "web-testnet-write";
    if (/\/differential-[^/]+\.spec\.[cm]?[jt]sx?$/i.test(sourceFile)) {
      return "web-differential";
    }
    return "web-journeys";
  }
  if (runner === "maestro") return "mobile-journeys";
  return `${workspace}:vitest`;
}

function extractTestNames(file: ScannableTestFile, runner: TestAsset["runner"]): string[] {
  if (runner === "maestro") {
    const flowName = /^name:\s*(.+?)\s*$/m.exec(file.content)?.[1];
    return flowName ? [flowName] : [];
  }

  const names: string[] = [];
  const testCall =
    /\b(?:it|test)(?:\.(?:skip|only|todo|fails))?\s*\(\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/gms;
  for (const match of file.content.matchAll(testCall)) {
    const name = match[1] ?? match[2] ?? match[3];
    if (name) names.push(name);
  }
  return names;
}

function inferMapping(sourceFile: string): {
  capabilityIds: string[];
  inference?: TestAssetInference;
} {
  const rule = INFERENCE_RULES.find((candidate) => candidate.matches(sourceFile));
  if (!rule) return { capabilityIds: [] };
  return {
    capabilityIds: [rule.capabilityId],
    inference: { ruleId: rule.id, explanation: rule.explain(sourceFile) },
  };
}

export function scanTestAssets(
  files: ScannableTestFile[],
  options: AssetScannerOptions,
): TestAssetScanResult {
  const assetsById = new Map<string, TestAsset>();
  const diagnostics: TestAssetScanResult["diagnostics"] = [];

  for (const file of files) {
    const sourceFile = normalizeTestAssetPath(file.path);
    const runner = classifyRunner(sourceFile);
    if (!runner) continue;

    const workspace = resolveWorkspace(sourceFile, options.workspaceNames);
    const assetId = `${runner}:${workspace}:${sourceFile}`;
    if (assetsById.has(assetId)) {
      diagnostics.push({
        code: "duplicate-asset",
        assetId,
        message: `测试资产重复：${assetId}`,
      });
      continue;
    }

    const testNames = extractTestNames(file, runner);
    const resolvedDesignations = (options.designations ?? []).filter(
      (designation) => designation.assetId === assetId && testNames.includes(designation.testName),
    );
    const inferred = inferMapping(sourceFile);
    const mappedCapabilityIds =
      resolvedDesignations.length > 0
        ? [
            ...new Set(
              resolvedDesignations.flatMap((designation) =>
                designation.associations.map((association) => association.capabilityId),
              ),
            ),
          ].sort()
        : inferred.capabilityIds;
    const mappingSource =
      resolvedDesignations.length > 0
        ? "explicit"
        : inferred.capabilityIds.length > 0
          ? "inferred"
          : "unmapped";

    assetsById.set(assetId, {
      id: assetId,
      runner,
      workspace,
      sourceFile,
      suiteId: inferSuiteId(runner, workspace, sourceFile),
      layer: inferLayer(sourceFile, runner),
      platform: inferPlatform(sourceFile),
      mappingSource,
      mappedCapabilityIds,
      testNames,
      ...(mappingSource === "inferred" && inferred.inference
        ? { inference: inferred.inference }
        : {}),
    });
  }

  return {
    assets: [...assetsById.values()].sort((left, right) => left.id.localeCompare(right.id)),
    diagnostics,
  };
}
