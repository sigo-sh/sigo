import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readArtifact, readJsonArtifact } from "./sigla-582-artifacts.mjs";
import { validateBaseline, validateDeviceInventory } from "./sigla-582-baseline.mjs";
import { environmentIsComplete, environmentsAreComparable } from "./sigla-582-environment.mjs";
import { inspectSignedIpa } from "./sigla-582-ipa-inspection.mjs";
import { validateInteractions, validateResources } from "./sigla-582-metrics.mjs";
import { validateRuntime } from "./sigla-582-runtime.mjs";

function parseArguments(argv) {
  if (argv[0] !== "check") {
    throw new Error("用法：sigla-582-acceptance.mjs check --manifest <path> --report <path>");
  }
  const options = {};
  for (let index = 1; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag?.startsWith("--") || !value) throw new Error(`无效参数：${flag ?? "<missing>"}`);
    options[flag.slice(2)] = value;
  }
  if (!options.manifest || !options.report) throw new Error("必须同时提供 --manifest 与 --report");
  return options;
}

function addBlocker(blockers, code, message) {
  blockers.push({ code, message });
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function validateManifest(manifest, blockers, allowTestFixture) {
  const { device = {}, environment = {}, baseline = {}, candidate = {} } = manifest;
  if (manifest.evidenceKind !== "live-acceptance" && !allowTestFixture) {
    addBlocker(blockers, "evidence.kind", "生产入口只接受 live-acceptance 证据");
  }
  if (device.marketingName !== "iPhone 17" || device.reality !== "physical") {
    addBlocker(blockers, "device.model", "必须使用 marketingName 为 iPhone 17 的物理设备");
  }
  if (device.state !== "available") {
    addBlocker(blockers, "device.available", "目标设备必须处于 available 状态");
  }
  if (!environmentIsComplete(environment)) {
    addBlocker(
      blockers,
      "environment.complete",
      "亮度、未充电状态、低电量、iOS、环境、网络和方法必须完整记录",
    );
  }
  if (baseline.issue !== "SIGLA-572" || baseline.state !== "Done") {
    addBlocker(blockers, "baseline.state", "SIGLA-572 真机原始基线必须完成");
  }
  if (candidate.issue !== "SIGLA-581" || candidate.state !== "Done") {
    addBlocker(blockers, "candidate.state", "SIGLA-581 合流候选必须完成");
  }
  validateTraceability(manifest.traceability, blockers);
}

function validateTraceability(traceability = {}, blockers) {
  const strings = ["userTestFlightBuild", "baselineRelationship", "candidateRelationship"];
  const complete =
    strings.every((field) => isNonEmptyString(traceability[field])) &&
    Array.isArray(traceability.symptomsNotReproduced) &&
    Array.isArray(traceability.limitations);
  if (!complete) {
    addBlocker(
      blockers,
      "traceability.complete",
      "TestFlight、基线、候选、未复现症状与限制必须可追溯",
    );
  }
}

async function validateCandidate(manifest, manifestDirectory, blockers, artifacts, inspectIpa) {
  const identity = await readJsonArtifact(
    manifest.candidate?.identityArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "candidate.identity",
  );
  const identityValid =
    identity?.format === "sigla-582-candidate-v1" &&
    /^[a-f0-9]{40}$/u.test(identity.sourceCommit) &&
    identity.configuration === "Release" &&
    identity.platform === "iphoneos" &&
    identity.signed === true &&
    isNonEmptyString(identity.signatureKind) &&
    !identity.signatureKind.toLowerCase().includes("ad-hoc") &&
    isNonEmptyString(identity.teamIdentifier) &&
    identity.bundleIdentifier === "pro.sigla.mobile" &&
    isNonEmptyString(identity.version) &&
    identity.sourceArtifacts &&
    ["sourceArchive", "lockfile", "compilerCoverage"].every(
      (kind) => identity.sourceArtifacts[kind],
    );
  if (!identityValid) {
    addBlocker(
      blockers,
      "candidate.identity",
      "候选身份必须证明签名 iphoneos Release、源码、Team 与版本",
    );
  }

  const packageContents = await readArtifact(
    identity?.artifact,
    manifestDirectory,
    blockers,
    artifacts,
  );
  if (!packageContents) {
    addBlocker(blockers, "candidate.package", "必须保留候选签名 IPA 的可复核文件");
  } else {
    try {
      const inspection = await inspectIpa(resolve(manifestDirectory, identity.artifact.path));
      const inspectionValid =
        inspection.supportedPlatform === "iPhoneOS" &&
        inspection.platformName === "iphoneos" &&
        inspection.signed &&
        inspection.teamIdentifier === identity.teamIdentifier &&
        inspection.bundleIdentifier === identity.bundleIdentifier &&
        inspection.version === identity.version &&
        inspection.authorities.includes(identity.signatureKind);
      if (!inspectionValid) {
        addBlocker(
          blockers,
          "candidate.package-inspection",
          "IPA 内的平台、签名、Team、bundle 或版本与候选身份不一致",
        );
      }
    } catch (error) {
      addBlocker(blockers, "candidate.package-inspection", `无法验证候选 IPA：${error.message}`);
    }
  }
  if (identity?.sourceArtifacts) {
    for (const descriptor of Object.values(identity.sourceArtifacts)) {
      await readArtifact(descriptor, manifestDirectory, blockers, artifacts);
    }
  }
  const install = await readJsonArtifact(
    manifest.candidate?.installProofArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "candidate.install-proof",
  );
  const installOutput = await readJsonArtifact(
    install?.rawArtifact,
    manifestDirectory,
    blockers,
    artifacts,
    "candidate.install-output",
  );
  const installValid =
    install?.format === "sigla-582-install-v1" &&
    install.installed === true &&
    install.deviceIdentifier === manifest.device?.identifier &&
    install.bundleIdentifier === identity?.bundleIdentifier &&
    install.candidateArtifactSha256 === identity?.artifact?.sha256 &&
    Number.isFinite(Date.parse(install.recordedAt)) &&
    installOutput?.info?.outcome === "success";
  if (!installValid) {
    addBlocker(blockers, "candidate.install-proof", "候选必须有目标 iPhone 17 的实际安装证明");
  }
  return identity;
}

function rawEvidenceIsBound(rawEvidence, runEvidence, format) {
  return (
    rawEvidence?.format === format &&
    rawEvidence.market === runEvidence.market &&
    rawEvidence.deviceIdentifier === runEvidence.deviceIdentifier &&
    rawEvidence.candidateArtifactSha256 === runEvidence.candidateArtifactSha256 &&
    rawEvidence.startedAt === runEvidence.startedAt &&
    rawEvidence.endedAt === runEvidence.endedAt &&
    rawEvidence.dataSource === "hyperliquid-live"
  );
}

async function validateRun(
  evidence,
  manifest,
  identity,
  baseline,
  manifestDirectory,
  blockers,
  artifacts,
) {
  const market = evidence?.market ?? "unknown";
  const durationSeconds = (Date.parse(evidence?.endedAt) - Date.parse(evidence?.startedAt)) / 1000;
  if (
    evidence?.format !== "sigla-582-run-v1" ||
    !["perps", "spot"].includes(market) ||
    evidence.deviceIdentifier !== manifest.device?.identifier ||
    evidence.candidateArtifactSha256 !== identity?.artifact?.sha256 ||
    !isFiniteNumber(durationSeconds) ||
    durationSeconds < 1800
  ) {
    addBlocker(
      blockers,
      `run.${market}.identity`,
      "运行必须匹配设备、候选、市场且持续至少 1800 秒",
    );
  }
  if (
    !environmentsAreComparable(
      evidence?.environment,
      manifest.environment,
      baseline?.ambientToleranceCelsius,
    )
  ) {
    addBlocker(blockers, `run.${market}.environment`, "运行环境与候选验收环境不一致");
  }
  const rawArtifacts = evidence?.rawArtifacts;
  const interactionEvidence = await readJsonArtifact(
    rawArtifacts?.interactions,
    manifestDirectory,
    blockers,
    artifacts,
    `run.${market}.interaction-evidence`,
  );
  const hitches = await readJsonArtifact(
    rawArtifacts?.hitches,
    manifestDirectory,
    blockers,
    artifacts,
    `run.${market}.hitch-evidence`,
  );
  const resourceEvidence = await readJsonArtifact(
    rawArtifacts?.resources,
    manifestDirectory,
    blockers,
    artifacts,
    `run.${market}.resource-evidence`,
  );
  await readArtifact(rawArtifacts?.trace, manifestDirectory, blockers, artifacts);
  if (
    !rawEvidenceIsBound(interactionEvidence, evidence, "sigla-582-native-interactions-v1") ||
    interactionEvidence.timingMethod !== "native-touch-to-first-visible-frame"
  ) {
    addBlocker(
      blockers,
      `run.${market}.interaction-method`,
      "交互原始证据必须从原生触摸计到首次可见帧",
    );
  }
  if (
    !rawEvidenceIsBound(hitches, evidence, "sigla-582-animation-hitches-v1") ||
    !isNonEmptyString(hitches?.method) ||
    hitches.timingBasis !== "system-refresh-rate" ||
    !isFiniteNumber(hitches?.systemRefreshRateHz) ||
    hitches.systemRefreshRateHz <= 0 ||
    !Number.isInteger(hitches?.count) ||
    hitches.count < 0 ||
    hitches.count > baseline?.hitchCountMaximum ||
    !["slider", "bottomSheet"].every((action) => hitches?.affectedInteractions?.includes(action))
  ) {
    addBlocker(blockers, `run.${market}.hitches`, "缺少合法的真实设备刷新率与 hitch 结果");
  }
  if (!rawEvidenceIsBound(resourceEvidence, evidence, "sigla-582-resource-series-v1")) {
    addBlocker(blockers, `run.${market}.resource-evidence`, "资源原始证据格式不合法");
  }

  const interactions = validateInteractions(
    { market, interactions: interactionEvidence?.samples },
    baseline?.minimumInteractionSamplesPerWindowAndAction,
    blockers,
  );
  const resources = validateResources(
    { market, resources: resourceEvidence?.samples },
    baseline ?? {},
    durationSeconds,
    blockers,
  );
  return {
    market,
    durationSeconds,
    responseP95Ms: interactions.responseP95Ms,
    interactions,
    resources,
    hitches,
  };
}

async function validateRuns(manifest, identity, baseline, manifestDirectory, blockers, artifacts) {
  if (!Array.isArray(manifest.runArtifacts) || manifest.runArtifacts.length !== 2) {
    addBlocker(blockers, "runs.markets", "必须恰好提供 perps 与 spot 两份结构化 30 分钟证据");
    return [];
  }
  const runs = [];
  for (const descriptor of manifest.runArtifacts) {
    const evidence = await readJsonArtifact(
      descriptor,
      manifestDirectory,
      blockers,
      artifacts,
      "runs.evidence",
    );
    if (evidence) {
      runs.push(
        await validateRun(
          evidence,
          manifest,
          identity,
          baseline,
          manifestDirectory,
          blockers,
          artifacts,
        ),
      );
    }
  }
  const markets = runs.map(({ market }) => market);
  if (
    !["perps", "spot"].every((market) => markets.filter((value) => value === market).length === 1)
  ) {
    addBlocker(blockers, "runs.markets", "结构化证据必须分别且仅覆盖 perps 与 spot");
  }
  return runs;
}

export async function evaluateAcceptance(
  manifest,
  manifestDirectory,
  { allowTestFixture = false, inspectIpa = inspectSignedIpa } = {},
) {
  const blockers = [];
  const artifacts = [];
  validateManifest(manifest, blockers, allowTestFixture);
  const observedDevice = await validateDeviceInventory(
    manifest,
    manifestDirectory,
    blockers,
    artifacts,
  );
  const baseline = await validateBaseline(manifest, manifestDirectory, blockers, artifacts);
  const identity = await validateCandidate(
    manifest,
    manifestDirectory,
    blockers,
    artifacts,
    inspectIpa,
  );
  const runtime = await validateRuntime(manifest, identity, manifestDirectory, blockers, artifacts);
  const runs = await validateRuns(
    manifest,
    identity,
    baseline,
    manifestDirectory,
    blockers,
    artifacts,
  );
  const status = blockers.length > 0 ? "blocked" : allowTestFixture ? "fixture-passed" : "passed";
  return {
    issue: "SIGLA-582",
    evidenceKind: manifest.evidenceKind ?? "unspecified",
    recordedAt: manifest.recordedAt ?? null,
    status,
    blockers,
    device: { declared: manifest.device ?? null, observed: observedDevice },
    environment: manifest.environment ?? null,
    baseline: { reference: manifest.baseline ?? null, evidence: baseline },
    candidate: { issue: manifest.candidate?.issue, state: manifest.candidate?.state, identity },
    runtime,
    traceability: manifest.traceability ?? null,
    inventory: manifest.inventory ?? null,
    runs,
    artifacts,
  };
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const manifestPath = resolve(options.manifest);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const report = await evaluateAcceptance(manifest, dirname(manifestPath));
  await writeFile(resolve(options.report), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.status}: ${report.blockers.length} blocker(s)\n`);
  process.exitCode = report.status === "passed" ? 0 : 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
