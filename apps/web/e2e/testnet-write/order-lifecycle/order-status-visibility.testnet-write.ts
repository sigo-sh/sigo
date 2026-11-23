import { type Page, type Route } from "@playwright/test";
import BigNumber from "bignumber.js";
import { privateKeyToAccount } from "viem/accounts";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../../fixtures/testnetWrite";
import {
  asRecord,
  cancelExactOrder,
  connectAndEnableTrading,
  exchangeAction,
  oidForCloid,
  orderCloids,
  readMarkPrice,
  restingOids,
  sizeForNotional,
} from "./testnetOrderHelpers";

const INFO_URL = "https://api.hyperliquid-testnet.xyz/info";
const SAMPLE_COUNT = 5;
const POLL_INTERVAL_MS = 250;
const SAMPLE_DEADLINE_MS = 10_000;

interface OrderStatusSample {
  readonly observedAtMs: number;
  readonly elapsedMs: number;
  readonly response: unknown;
}

interface VisibilitySample {
  readonly sentAt: string;
  readonly cloid: string;
  readonly firstQueryableAt?: string;
  readonly firstQueryableElapsedMs?: number;
  readonly finalStatus: string;
  readonly oid?: number;
  readonly cleanupOid?: number;
  readonly upstreamAckError?: string;
  readonly queries: ReadonlyArray<OrderStatusSample>;
  readonly exchangePlacementCount: number;
}

interface ActiveRoute {
  readonly cloid: string;
  readonly sentAtMs: number;
  readonly upstream: Promise<unknown>;
}

function requireActiveRoute(state: { readonly active?: ActiveRoute }): ActiveRoute {
  if (state.active === undefined) {
    throw new Error("ORDER_STATUS_VISIBILITY: 未捕获 order action");
  }
  return state.active;
}

function foundOrder(
  response: unknown,
): { readonly status: string; readonly oid: number } | undefined {
  const root = asRecord(response);
  if (root?.["status"] !== "order") return undefined;
  const orderEnvelope = asRecord(root["order"]);
  const order = asRecord(orderEnvelope?.["order"]);
  const status = orderEnvelope?.["status"];
  const oid = order?.["oid"];
  return typeof status === "string" && typeof oid === "number" ? { status, oid } : undefined;
}

async function pollOrderStatus(
  page: Page,
  user: `0x${string}`,
  cloid: string,
  sentAtMs: number,
): Promise<{
  readonly found?: { readonly status: string; readonly oid: number };
  readonly queries: ReadonlyArray<OrderStatusSample>;
}> {
  const queries: OrderStatusSample[] = [];
  while (Date.now() - sentAtMs <= SAMPLE_DEADLINE_MS) {
    const observedAtMs = Date.now();
    try {
      const response = await page.request.post(INFO_URL, {
        data: { type: "orderStatus", user, oid: cloid },
      });
      const payload: unknown = await response.json();
      queries.push({ observedAtMs, elapsedMs: observedAtMs - sentAtMs, response: payload });
      const found = foundOrder(payload);
      if (found) return { found, queries };
    } catch (error) {
      queries.push({
        observedAtMs,
        elapsedMs: observedAtMs - sentAtMs,
        response: {
          transportFailure: error instanceof Error ? error.message : "Unknown transport failure",
        },
      });
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  return { queries };
}

/**
 * 场景：在真 testnet 向上游发出 resting limit，但故意不把 `/exchange` ack 交给应用。
 * 前置：专用 testnet 钱包可交易；顺序执行五次远离盘口的 BTC GTC limit。
 * 动作：route.fetch 真正发送一次 placement；并行按原 cloid 轮询 orderStatus；上游 ack 到达后 abort 页面响应。
 * 断言：每个样本最终按 cloid 查到权威状态；每次用户确认只有一次 order action。
 * 安全/清理：每个样本 finally 只按自身 oid 精确撤单；不使用 Cancel All / Close All。
 */
test("testnet 实测：丢失 exchange ack 后原 cloid 的 orderStatus 可见延迟", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const privateKey = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"] as `0x${string}`;
  const user = privateKeyToAccount(privateKey).address;
  const samples: VisibilitySample[] = [];
  let placementCount = 0;
  const routeState: {
    active?: ActiveRoute;
    failure?: Error;
    release?: () => void;
  } = {};

  await page.route("https://api.hyperliquid-testnet.xyz/exchange", async (route: Route) => {
    const action = exchangeAction(route.request());
    if (action?.["type"] !== "order") {
      await route.continue();
      return;
    }
    const cloids = orderCloids(route.request());
    if (cloids.length !== 1) {
      routeState.failure = new Error(
        `TESTNET_WRITE_GUARD: order action 必须恰好携带一个 cloid，实际 ${cloids.length}`,
      );
      routeState.release?.();
      await route.abort("blockedbyclient");
      return;
    }
    const cloid = cloids[0]!;
    placementCount += 1;
    const sentAtMs = Date.now();
    const upstream = route.fetch().then((response) => response.json());
    routeState.active = { cloid, sentAtMs, upstream };
    routeState.release?.();
    await upstream;
    await route.abort("timedout");
  });

  await page.goto("/en-US/trade/BTC");
  await connectAndEnableTrading(page);
  const markPrice = await readMarkPrice(page);
  const limitPrice = markPrice
    .multipliedBy("0.5")
    .decimalPlaces(0, BigNumber.ROUND_FLOOR)
    .toFixed(0);
  const size = sizeForNotional(new BigNumber(limitPrice));
  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.limit).click();
  await page.getByTestId("price-input").fill(limitPrice);
  await page.getByTestId("size-input").fill(size);

  try {
    for (let index = 0; index < SAMPLE_COUNT; index += 1) {
      let oid: number | undefined;
      let cleanupAckPromise:
        | Promise<
            | { readonly status: "resting"; readonly oid: number }
            | { readonly status: "error"; readonly reason: string }
          >
        | undefined;
      let routedCloid: string | undefined;
      let sampleIndex: number | undefined;
      const sampleStartPlacementCount = placementCount;
      delete routeState.active;
      delete routeState.failure;
      try {
        await page.getByTestId("submit-order").click();
        await expect(page.getByTestId("confirm-submit")).toBeVisible();

        const routeStarted = new Promise<void>((resolve) => {
          routeState.release = resolve;
        });
        await page.getByTestId("confirm-submit").click();
        await routeStarted;
        delete routeState.release;
        if (routeState.failure) throw routeState.failure;
        const routed = requireActiveRoute(routeState);
        routedCloid = routed.cloid;

        cleanupAckPromise = routed.upstream
          .then((payload) => {
            const oids = restingOids(payload);
            if (oids.length !== 1) {
              return {
                status: "error" as const,
                reason: `upstream ack 未返回唯一 resting oid：${JSON.stringify(payload)}`,
              };
            }
            return { status: "resting" as const, oid: oids[0]! };
          })
          .catch((error: unknown) => ({
            status: "error" as const,
            reason: error instanceof Error ? error.message : "Unknown upstream ack failure",
          }));
        const { found, queries } = await pollOrderStatus(page, user, routed.cloid, routed.sentAtMs);
        oid = found?.oid;
        const firstQueryable = found ? queries.at(-1) : undefined;
        const exchangePlacementCount = placementCount - sampleStartPlacementCount;
        const sample: VisibilitySample = {
          sentAt: new Date(routed.sentAtMs).toISOString(),
          cloid: routed.cloid,
          ...(firstQueryable
            ? {
                firstQueryableAt: new Date(firstQueryable.observedAtMs).toISOString(),
                firstQueryableElapsedMs: firstQueryable.elapsedMs,
              }
            : {}),
          finalStatus: found?.status ?? "visibilityTimeout",
          ...(found ? { oid: found.oid } : {}),
          queries,
          exchangePlacementCount,
        };
        samples.push(sample);
        sampleIndex = samples.length - 1;
        expect(exchangePlacementCount, `cloid=${routed.cloid} 不得重复 placement`).toBe(1);

        if (cleanupAckPromise === undefined) {
          throw new Error("ORDER_STATUS_VISIBILITY: 未建立 upstream ack 清理句柄");
        }
        const cleanupAck = await cleanupAckPromise;
        if (cleanupAck.status === "resting") {
          oid ??= cleanupAck.oid;
          if (found) {
            expect(found.oid, `cloid=${routed.cloid} 查询 oid 应与 upstream ack 一致`).toBe(
              cleanupAck.oid,
            );
          }
          samples[sampleIndex] = { ...sample, cleanupOid: oid ?? cleanupAck.oid };
        } else {
          samples[sampleIndex] = {
            ...sample,
            ...(oid !== undefined ? { cleanupOid: oid } : {}),
            upstreamAckError: cleanupAck.reason,
          };
        }
      } finally {
        const cleanupAck = cleanupAckPromise === undefined ? undefined : await cleanupAckPromise;
        if (oid === undefined && cleanupAck?.status === "resting") oid = cleanupAck.oid;
        if (oid === undefined && routedCloid !== undefined) {
          oid = await oidForCloid(page, routedCloid);
        }
        if (sampleIndex !== undefined && oid !== undefined) {
          samples[sampleIndex] = { ...samples[sampleIndex]!, cleanupOid: oid };
        }
        if (oid !== undefined) await cancelExactOrder(page, oid);
      }
    }
  } finally {
    await testInfo.attach("order-status-visibility.json", {
      body: Buffer.from(
        JSON.stringify(
          {
            measuredAt: new Date().toISOString(),
            network: "Hyperliquid testnet",
            pollIntervalMs: POLL_INTERVAL_MS,
            deadlineMs: SAMPLE_DEADLINE_MS,
            samples,
          },
          null,
          2,
        ),
      ),
      contentType: "application/json",
    });
  }
  expect(samples).toHaveLength(SAMPLE_COUNT);
  expect(
    samples.filter((sample) => sample.finalStatus === "visibilityTimeout"),
    "所有样本都应在测量 deadline 内取得权威状态",
  ).toHaveLength(0);
});
