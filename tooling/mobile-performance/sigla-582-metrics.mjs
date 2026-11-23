const WINDOWS = ["start", "steady", "minute30"];
const INTERACTION_ACTIONS = [
  "priceInput",
  "sizeInput",
  "notionalInput",
  "slider",
  "bottomSheetFirstOpen",
  "bottomSheetReopen",
  "marketSwitch",
];
const THERMAL_STATES = new Set(["nominal", "fair", "serious", "critical"]);

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegative(value) {
  return isFiniteNumber(value) && value >= 0;
}

function addBlocker(blockers, code, message) {
  blockers.push({ code, message });
}

function percentile95(values) {
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.ceil(ordered.length * 0.95) - 1];
}

function linearSlopePerMinute(samples, valueKey) {
  const points = samples.map((sample) => ({
    x: sample.elapsedSeconds / 60,
    y: sample[valueKey],
  }));
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const denominator = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  if (denominator === 0) return Number.POSITIVE_INFINITY;
  return (
    points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / denominator
  );
}

export function validateInteractions(evidence, minimumSamples, blockers) {
  const responseP95Ms = {};
  let maximumMs = 0;
  let over250Ms = 0;
  if (!Array.isArray(evidence.interactions)) {
    addBlocker(blockers, `run.${evidence.market}.interactions`, "缺少原生触摸到首次可见响应样本");
    return { responseP95Ms, maximumMs: null, over250Ms: null, sampleCount: 0 };
  }
  for (const window of WINDOWS) {
    responseP95Ms[window] = {};
    for (const action of INTERACTION_ACTIONS) {
      const samples = evidence.interactions
        .filter((sample) => sample.window === window && sample.action === action)
        .map(({ latencyMs }) => latencyMs);
      const code = `run.${evidence.market}.${window}.${action}`;
      if (
        samples.length < minimumSamples ||
        samples.some((latencyMs) => !isNonNegative(latencyMs))
      ) {
        addBlocker(blockers, `${code}.samples`, `${window}/${action} 样本不足或含非法值`);
        responseP95Ms[window][action] = null;
        continue;
      }
      const p95 = percentile95(samples);
      responseP95Ms[window][action] = p95;
      maximumMs = Math.max(maximumMs, ...samples);
      over250Ms += samples.filter((latencyMs) => latencyMs > 250).length;
      if (p95 > 100) addBlocker(blockers, `${code}.p95`, `${window}/${action} P95 超过 100ms`);
    }
  }
  if (over250Ms > 0) {
    addBlocker(blockers, `run.${evidence.market}.stalls`, "存在 >250ms 的原生交互卡顿样本");
  }
  return {
    responseP95Ms,
    maximumMs,
    over250Ms,
    sampleCount: evidence.interactions.length,
  };
}

export function validateResources(evidence, baseline, durationSeconds, blockers) {
  const resources = evidence.resources;
  const valid =
    Array.isArray(resources) &&
    resources.length >= 3 &&
    resources.every(
      (sample) =>
        isNonNegative(sample.elapsedSeconds) &&
        isNonNegative(sample.cpuPercent) &&
        isNonNegative(sample.memoryMb) &&
        isNonNegative(sample.powerImpact) &&
        THERMAL_STATES.has(sample.thermalState),
    ) &&
    resources[0].elapsedSeconds === 0 &&
    resources.every((sample, index) => {
      if (index === 0) return true;
      const interval = sample.elapsedSeconds - resources[index - 1].elapsedSeconds;
      return interval > 0 && interval <= baseline.resourceSampleIntervalMaximumSeconds;
    }) &&
    resources.at(-1).elapsedSeconds >= durationSeconds &&
    resources.at(-1).elapsedSeconds <=
      durationSeconds + baseline.resourceSampleIntervalMaximumSeconds;
  if (!valid) {
    addBlocker(
      blockers,
      `run.${evidence.market}.resources`,
      "CPU、内存、thermal、power 时间序列非法或未覆盖 30 分钟",
    );
    return null;
  }

  const cpuSlopePerMinute = linearSlopePerMinute(resources, "cpuPercent");
  const memorySlopeMbPerMinute = linearSlopePerMinute(resources, "memoryMb");
  let sustainedSeriousThermalSeconds = 0;
  for (let index = 0; index < resources.length - 1; index += 1) {
    if (["serious", "critical"].includes(resources[index].thermalState)) {
      sustainedSeriousThermalSeconds +=
        resources[index + 1].elapsedSeconds - resources[index].elapsedSeconds;
    }
  }
  const powerImpact =
    resources.reduce((sum, sample) => sum + sample.powerImpact, 0) / resources.length;
  if (cpuSlopePerMinute > baseline.cpuSlopeMaximumPerMinute) {
    addBlocker(blockers, `run.${evidence.market}.cpu`, "CPU 稳态趋势超过 SIGLA-572 门槛");
  }
  if (memorySlopeMbPerMinute > baseline.memorySlopeMaximumMbPerMinute) {
    addBlocker(blockers, `run.${evidence.market}.memory`, "内存稳态趋势超过 SIGLA-572 门槛");
  }
  if (sustainedSeriousThermalSeconds > baseline.sustainedSeriousThermalSecondsMaximum) {
    addBlocker(
      blockers,
      `run.${evidence.market}.thermal`,
      "持续 serious/critical 热状态超过 SIGLA-572 门槛",
    );
  }
  if (powerImpact > baseline.powerImpactMaximum) {
    addBlocker(blockers, `run.${evidence.market}.power`, "功耗超过 SIGLA-572 门槛");
  }
  return {
    cpuSlopePerMinute,
    memorySlopeMbPerMinute,
    sustainedSeriousThermalSeconds,
    powerImpact,
  };
}
