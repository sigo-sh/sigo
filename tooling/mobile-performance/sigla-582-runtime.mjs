import { readJsonArtifact } from "./sigla-582-artifacts.mjs";

const MARKETS = ["perps", "spot"];
const COST_CATEGORIES = ["domain", "notification", "reactRender", "nativeCommit"];

function isNonNegative(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function deriveRuntime(source) {
  const waitSamplesValid =
    Array.isArray(source?.displayWaitSamplesMs) &&
    source.displayWaitSamplesMs.length > 0 &&
    source.displayWaitSamplesMs.every(isNonNegative);
  return {
    waitSamplesValid,
    displayAddedWaitMaximumMs: waitSamplesValid ? Math.max(...source.displayWaitSamplesMs) : null,
    pendingQueueBounded:
      isNonNegative(source?.pendingQueuePeak) &&
      isNonNegative(source?.pendingQueueLimit) &&
      source.pendingQueuePeak <= source.pendingQueueLimit,
    eventsComplete: MARKETS.every((market) => {
      const counts = source?.markets?.[market];
      return (
        Number.isInteger(counts?.eventsReceived) &&
        counts.eventsReceived > 0 &&
        counts.eventsProcessed === counts.eventsReceived
      );
    }),
    commandsUnthrottled: MARKETS.every((market) => {
      const counts = source?.markets?.[market];
      return (
        Number.isInteger(counts?.commandsExpected) &&
        counts.commandsExpected > 0 &&
        counts.commandsRead === counts.commandsExpected
      );
    }),
  };
}

function summarizeCosts(costSource) {
  const valid =
    Array.isArray(costSource?.samples) &&
    costSource.samples.every(
      (sample) =>
        MARKETS.includes(sample.market) &&
        COST_CATEGORIES.includes(sample.category) &&
        isNonNegative(sample.durationMs),
    ) &&
    MARKETS.every((market) =>
      COST_CATEGORIES.every((category) =>
        costSource.samples.some(
          (sample) => sample.market === market && sample.category === category,
        ),
      ),
    );
  const totals = Object.fromEntries(
    MARKETS.map((market) => [
      market,
      Object.fromEntries(
        COST_CATEGORIES.map((category) => [
          category,
          valid
            ? costSource.samples
                .filter((sample) => sample.market === market && sample.category === category)
                .reduce((sum, sample) => sum + sample.durationMs, 0)
            : null,
        ]),
      ),
    ]),
  );
  return { valid, totals };
}

function proofSummary(proof) {
  if (!proof) return null;
  return {
    format: proof.format ?? null,
    sourceCommit: proof.sourceCommit ?? null,
    sourceArtifact: proof.sourceArtifact ?? null,
  };
}

function costSummary(costs) {
  if (!costs) return null;
  return {
    format: costs.format ?? null,
    sourceCommit: costs.sourceCommit ?? null,
    sourceArtifact: costs.sourceArtifact ?? null,
    remainingHotspots: costs.remainingHotspots ?? null,
  };
}

export async function validateRuntime(manifest, identity, manifestDirectory, blockers, artifacts) {
  const proof = await readJsonArtifact(
    manifest.runtime?.proofArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "runtime.proof",
  );
  const source = await readJsonArtifact(
    proof?.sourceArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "runtime.source",
  );
  const derived = deriveRuntime(source);
  const proofValid =
    proof?.format === "sigla-582-runtime-v1" &&
    proof.sourceCommit === identity?.sourceCommit &&
    source?.format === "sigla-581-runtime-source-v1" &&
    source.sourceCommit === identity?.sourceCommit &&
    derived.waitSamplesValid &&
    derived.displayAddedWaitMaximumMs <= 100 &&
    derived.pendingQueueBounded &&
    derived.eventsComplete &&
    derived.commandsUnthrottled;
  if (!proofValid) {
    blockers.push({
      code: "runtime.proof",
      message: "运行时证据必须匹配候选并证明等待、队列、事件与命令约束",
    });
  }

  const costs = await readJsonArtifact(
    manifest.runtime?.costBreakdownArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "runtime.costs",
  );
  const costSource = await readJsonArtifact(
    costs?.sourceArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "runtime.cost-source",
  );
  const costResult = summarizeCosts(costSource);
  const costsValid =
    costs?.format === "sigla-582-costs-v1" &&
    costs.sourceCommit === identity?.sourceCommit &&
    Array.isArray(costs.remainingHotspots) &&
    costSource?.format === "sigla-582-cost-source-v1" &&
    costSource.sourceCommit === identity?.sourceCommit &&
    costResult.valid;
  if (!costsValid) {
    blockers.push({
      code: "runtime.costs",
      message: "成本证据必须匹配候选并区分 domain、通知、React 与原生提交",
    });
  }
  const reportedRuntime = {
    displayAddedWaitMaximumMs: derived.displayAddedWaitMaximumMs,
    pendingQueueBounded: derived.pendingQueueBounded,
    eventsComplete: derived.eventsComplete,
    commandsUnthrottled: derived.commandsUnthrottled,
  };
  return {
    proof: proofSummary(proof),
    derived: reportedRuntime,
    costs: costSummary(costs),
    totals: costResult.totals,
  };
}
