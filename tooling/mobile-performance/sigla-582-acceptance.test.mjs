import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { evaluateAcceptance } from "./sigla-582-acceptance.mjs";

const execFileAsync = promisify(execFile);
const SCRIPT_PATH = new URL("./sigla-582-acceptance.mjs", import.meta.url);
const BLOCKER_MANIFEST_PATH = new URL(
  "./evidence/SIGLA-582-blocker-manifest.json",
  import.meta.url,
);
const BLOCKER_REPORT_PATH = new URL("./evidence/SIGLA-582-blocker-report.json", import.meta.url);

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function descriptor(path, contents) {
  return { path, sha256: sha256(contents) };
}

function environment() {
  return {
    measurementMethod: "fixture-method-v1",
    osVersion: "26.0",
    brightnessPercent: 50,
    charging: false,
    lowPowerMode: false,
    ambientCelsius: 23,
    network: "fixture-wifi",
  };
}

function interactions() {
  const samples = [];
  for (const window of ["start", "steady", "minute30"]) {
    for (const action of [
      "priceInput",
      "sizeInput",
      "notionalInput",
      "slider",
      "bottomSheetFirstOpen",
      "bottomSheetReopen",
      "marketSwitch",
    ]) {
      for (const latencyMs of [18, 24, 31, 42, 53]) {
        samples.push({ window, action, latencyMs });
      }
    }
  }
  return samples;
}

function resourceSamples() {
  return [
    {
      elapsedSeconds: 0,
      cpuPercent: 20,
      memoryMb: 200,
      thermalState: "nominal",
      powerImpact: 1,
    },
    {
      elapsedSeconds: 900,
      cpuPercent: 21,
      memoryMb: 201,
      thermalState: "fair",
      powerImpact: 1.05,
    },
    {
      elapsedSeconds: 1800,
      cpuPercent: 22,
      memoryMb: 202,
      thermalState: "nominal",
      powerImpact: 1.1,
    },
  ];
}

function runEvidence(market, rawArtifacts, candidateArtifactSha256) {
  return {
    format: "sigla-582-run-v1",
    market,
    deviceIdentifier: "fixture-device",
    candidateArtifactSha256,
    startedAt: "2026-09-10T00:00:00.000Z",
    endedAt: "2026-09-10T00:30:00.000Z",
    environment: environment(),
    rawArtifacts,
  };
}

function completeFixture() {
  const sourceCommit = "0123456789abcdef0123456789abcdef01234567";
  const artifacts = {
    "candidate.ipa": "fixture signed package",
    "source.tgz": "fixture source archive",
    "pnpm-lock.yaml": "fixture lockfile",
    "compiler-coverage.json": "fixture compiler coverage",
    "install-output.json": `${JSON.stringify({ info: { outcome: "success" } })}\n`,
    "baseline-perps.atrc": "fixture perps baseline trace",
    "baseline-spot.atrc": "fixture spot baseline trace",
    "device-inventory.json": `${JSON.stringify({
      result: {
        devices: [
          {
            identifier: "fixture-device",
            hardwareProperties: { marketingName: "iPhone 17", reality: "physical" },
            deviceProperties: { ddiServicesAvailable: true, osVersionNumber: "26.0" },
            connectionProperties: { tunnelState: "connected" },
          },
        ],
      },
    })}\n`,
  };
  const candidateIdentity = {
    format: "sigla-582-candidate-v1",
    sourceCommit,
    configuration: "Release",
    platform: "iphoneos",
    signed: true,
    signatureKind: "Apple Distribution",
    teamIdentifier: "FIXTURETEAM",
    bundleIdentifier: "pro.sigla.mobile",
    version: "1.0.0 (1)",
    artifact: descriptor("candidate.ipa", artifacts["candidate.ipa"]),
    sourceArtifacts: {
      sourceArchive: descriptor("source.tgz", artifacts["source.tgz"]),
      lockfile: descriptor("pnpm-lock.yaml", artifacts["pnpm-lock.yaml"]),
      compilerCoverage: descriptor("compiler-coverage.json", artifacts["compiler-coverage.json"]),
    },
  };
  artifacts["candidate-identity.json"] = `${JSON.stringify(candidateIdentity)}\n`;
  artifacts["runtime-source.json"] = `${JSON.stringify({
    format: "sigla-581-runtime-source-v1",
    sourceCommit,
    displayWaitSamplesMs: [20, 40, 100],
    pendingQueuePeak: 2,
    pendingQueueLimit: 4,
    markets: Object.fromEntries(
      ["perps", "spot"].map((market) => [
        market,
        {
          eventsReceived: 1000,
          eventsProcessed: 1000,
          commandsExpected: 1000,
          commandsRead: 1000,
        },
      ]),
    ),
  })}\n`;
  artifacts["cost-source.json"] = `${JSON.stringify({
    format: "sigla-582-cost-source-v1",
    sourceCommit,
    samples: ["perps", "spot"].flatMap((market) =>
      ["domain", "notification", "reactRender", "nativeCommit"].map((category) => ({
        market,
        category,
        durationMs: 1,
      })),
    ),
  })}\n`;
  artifacts["install.json"] = `${JSON.stringify({
    format: "sigla-582-install-v1",
    recordedAt: "2026-09-09T23:50:00.000Z",
    deviceIdentifier: "fixture-device",
    bundleIdentifier: "pro.sigla.mobile",
    candidateArtifactSha256: candidateIdentity.artifact.sha256,
    installed: true,
    rawArtifact: descriptor("install-output.json", artifacts["install-output.json"]),
  })}\n`;
  artifacts["runtime.json"] = `${JSON.stringify({
    format: "sigla-582-runtime-v1",
    sourceCommit,
    sourceArtifact: descriptor("runtime-source.json", artifacts["runtime-source.json"]),
  })}\n`;
  artifacts["costs.json"] = `${JSON.stringify({
    format: "sigla-582-costs-v1",
    sourceCommit,
    remainingHotspots: ["fixture hotspot"],
    sourceArtifact: descriptor("cost-source.json", artifacts["cost-source.json"]),
  })}\n`;
  artifacts["baseline.json"] = `${JSON.stringify({
    format: "sigla-572-baseline-v1",
    issue: "SIGLA-572",
    sourceCommit,
    recordedAt: "2026-09-09T23:00:00.000Z",
    deviceIdentifier: "fixture-device",
    measurementMethod: "fixture-method-v1",
    environment: environment(),
    ambientToleranceCelsius: 1,
    powerImpactMaximum: 1.2,
    cpuSlopeMaximumPerMinute: 0.5,
    memorySlopeMaximumMbPerMinute: 0.5,
    sustainedSeriousThermalSecondsMaximum: 30,
    hitchCountMaximum: 0,
    minimumInteractionSamplesPerWindowAndAction: 5,
    resourceSampleIntervalMaximumSeconds: 900,
    rawArtifacts: [
      { market: "perps", ...descriptor("baseline-perps.atrc", artifacts["baseline-perps.atrc"]) },
      { market: "spot", ...descriptor("baseline-spot.atrc", artifacts["baseline-spot.atrc"]) },
    ],
  })}\n`;

  for (const market of ["perps", "spot"]) {
    const interactionsName = `${market}-interactions.json`;
    const hitchesName = `${market}-hitches.json`;
    const resourcesName = `${market}-resources.json`;
    const traceName = `${market}.atrc`;
    const binding = {
      market,
      deviceIdentifier: "fixture-device",
      candidateArtifactSha256: candidateIdentity.artifact.sha256,
      startedAt: "2026-09-10T00:00:00.000Z",
      endedAt: "2026-09-10T00:30:00.000Z",
      dataSource: "hyperliquid-live",
    };
    artifacts[interactionsName] = `${JSON.stringify({
      format: "sigla-582-native-interactions-v1",
      ...binding,
      timingMethod: "native-touch-to-first-visible-frame",
      samples: interactions(),
    })}\n`;
    artifacts[hitchesName] = `${JSON.stringify({
      format: "sigla-582-animation-hitches-v1",
      ...binding,
      method: "fixture-native",
      timingBasis: "system-refresh-rate",
      systemRefreshRateHz: 60,
      count: 0,
      affectedInteractions: ["slider", "bottomSheet"],
    })}\n`;
    artifacts[resourcesName] = `${JSON.stringify({
      format: "sigla-582-resource-series-v1",
      ...binding,
      samples: resourceSamples(),
    })}\n`;
    artifacts[traceName] = `${market} raw trace`;
    const evidence = runEvidence(
      market,
      {
        interactions: descriptor(interactionsName, artifacts[interactionsName]),
        hitches: descriptor(hitchesName, artifacts[hitchesName]),
        resources: descriptor(resourcesName, artifacts[resourcesName]),
        trace: descriptor(traceName, artifacts[traceName]),
      },
      candidateIdentity.artifact.sha256,
    );
    artifacts[`${market}-run.json`] = `${JSON.stringify(evidence)}\n`;
  }

  const manifest = {
    issue: "SIGLA-582",
    evidenceKind: "test-fixture",
    device: {
      marketingName: "iPhone 17",
      reality: "physical",
      state: "available",
      osVersion: "26.0",
      identifier: "fixture-device",
      inventoryArtifact: descriptor("device-inventory.json", artifacts["device-inventory.json"]),
    },
    environment: environment(),
    baseline: {
      issue: "SIGLA-572",
      state: "Done",
      evidenceArtifact: descriptor("baseline.json", artifacts["baseline.json"]),
    },
    candidate: {
      issue: "SIGLA-581",
      state: "Done",
      identityArtifact: descriptor("candidate-identity.json", artifacts["candidate-identity.json"]),
      installProofArtifact: descriptor("install.json", artifacts["install.json"]),
    },
    runtime: {
      proofArtifact: descriptor("runtime.json", artifacts["runtime.json"]),
      costBreakdownArtifact: descriptor("costs.json", artifacts["costs.json"]),
    },
    traceability: {
      userTestFlightBuild: "fixture-build",
      baselineRelationship: "same-source fixture baseline",
      candidateRelationship: "fixture candidate",
      symptomsNotReproduced: [],
      limitations: ["test-only fixture"],
    },
    runArtifacts: [
      descriptor("perps-run.json", artifacts["perps-run.json"]),
      descriptor("spot-run.json", artifacts["spot-run.json"]),
    ],
  };
  return { artifacts, manifest };
}

async function prepareFixture(manifest, artifacts) {
  const directory = await mkdtemp(join(tmpdir(), "sigla-582-"));
  const manifestPath = join(directory, "manifest.json");
  for (const [name, contents] of Object.entries(artifacts)) {
    await writeFile(join(directory, name), contents);
  }
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { directory, manifestPath };
}

async function runAcceptance(manifest, artifacts) {
  const { directory } = await prepareFixture(manifest, artifacts);
  const report = await evaluateAcceptance(manifest, directory, {
    allowTestFixture: true,
    inspectIpa: async () => ({
      supportedPlatform: "iPhoneOS",
      platformName: "iphoneos",
      signed: true,
      teamIdentifier: "FIXTURETEAM",
      bundleIdentifier: "pro.sigla.mobile",
      version: "1.0.0 (1)",
      authorities: ["Apple Distribution"],
    }),
  });
  return { exitCode: report.status === "blocked" ? 2 : 0, report };
}

async function runAcceptanceCli(manifest, artifacts) {
  const { directory, manifestPath } = await prepareFixture(manifest, artifacts);
  const reportPath = join(directory, "report.json");

  try {
    await execFileAsync(
      process.execPath,
      [SCRIPT_PATH.pathname, "check", "--manifest", manifestPath, "--report", reportPath],
      { cwd: directory },
    );
    return { exitCode: 0, report: JSON.parse(await readFile(reportPath, "utf8")) };
  } catch (error) {
    return { exitCode: error.code, report: JSON.parse(await readFile(reportPath, "utf8")) };
  }
}

function updateRunRawArtifact(fixture, market, kind, update) {
  const rawName = `${market}-${kind}.json`;
  const raw = JSON.parse(fixture.artifacts[rawName]);
  update(raw);
  fixture.artifacts[rawName] = `${JSON.stringify(raw)}\n`;

  const runName = `${market}-run.json`;
  const run = JSON.parse(fixture.artifacts[runName]);
  run.rawArtifacts[kind] = descriptor(rawName, fixture.artifacts[rawName]);
  fixture.artifacts[runName] = `${JSON.stringify(run)}\n`;
  const runIndex = market === "perps" ? 0 : 1;
  fixture.manifest.runArtifacts[runIndex] = descriptor(runName, fixture.artifacts[runName]);
}

function updateBaseline(fixture, update) {
  const baseline = JSON.parse(fixture.artifacts["baseline.json"]);
  update(baseline);
  fixture.artifacts["baseline.json"] = `${JSON.stringify(baseline)}\n`;
  fixture.manifest.baseline.evidenceArtifact = descriptor(
    "baseline.json",
    fixture.artifacts["baseline.json"],
  );
}

function updateRuntimeSource(fixture, update) {
  const source = JSON.parse(fixture.artifacts["runtime-source.json"]);
  update(source);
  fixture.artifacts["runtime-source.json"] = `${JSON.stringify(source)}\n`;

  const proof = JSON.parse(fixture.artifacts["runtime.json"]);
  proof.sourceArtifact = descriptor(
    "runtime-source.json",
    fixture.artifacts["runtime-source.json"],
  );
  fixture.artifacts["runtime.json"] = `${JSON.stringify(proof)}\n`;
  fixture.manifest.runtime.proofArtifact = descriptor(
    "runtime.json",
    fixture.artifacts["runtime.json"],
  );
}

test("生产入口默认拒绝测试夹具", async () => {
  const fixture = completeFixture();
  const result = await runAcceptanceCli(fixture.manifest, fixture.artifacts);

  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "evidence.kind"));
  assert.ok(result.report.blockers.some(({ code }) => code === "candidate.package-inspection"));
});

test("完整的结构化两市场证据生成逐窗口与交互类型报告", async () => {
  const fixture = completeFixture();
  const result = await runAcceptance(fixture.manifest, fixture.artifacts);

  assert.equal(result.exitCode, 0);
  assert.equal(result.report.status, "fixture-passed");
  const actionP95 = {
    priceInput: 53,
    sizeInput: 53,
    notionalInput: 53,
    slider: 53,
    bottomSheetFirstOpen: 53,
    bottomSheetReopen: 53,
    marketSwitch: 53,
  };
  assert.deepEqual(result.report.runs[0].responseP95Ms, {
    start: actionP95,
    steady: actionP95,
    minute30: actionP95,
  });
});

test("单个慢 bottom sheet 不会被大量快速输入样本掩盖", async () => {
  const fixture = completeFixture();
  updateRunRawArtifact(fixture, "perps", "interactions", (evidence) => {
    evidence.samples.find(({ action }) => action === "bottomSheetFirstOpen").latencyMs = 200;
  });

  const result = await runAcceptance(fixture.manifest, fixture.artifacts);
  assert.equal(result.exitCode, 2);
  assert.ok(
    result.report.blockers.some(({ code }) => code === "run.perps.start.bottomSheetFirstOpen.p95"),
  );
});

test("环境与基线不一致时拒绝同机对照", async () => {
  const fixture = completeFixture();
  fixture.manifest.environment.charging = true;
  const result = await runAcceptance(fixture.manifest, fixture.artifacts);

  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "environment.complete"));
  assert.ok(result.report.blockers.some(({ code }) => code === "baseline.environment"));
});

test("原始交互证据不能跨市场或候选复用", async () => {
  const fixture = completeFixture();
  updateRunRawArtifact(fixture, "spot", "interactions", (evidence) => {
    evidence.market = "perps";
  });

  const result = await runAcceptance(fixture.manifest, fixture.artifacts);
  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "run.spot.interaction-method"));
});

test("零事件与零命令不能冒充完整处理和不降频", async () => {
  const fixture = completeFixture();
  updateRuntimeSource(fixture, (source) => {
    source.markets.spot = {
      eventsReceived: 0,
      eventsProcessed: 0,
      commandsExpected: 0,
      commandsRead: 0,
    };
  });

  const result = await runAcceptance(fixture.manifest, fixture.artifacts);
  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "runtime.proof"));
});

test("负数资源值与零样本策略不能通过", async () => {
  const fixture = completeFixture();
  updateBaseline(fixture, (baseline) => {
    baseline.minimumInteractionSamplesPerWindowAndAction = 0;
  });
  updateRunRawArtifact(fixture, "spot", "resources", (evidence) => {
    evidence.samples[0].powerImpact = -1;
  });

  const result = await runAcceptance(fixture.manifest, fixture.artifacts);
  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "baseline.policy"));
  assert.ok(result.report.blockers.some(({ code }) => code === "run.spot.resources"));
});

test("只在第 30 分钟末尾放三个资源点不能冒充完整时间序列", async () => {
  const fixture = completeFixture();
  updateRunRawArtifact(fixture, "perps", "resources", (evidence) => {
    evidence.samples.forEach((sample, index) => {
      sample.elapsedSeconds = 1798 + index;
    });
  });

  const result = await runAcceptance(fixture.manifest, fixture.artifacts);
  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "run.perps.resources"));
});

test("证据路径不能越过 manifest 目录", async () => {
  const fixture = completeFixture();
  fixture.manifest.runtime.costBreakdownArtifact = {
    path: "../outside.json",
    sha256: "0".repeat(64),
  };
  const result = await runAcceptance(fixture.manifest, fixture.artifacts);

  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "artifact.path"));
});

test("原始产物被替换后拒绝验收", async () => {
  const fixture = completeFixture();
  fixture.artifacts["perps.atrc"] = "tampered";
  const result = await runAcceptance(fixture.manifest, fixture.artifacts);

  assert.equal(result.exitCode, 2);
  assert.ok(result.report.blockers.some(({ code }) => code === "artifact.sha256"));
});

test("提交的现场报告与 fail-closed 入口一致", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sigla-582-live-"));
  const reportPath = join(directory, "report.json");
  await assert.rejects(
    execFileAsync(process.execPath, [
      SCRIPT_PATH.pathname,
      "check",
      "--manifest",
      BLOCKER_MANIFEST_PATH.pathname,
      "--report",
      reportPath,
    ]),
    ({ code }) => code === 2,
  );

  const actual = JSON.parse(await readFile(reportPath, "utf8"));
  const committed = JSON.parse(await readFile(BLOCKER_REPORT_PATH, "utf8"));
  assert.deepEqual(actual, committed);
  assert.equal(actual.status, "blocked");
});
