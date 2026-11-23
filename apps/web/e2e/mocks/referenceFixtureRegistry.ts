import type { Page } from "@playwright/test";

import {
  buildActiveAssetCtxFrame,
  buildTradesFrame,
  type CanonicalMarketSnapshot,
} from "../differential/paritySnapshot";
import { candleSnapshot, load, type WsFrame } from "./recordings";
import { createWsFixtureBus } from "./wsFixtureBus";

interface ReferenceInfoRequest {
  readonly type?: string;
  readonly req?: {
    readonly coin?: string;
    readonly interval?: string;
    readonly startTime?: number;
    readonly endTime?: number;
  };
}

const EMPTY_INFO_TYPES = new Set([
  "allBorrowLendReserveStates",
  "extraAgents",
  "outcomeTemplates",
  "perpConciseAnnotations",
  "subAccounts2",
  "userFillsByTime",
]);

const ACK_ONLY_WS_TYPES = new Set([
  "activeAssetData",
  "candle",
  "fastAssetCtxs",
  "outcomeMetaUpdates",
  "pac",
  "sac",
  "webData3",
]);

const USER_FEES = {
  dailyUserVlm: [],
  // 与 testnet 实测 `userFees.feeSchedule` 同构（2026-10-12，SIGLA-1158 spike）：6 档 vip + 3 档 mm + 7 档 staking。
  feeSchedule: {
    cross: "0.00045",
    add: "0.00015",
    spotCross: "0.0007",
    spotAdd: "0.0004",
    tiers: {
      vip: [
        {
          ntlCutoff: "5000000.0",
          cross: "0.0004",
          add: "0.00012",
          spotCross: "0.0006",
          spotAdd: "0.0003",
        },
        {
          ntlCutoff: "25000000.0",
          cross: "0.00035",
          add: "0.00008",
          spotCross: "0.0005",
          spotAdd: "0.0002",
        },
        {
          ntlCutoff: "100000000.0",
          cross: "0.0003",
          add: "0.00004",
          spotCross: "0.0004",
          spotAdd: "0.0001",
        },
        {
          ntlCutoff: "500000000.0",
          cross: "0.00028",
          add: "0.0",
          spotCross: "0.00035",
          spotAdd: "0.0",
        },
        {
          ntlCutoff: "2000000000.0",
          cross: "0.00026",
          add: "0.0",
          spotCross: "0.0003",
          spotAdd: "0.0",
        },
        {
          ntlCutoff: "7000000000.0",
          cross: "0.00024",
          add: "0.0",
          spotCross: "0.00025",
          spotAdd: "0.0",
        },
      ],
      mm: [
        { makerFractionCutoff: "0.005", add: "-0.00001" },
        { makerFractionCutoff: "0.015", add: "-0.00002" },
        { makerFractionCutoff: "0.03", add: "-0.00003" },
      ],
    },
    referralDiscount: "0.04",
    stakingDiscountTiers: [
      { bpsOfMaxSupply: "0.0", discount: "0.0" },
      { bpsOfMaxSupply: "0.0001", discount: "0.05" },
      { bpsOfMaxSupply: "0.001", discount: "0.1" },
      { bpsOfMaxSupply: "0.01", discount: "0.15" },
      { bpsOfMaxSupply: "0.1", discount: "0.2" },
      { bpsOfMaxSupply: "1.0", discount: "0.3" },
      { bpsOfMaxSupply: "5.0", discount: "0.4" },
    ],
  },
  userCrossRate: "0.00045",
  userAddRate: "0.00015",
  userSpotCrossRate: "0.0007",
  userSpotAddRate: "0.0004",
  activeReferralDiscount: "0.0",
  trial: null,
  feeTrialEscrow: "0.0",
  nextTrialAvailableTimestamp: null,
  stakingLink: null,
  activeStakingDiscount: { bpsOfMaxSupply: "0.0", discount: "0.0" },
} as const;

function loadMeta(): unknown {
  const response = load<unknown[]>("info-metaAndAssetCtxs.json");
  const meta = response?.[0];
  if (!meta) throw new Error("FIXTURE_GAP: info-metaAndAssetCtxs.json 缺少 meta");
  return meta;
}

function loadSpotMeta(): unknown {
  const response = load<unknown[]>("info-spotMetaAndAssetCtxs.json");
  const meta = response?.[0];
  if (!meta) throw new Error("FIXTURE_GAP: info-spotMetaAndAssetCtxs.json 缺少 spot meta");
  return meta;
}

function resolveInfo(body: ReferenceInfoRequest, violations: Set<string>): unknown {
  const type = body.type ?? "";
  if (EMPTY_INFO_TYPES.has(type)) return [];

  switch (type) {
    case "legalCheck":
      return { acceptedTerms: false, userAllowed: true, restrictions: "o" };
    case "borrowLendUserState":
      return { tokenToState: [], health: "healthy", healthFactor: null };
    case "spotMeta":
      return loadSpotMeta();
    case "outcomeMeta":
      return load("info-outcomeMeta.json") ?? { outcomes: [], questions: [] };
    case "allPerpMetas":
      return [loadMeta()];
    case "userFees":
      return USER_FEES;
    case "perpDexs":
      return [null];
    case "candleSnapshot":
      return candleSnapshot(body.req ?? {});
    default:
      violations.add(`/info type=${type || "<empty>"}`);
      return {};
  }
}

function buildL2Frame(): WsFrame | null {
  const frame = load<WsFrame>("ws-l2Book-BTC.json");
  if (!frame) return null;
  const book = frame.data as Readonly<Record<string, unknown>>;
  return {
    channel: "l2",
    data: { s: { ...book, time: Date.now() } },
  };
}

function resolveWs(type: string, snapshot: CanonicalMarketSnapshot): WsFrame | null {
  switch (type) {
    case "activeAssetCtx":
      return buildActiveAssetCtxFrame(snapshot);
    case "l2":
      return buildL2Frame();
    case "trades":
      // 与 Sigla adapter 共用差分探针：Last Trade ≠ Mark。
      return buildTradesFrame(snapshot, snapshot.midPx ?? snapshot.markPx);
    default:
      return null;
  }
}

export interface ReferenceFixtureHandle {
  readonly violations: readonly string[];
  /** 向已经订阅指定 channel 的官方页面连接推送一帧。 */
  emitWs(type: string, frame: WsFrame): void;
  /** 当前指定 channel 的订阅数；用例据此避免在订阅建立前丢首帧。 */
  wsSubscriberCount(type: string): number;
  assertNoMissing(): void;
}

export async function installReferenceFixture(
  page: Page,
  snapshot: CanonicalMarketSnapshot,
): Promise<ReferenceFixtureHandle> {
  const violations = new Set<string>();
  const wsFixtureBus = createWsFixtureBus();

  await page.route(/hyperliquid-testnet\.xyz\/info$/, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as ReferenceInfoRequest;
    await route.fulfill({ json: resolveInfo(body, violations) as object });
  });

  await page.routeWebSocket(/hyperliquid-testnet\.xyz\/ws$/, (socket) => {
    socket.onMessage((message) => {
      let request: {
        readonly method?: string;
        readonly subscription?: { readonly type?: string };
      };
      try {
        request = JSON.parse(String(message)) as typeof request;
      } catch {
        return;
      }
      if (request.method !== "subscribe" && request.method !== "unsubscribe") return;

      const type = request.subscription?.type ?? "";
      socket.send(
        JSON.stringify({
          channel: "subscriptionResponse",
          data: {
            method: request.method,
            subscription:
              type === "l2" ? { ...request.subscription, s: null, m: null } : request.subscription,
          },
        }),
      );
      if (request.method === "unsubscribe") {
        wsFixtureBus.unsubscribe(socket, type);
        return;
      }

      wsFixtureBus.subscribe(socket, type);
      const frame = resolveWs(type, snapshot);
      if (frame) {
        socket.send(JSON.stringify(frame));
      } else if (!ACK_ONLY_WS_TYPES.has(type)) {
        violations.add(`WS type=${type || "<empty>"}`);
      }
    });
  });

  return {
    get violations() {
      return [...violations];
    },
    emitWs(type, frame) {
      wsFixtureBus.emit(type, frame);
    },
    wsSubscriberCount(type) {
      return wsFixtureBus.subscriberCount(type);
    },
    assertNoMissing() {
      if (violations.size === 0) return;
      throw new Error(
        `FIXTURE_GAP: 官方页面触及 ${violations.size} 个未登记的 reference 请求：\n` +
          [...violations].map((violation) => `  · ${violation}`).join("\n"),
      );
    },
  };
}
