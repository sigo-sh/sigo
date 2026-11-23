import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import BigNumber from "bignumber.js";

import {
  buildExpectedSnapshot,
  canonicalMarketSnapshotFromFrame,
  extractHyperliquidSnapshot,
  extractSiglaSnapshot,
  PARITY_FIELDS,
  type CanonicalMarketSnapshot,
  type ParityField,
  type ParitySnapshot,
} from "../differential/paritySnapshot";
import {
  exchangeRequestIn,
  hasExpectedNetworkHost,
  hostnamesOf,
  missingNetworkMessage,
  readOnlyViolationMessage,
  wrongNetworkHost,
  wrongNetworkMessage,
  type ReadNetwork,
} from "./networkAudit";
import { displayedSnapshotMismatches } from "./parityComparison";
import { selectRawSnapshotWindow, type TimedSnapshot } from "./rawSnapshotWindow";

const configuredNetwork = process.env["E2E_READ_NETWORK"] ?? "testnet";
if (configuredNetwork !== "testnet" && configuredNetwork !== "mainnet") {
  throw new Error(`E2E_READ_NETWORK 只允许 testnet/mainnet，收到 ${configuredNetwork}`);
}
const READ_NETWORK: ReadNetwork = configuredNetwork;

const READ_TARGETS =
  READ_NETWORK === "mainnet"
    ? {
        siglaUrl: process.env["SIGLA_MAINNET_URL"] ?? "https://sigla.pro/en-US/trade/BTC",
        officialUrl:
          process.env["HL_OFFICIAL_MAINNET_URL"] ?? "https://app.hyperliquid.xyz/trade/BTC",
        infoUrls: {
          sigla: "https://api.hyperliquid.xyz/info",
          hyperliquid: "https://api-ui.hyperliquid.xyz/info",
        },
      }
    : {
        siglaUrl: process.env["SIGLA_STAGING_URL"] ?? "https://testnet.sigla.pro/en-US/trade/BTC",
        officialUrl:
          process.env["HL_OFFICIAL_TESTNET_URL"] ?? "https://app.hyperliquid-testnet.xyz/trade/BTC",
        infoUrls: {
          sigla: "https://api.hyperliquid-testnet.xyz/info",
          hyperliquid: "https://api-ui.hyperliquid-testnet.xyz/info",
        },
      };
const PAGE_PROPAGATION_GRACE_MS = 1_000;
const SAMPLE_ROUNDS = 3;
const REQUIRED_MATCHING_ROUNDS = 2;

const DISPLAY_TOLERANCE: Readonly<Record<ParityField, string>> = {
  mark: "0.5",
  oracle: "0.5",
  changeAbsolute: "0.5",
  changePercent: "0.005",
  volume: "0.005",
  openInterestUsd: "0.005",
  fundingPercent: "0.00005",
};

interface NetworkAudit {
  readonly requests: ReadonlyArray<{
    readonly method: string;
    readonly url: string;
  }>;
  readonly websocketUrls: readonly string[];
  rawSnapshotsForUiWindow(startedAt: number, endedAt: number): readonly LiveRawSnapshot[];
}

interface MetaAndAssetCtxsPayload {
  readonly universe: ReadonlyArray<{ readonly name?: unknown }>;
  readonly contexts: ReadonlyArray<unknown>;
}

interface LiveRawSnapshot {
  readonly market: CanonicalMarketSnapshot;
}

interface LiveRound {
  readonly observed: ParitySnapshot;
  readonly rawWindow: readonly LiveRawSnapshot[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function parseMetaAndAssetCtxs(payload: unknown): MetaAndAssetCtxsPayload {
  if (!Array.isArray(payload) || payload.length !== 2) {
    throw new Error("UPSTREAM_FAILURE: metaAndAssetCtxs 返回结构不是二元数组");
  }
  const meta = asRecord(payload[0]);
  const universe = meta?.["universe"];
  const contexts = payload[1];
  if (!Array.isArray(universe) || !Array.isArray(contexts)) {
    throw new Error("UPSTREAM_FAILURE: metaAndAssetCtxs 缺少 universe 或 assetCtxs");
  }
  return { universe, contexts };
}

function requiredDecimal(
  record: Readonly<Record<string, unknown>>,
  field: keyof Omit<CanonicalMarketSnapshot, "coin" | "midPx">,
): string {
  const value = record[field];
  if (typeof value !== "string" || !new BigNumber(value).isFinite()) {
    throw new Error(`UPSTREAM_FAILURE: BTC assetCtx.${field} 不是有效十进制字符串`);
  }
  return value;
}

async function postInfo(
  request: APIRequestContext,
  infoUrl: string,
  data: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  let response;
  try {
    response = await request.post(infoUrl, {
      data,
      timeout: 20_000,
    });
  } catch (error) {
    throw new Error(`UPSTREAM_FAILURE: ${infoUrl} 请求失败：${errorMessage(error)}`);
  }
  if (!response.ok()) {
    throw new Error(`UPSTREAM_FAILURE: ${infoUrl} 返回 HTTP ${response.status()}`);
  }
  return response.json();
}

async function fetchBtcSnapshot(
  request: APIRequestContext,
  infoUrl: string,
): Promise<LiveRawSnapshot> {
  const metaAndAssetCtxs = await postInfo(request, infoUrl, {
    type: "metaAndAssetCtxs",
    dex: "",
  });
  const { universe, contexts } = parseMetaAndAssetCtxs(metaAndAssetCtxs);
  const btcIndex = universe.findIndex((asset) => asset.name === "BTC");
  const context = asRecord(contexts[btcIndex]);
  if (btcIndex < 0 || !context) {
    throw new Error("UPSTREAM_FAILURE: metaAndAssetCtxs 未找到 BTC assetCtx");
  }

  const midPx = context["midPx"];
  if (midPx !== null && typeof midPx !== "string" && midPx !== undefined) {
    throw new Error("UPSTREAM_FAILURE: BTC assetCtx.midPx 类型异常");
  }
  return {
    market: {
      coin: "BTC",
      funding: requiredDecimal(context, "funding"),
      openInterest: requiredDecimal(context, "openInterest"),
      prevDayPx: requiredDecimal(context, "prevDayPx"),
      dayNtlVlm: requiredDecimal(context, "dayNtlVlm"),
      oraclePx: requiredDecimal(context, "oraclePx"),
      markPx: requiredDecimal(context, "markPx"),
      midPx: midPx ?? null,
    },
  };
}

function monitorNetwork(page: Page): NetworkAudit {
  const requests: Array<{ readonly method: string; readonly url: string }> = [];
  const websocketUrls: string[] = [];
  const rawSnapshots: Array<TimedSnapshot<LiveRawSnapshot>> = [];

  page.on("request", (request) => {
    requests.push({ method: request.method(), url: request.url() });
  });
  page.on("websocket", (socket) => {
    websocketUrls.push(socket.url());
    socket.on("framereceived", ({ payload }) => {
      let frame: unknown;
      try {
        frame = JSON.parse(String(payload));
      } catch {
        return;
      }
      const market = canonicalMarketSnapshotFromFrame(frame);
      if (!market) return;
      rawSnapshots.push({ snapshot: { market }, receivedAt: Date.now() });
      if (rawSnapshots.length > 500) rawSnapshots.shift();
    });
  });
  return {
    requests,
    websocketUrls,
    rawSnapshotsForUiWindow(startedAt, endedAt) {
      return selectRawSnapshotWindow(rawSnapshots, startedAt, endedAt, PAGE_PROPAGATION_GRACE_MS);
    },
  };
}

function assertExpectedNetwork(audit: NetworkAudit, target: "Sigla" | "Hyperliquid"): void {
  const hostnames = hostnamesOf(audit.requests, audit.websocketUrls);
  const wrongHost = wrongNetworkHost(hostnames, READ_NETWORK);

  expect(wrongHost, wrongNetworkMessage(target, READ_NETWORK, wrongHost)).toBeUndefined();
  expect(
    hasExpectedNetworkHost(hostnames, READ_NETWORK),
    missingNetworkMessage(target, READ_NETWORK),
  ).toBe(true);
}

function assertReadOnlyNetwork(audit: NetworkAudit, target: "Sigla" | "Hyperliquid"): void {
  const exchangeRequest = exchangeRequestIn(audit.requests);
  expect(exchangeRequest, readOnlyViolationMessage(target, exchangeRequest)).toBeUndefined();
}

async function gotoOrClassify(
  page: Page,
  url: string,
  failureClass: "SIGLA_ENV_FAILURE" | "REFERENCE_ENV_FAILURE",
): Promise<void> {
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 });
    if (response && !response.ok()) {
      throw new Error(`HTTP ${response.status()}`);
    }
  } catch (error) {
    throw new Error(`${failureClass}: ${url} 无法加载：${errorMessage(error)}`);
  }
}

async function waitForPageReady(
  page: Page,
  testId: string,
  failureClass: "SIGLA_ENV_FAILURE" | "REFERENCE_ENV_FAILURE",
): Promise<void> {
  try {
    await page.getByTestId(testId).waitFor({ state: "visible", timeout: 60_000 });
  } catch (error) {
    throw new Error(`${failureClass}: ${testId} 未在 60 秒内就绪：${errorMessage(error)}`);
  }
}

async function extractOrClassify(
  page: Page,
  extractor: (target: Page) => Promise<ParitySnapshot>,
  failureClass: "PRODUCT_MISMATCH" | "REFERENCE_DRIFT",
): Promise<ParitySnapshot> {
  try {
    return await extractor(page);
  } catch (error) {
    throw new Error(`${failureClass}: ${errorMessage(error)}`);
  }
}

function rawWindowMismatches(
  observed: ParitySnapshot,
  rawWindow: readonly ParitySnapshot[],
): string[] {
  const mismatches: string[] = [];
  for (const field of PARITY_FIELDS) {
    const expectedValues = rawWindow.map((snapshot) => new BigNumber(snapshot[field]));
    const tolerance = new BigNumber(DISPLAY_TOLERANCE[field]);
    const lowerBound = BigNumber.minimum(...expectedValues).minus(tolerance);
    const upperBound = BigNumber.maximum(...expectedValues).plus(tolerance);
    const actual = new BigNumber(observed[field]);

    if (actual.isLessThan(lowerBound) || actual.isGreaterThan(upperBound)) {
      mismatches.push(
        `${field}=${observed[field]} 不在 [${lowerBound.toFixed()}, ${upperBound.toFixed()}]`,
      );
    }
  }
  return mismatches;
}

function rawMismatchSummary(round: LiveRound): string {
  const mismatches = rawWindowMismatches(
    round.observed,
    round.rawWindow.map(({ market }) => buildExpectedSnapshot(market)),
  );
  return mismatches.length === 0 ? "matched" : mismatches.join("; ");
}

function assertRoundsMatchOfficial(
  siglaRounds: readonly LiveRound[],
  referenceRounds: readonly LiveRound[],
): void {
  if (siglaRounds.length !== referenceRounds.length) {
    throw new Error(
      `TEST_HARNESS_FAILURE: Sigla/Hyperliquid 采样轮数不同：${siglaRounds.length}/${referenceRounds.length}`,
    );
  }
  const mismatches = siglaRounds.map((siglaRound, index) => {
    const referenceRound = referenceRounds[index];
    if (!referenceRound) {
      throw new Error(`TEST_HARNESS_FAILURE: Hyperliquid 缺少第 ${index + 1} 轮采样`);
    }
    return {
      displayed: displayedSnapshotMismatches(siglaRound.observed, referenceRound.observed),
      siglaRaw: rawMismatchSummary(siglaRound),
      referenceRaw: rawMismatchSummary(referenceRound),
    };
  });
  const matchingRounds = mismatches.filter(({ displayed }) => displayed.length === 0).length;
  const detail = mismatches
    .map(
      ({ displayed, siglaRaw, referenceRaw }, index) =>
        `round ${index + 1}: ${
          displayed.length === 0 ? "matched" : displayed.join("; ")
        } | raw diagnostic: Sigla=${siglaRaw}; Hyperliquid=${referenceRaw}`,
    )
    .join("\n");

  expect(
    matchingRounds,
    `PRODUCT_MISMATCH: Sigla 仅 ${matchingRounds}/${siglaRounds.length} 轮与 Hyperliquid ${READ_NETWORK} 官方展示一致\n${detail}`,
  ).toBeGreaterThanOrEqual(REQUIRED_MATCHING_ROUNDS);
}

test(`@live-parity BTC 行情与 Hyperliquid ${READ_NETWORK} 同源窗口一致`, async ({
  browser,
  request,
}, testInfo) => {
  const [siglaContext, referenceContext] = await Promise.all([
    browser.newContext({ locale: "en-US", viewport: { width: 1440, height: 900 } }),
    browser.newContext({ locale: "en-US", viewport: { width: 1440, height: 900 } }),
  ]);
  const siglaPage = await siglaContext.newPage();
  const referencePage = await referenceContext.newPage();
  const siglaNetwork = monitorNetwork(siglaPage);
  const referenceNetwork = monitorNetwork(referencePage);

  try {
    await gotoOrClassify(siglaPage, READ_TARGETS.siglaUrl, "SIGLA_ENV_FAILURE");
    await waitForPageReady(siglaPage, "market-header", "SIGLA_ENV_FAILURE");
    await gotoOrClassify(referencePage, READ_TARGETS.officialUrl, "REFERENCE_ENV_FAILURE");
    await waitForPageReady(referencePage, "info-bar-grid", "REFERENCE_ENV_FAILURE");

    const siglaRounds: LiveRound[] = [];
    const referenceRounds: LiveRound[] = [];

    for (let sampleIndex = 0; sampleIndex < SAMPLE_ROUNDS; sampleIndex += 1) {
      const startedAt = Date.now();
      const [siglaApiBefore, referenceApiBefore] = await Promise.all([
        fetchBtcSnapshot(request, READ_TARGETS.infoUrls.sigla),
        fetchBtcSnapshot(request, READ_TARGETS.infoUrls.hyperliquid),
      ]);
      const [sigla, hyperliquid] = await Promise.all([
        extractOrClassify(siglaPage, extractSiglaSnapshot, "PRODUCT_MISMATCH"),
        extractOrClassify(referencePage, extractHyperliquidSnapshot, "REFERENCE_DRIFT"),
      ]);
      const [siglaApiAfter, referenceApiAfter] = await Promise.all([
        fetchBtcSnapshot(request, READ_TARGETS.infoUrls.sigla),
        fetchBtcSnapshot(request, READ_TARGETS.infoUrls.hyperliquid),
      ]);
      const endedAt = Date.now();
      const siglaWsWindow = siglaNetwork.rawSnapshotsForUiWindow(startedAt, endedAt);
      const referenceWsWindow = referenceNetwork.rawSnapshotsForUiWindow(startedAt, endedAt);
      siglaRounds.push({
        observed: sigla,
        rawWindow: siglaWsWindow.length > 0 ? siglaWsWindow : [siglaApiBefore, siglaApiAfter],
      });
      referenceRounds.push({
        observed: hyperliquid,
        rawWindow:
          referenceWsWindow.length > 0
            ? referenceWsWindow
            : [referenceApiBefore, referenceApiAfter],
      });
      if (sampleIndex < SAMPLE_ROUNDS - 1) await siglaPage.waitForTimeout(1_000);
    }

    assertReadOnlyNetwork(siglaNetwork, "Sigla");
    assertReadOnlyNetwork(referenceNetwork, "Hyperliquid");
    assertExpectedNetwork(siglaNetwork, "Sigla");
    assertExpectedNetwork(referenceNetwork, "Hyperliquid");
    assertRoundsMatchOfficial(siglaRounds, referenceRounds);

    await testInfo.attach("live-parity.json", {
      body: JSON.stringify(
        {
          urls: {
            network: READ_NETWORK,
            sigla: READ_TARGETS.siglaUrl,
            hyperliquid: READ_TARGETS.officialUrl,
            info: READ_TARGETS.infoUrls,
          },
          siglaRounds,
          referenceRounds,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
  } finally {
    await Promise.all([siglaContext.close(), referenceContext.close()]);
  }
});
