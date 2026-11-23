import { readArtifact, readJsonArtifact } from "./sigla-582-artifacts.mjs";
import { environmentsAreComparable } from "./sigla-582-environment.mjs";

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegative(value) {
  return isFiniteNumber(value) && value >= 0;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function addBlocker(blockers, code, message) {
  blockers.push({ code, message });
}

export async function validateDeviceInventory(manifest, manifestDirectory, blockers, artifacts) {
  const inventory = await readJsonArtifact(
    manifest.device?.inventoryArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "device.inventory",
  );
  const observed = inventory?.result?.devices?.find(
    ({ identifier }) => identifier === manifest.device?.identifier,
  );
  const valid =
    observed?.hardwareProperties?.marketingName === "iPhone 17" &&
    observed.hardwareProperties.reality === "physical" &&
    observed.deviceProperties?.ddiServicesAvailable === true &&
    observed.connectionProperties?.tunnelState === "connected" &&
    observed.deviceProperties?.osVersionNumber === manifest.device?.osVersion;
  if (!valid) {
    addBlocker(
      blockers,
      "device.inventory",
      "devicectl 原始清单必须证明目标 iPhone 17 当前可用且 iOS 版本一致",
    );
  }
  return observed ?? null;
}

export async function validateBaseline(manifest, manifestDirectory, blockers, artifacts) {
  const baseline = await readJsonArtifact(
    manifest.baseline?.evidenceArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "baseline.evidence",
  );
  const policyValid =
    isNonNegative(baseline?.powerImpactMaximum) &&
    isNonNegative(baseline?.cpuSlopeMaximumPerMinute) &&
    isNonNegative(baseline?.memorySlopeMaximumMbPerMinute) &&
    isNonNegative(baseline?.sustainedSeriousThermalSecondsMaximum) &&
    Number.isInteger(baseline?.hitchCountMaximum) &&
    baseline.hitchCountMaximum >= 0 &&
    Number.isInteger(baseline?.minimumInteractionSamplesPerWindowAndAction) &&
    baseline.minimumInteractionSamplesPerWindowAndAction > 0 &&
    isFiniteNumber(baseline?.resourceSampleIntervalMaximumSeconds) &&
    baseline.resourceSampleIntervalMaximumSeconds > 0 &&
    isNonNegative(baseline?.ambientToleranceCelsius);
  const identityValid =
    baseline?.format === "sigla-572-baseline-v1" &&
    baseline.issue === "SIGLA-572" &&
    /^[a-f0-9]{40}$/u.test(baseline.sourceCommit) &&
    isNonEmptyString(baseline.recordedAt) &&
    Number.isFinite(Date.parse(baseline.recordedAt)) &&
    baseline.deviceIdentifier === manifest.device?.identifier &&
    baseline.measurementMethod === manifest.environment?.measurementMethod;
  if (!identityValid) {
    addBlocker(
      blockers,
      "baseline.identity",
      "SIGLA-572 基线产物必须绑定源码、设备、时间和测量方法",
    );
  }
  if (!policyValid) {
    addBlocker(blockers, "baseline.policy", "SIGLA-572 必须预先固定样本量、采样间隔和非负性能门槛");
  }
  if (
    !policyValid ||
    !environmentsAreComparable(
      manifest.environment,
      baseline?.environment,
      baseline?.ambientToleranceCelsius,
    )
  ) {
    addBlocker(
      blockers,
      "baseline.environment",
      "基线与候选的 iOS、亮度、充电、低电量、环境和网络不可比",
    );
  }
  const rawArtifacts = baseline?.rawArtifacts;
  if (
    !Array.isArray(rawArtifacts) ||
    !["perps", "spot"].every(
      (market) => rawArtifacts.filter((artifact) => artifact.market === market).length === 1,
    )
  ) {
    addBlocker(blockers, "baseline.artifacts", "SIGLA-572 必须分别保留 perps 与 spot 原始基线产物");
  } else {
    for (const artifact of rawArtifacts) {
      await readArtifact(artifact, manifestDirectory, blockers, artifacts);
    }
  }
  return baseline;
}
