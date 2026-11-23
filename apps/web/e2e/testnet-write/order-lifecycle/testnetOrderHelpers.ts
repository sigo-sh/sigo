import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { formatPrice } from "@nktkas/hyperliquid/utils";
import { type Page, type Request, type Response } from "@playwright/test";
import BigNumber from "bignumber.js";
import { privateKeyToAccount } from "viem/accounts";

import { expect, test } from "../../fixtures/testnetWrite";

const INFO_URL = "https://api.hyperliquid-testnet.xyz/info";
const STATUS_POLL_MS = 250;
const STATUS_DEADLINE_MS = 10_000;

export const ORDER_NOTIONAL_USD = process.env["E2E_TESTNET_ORDER_NOTIONAL_USD"] ?? "12";

export interface SubmissionAttempt {
  placementSent: boolean;
  cloids: string[];
  oids: number[];
  twapIds: number[];
  baselineOids: number[];
  baselineTwapIds: number[];
  payload?: unknown;
}

export function submissionAttempt(): SubmissionAttempt {
  return {
    placementSent: false,
    cloids: [],
    oids: [],
    twapIds: [],
    baselineOids: [],
    baselineTwapIds: [],
  };
}

function appendUnique<T>(target: T[], values: ReadonlyArray<T>): void {
  for (const value of values) {
    if (!target.includes(value)) target.push(value);
  }
}

export function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

export function exchangeAction(
  requestOrResponse: Request | Response,
): Readonly<Record<string, unknown>> | undefined {
  if (!new URL(requestOrResponse.url()).pathname.endsWith("/exchange")) return undefined;
  const request = "request" in requestOrResponse ? requestOrResponse.request() : requestOrResponse;
  return asRecord(request.postDataJSON())?.["action"] as
    Readonly<Record<string, unknown>> | undefined;
}

export function isExchangeAction(response: Response, type: string): boolean {
  return exchangeAction(response)?.["type"] === type;
}

export function isExactCancelResponse(response: Response, oid: number): boolean {
  const action = exchangeAction(response);
  if (action?.["type"] !== "cancel" || !Array.isArray(action["cancels"])) return false;
  return action["cancels"].some((value) => asRecord(value)?.["o"] === oid);
}

function statuses(payload: unknown): ReadonlyArray<unknown> {
  const response = asRecord(payload)?.["response"];
  const data = asRecord(response)?.["data"];
  const values = asRecord(data)?.["statuses"];
  return Array.isArray(values) ? values : [];
}

export function restingOids(payload: unknown): ReadonlyArray<number> {
  return statuses(payload).flatMap((status) => {
    const oid = asRecord(asRecord(status)?.["resting"])?.["oid"];
    return typeof oid === "number" ? [oid] : [];
  });
}

export function filledOid(payload: unknown): number | undefined {
  for (const status of statuses(payload)) {
    const oid = asRecord(asRecord(status)?.["filled"])?.["oid"];
    if (typeof oid === "number") return oid;
  }
  return undefined;
}

export function twapId(payload: unknown): number {
  const response = asRecord(payload)?.["response"];
  const data = asRecord(response)?.["data"];
  const status = asRecord(data)?.["status"];
  const id = asRecord(asRecord(status)?.["running"])?.["twapId"];
  if (typeof id !== "number") {
    throw new Error(`TESTNET_WRITE_RESULT: TWAP 未返回 twapId：${JSON.stringify(payload)}`);
  }
  return id;
}

export function orderCloids(request: Request): ReadonlyArray<string> {
  const orders = exchangeAction(request)?.["orders"];
  if (!Array.isArray(orders)) return [];
  return orders.flatMap((order) => {
    const cloid = asRecord(order)?.["c"];
    return typeof cloid === "string" ? [cloid] : [];
  });
}

export function decimalFromDisplay(text: string | null): BigNumber {
  const value = new BigNumber((text ?? "").replace(/[$,\s]/g, ""));
  if (!value.isFinite() || !value.isPositive()) {
    throw new Error(`TESTNET_WRITE_PRECONDITION: 无法读取有效 BTC mark price：${text ?? ""}`);
  }
  return value;
}

export async function readMarkPrice(page: Page): Promise<BigNumber> {
  const value = page.getByTestId("market-mark-price-value");
  await expect
    .poll(
      async () => {
        try {
          decimalFromDisplay(await value.textContent());
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  return decimalFromDisplay(await value.textContent());
}

export function sizeForNotional(price: BigNumber, notional = ORDER_NOTIONAL_USD): string {
  return new BigNumber(notional).dividedBy(price).decimalPlaces(5, BigNumber.ROUND_CEIL).toFixed(5);
}

export async function connectAndEnableTrading(page: Page): Promise<void> {
  const submitOrder = page.getByTestId("submit-order");
  const connect = page.getByTestId("gate-connect");
  const enable = page.getByTestId("gate-enable-trading");
  // 浏览器内只剩 DEV_AUTO_AUTH 本地签名器能自助登录（local custody 静默签授权）；
  // 部署环境只有扫码配对，登录与授权都要手机签，走 `paired-phone-login` 旅程（ADR-0207）。
  await expect
    .poll(
      async () => {
        if (await submitOrder.isVisible()) return "ready";
        if (await enable.isVisible()) return "enable";
        if (await connect.isVisible()) return "connect";
        return "resolving";
      },
      { timeout: 90_000 },
    )
    .not.toBe("resolving");
  if (await submitOrder.isVisible()) return;
  if (await connect.isVisible()) {
    throw new Error(
      "TESTNET_WRITE_PRECONDITION: 页面未登录；本套件需指向 DEV_AUTO_AUTH=1 的本地 dev server（DEV_WALLET_PK = 专用钱包）",
    );
  }
  await enable.click();
  const confirmEnable = page.getByTestId("enable-trading-explainer-confirm");
  await expect(confirmEnable).toBeVisible();
  await confirmEnable.click();
  const enableError = page.getByTestId("enable-trading-explainer").getByRole("alert");
  await expect
    .poll(
      async () => {
        if (await submitOrder.isVisible()) return "ready";
        if (await enableError.isVisible()) return "retry";
        return "pending";
      },
      { timeout: 90_000 },
    )
    .not.toBe("pending");
  if (await enableError.isVisible()) {
    test.info().annotations.push({
      type: "enable-trading-retry",
      description: "首次授权在发出 /exchange 前失败；通过产品 Retry 入口完成授权",
    });
    await confirmEnable.click();
    await expect
      .poll(
        async () => {
          if (await submitOrder.isVisible()) return "ready";
          if (await enableError.isVisible()) return "failed";
          return "pending";
        },
        { timeout: 30_000 },
      )
      .not.toBe("pending");
  }
  if (await enableError.isVisible()) {
    throw new Error("TESTNET_WRITE_AUTH: 两次 Enable Trading 均在 placement 前失败");
  }
  await expect(submitOrder).toBeVisible({ timeout: 90_000 });
}

export async function submitConfirmed(
  page: Page,
  side: "buy" | "sell",
  actionType: "order" | "twapOrder",
  attempt?: SubmissionAttempt,
): Promise<{ readonly payload: unknown; readonly response: Response }> {
  await page.getByTestId("order-side-selector").locator(`[data-side="${side}"]`).click();
  const submit = page.getByTestId("submit-order");
  await expect(submit).toBeEnabled();
  await submit.click();
  return confirmPendingSubmission(page, actionType, attempt);
}

export async function confirmPendingSubmission(
  page: Page,
  actionType: "order" | "twapOrder",
  attempt?: SubmissionAttempt,
  dialogTestId = "order-confirm-dialog",
): Promise<{ readonly payload: unknown; readonly response: Response }> {
  const confirm = page.getByTestId("confirm-submit");
  const dialog = page.getByTestId(dialogTestId);
  await expect(confirm).toBeVisible();
  await dialog.evaluate((element) => {
    const storageKey = "__siglaTestnetConfirmStates";
    const record = (): void => {
      const state = element.getAttribute("data-submission-state");
      const previous = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]") as string[];
      if (state && previous.at(-1) !== state) {
        sessionStorage.setItem(storageKey, JSON.stringify([...previous, state]));
      }
    };
    sessionStorage.setItem(storageKey, "[]");
    record();
    new MutationObserver(record).observe(element, {
      attributes: true,
      attributeFilter: ["data-submission-state"],
    });
  });
  let placementCount = 0;
  const countPlacement = (request: Request): void => {
    if (exchangeAction(request)?.["type"] !== actionType) return;
    placementCount += 1;
    if (attempt) {
      attempt.placementSent = true;
      appendUnique(attempt.cloids, orderCloids(request));
    }
  };
  page.on("request", countPlacement);
  const responsePromise = page.waitForResponse((response) =>
    isExchangeAction(response, actionType),
  );
  try {
    await confirm.click();
    const response = await responsePromise;
    const payload = (await response.json()) as unknown;
    if (attempt) {
      attempt.payload = payload;
      appendUnique(attempt.oids, restingOids(payload));
      if (actionType === "twapOrder") appendUnique(attempt.twapIds, [twapId(payload)]);
    }
    await expect(dialog).toBeHidden({ timeout: 60_000 });
    const observedStates = await page.evaluate(() =>
      JSON.parse(sessionStorage.getItem("__siglaTestnetConfirmStates") ?? "[]"),
    );
    expect(observedStates, "确认弹窗必须经历 pending 状态").toContain("confirming");
    expect(placementCount, "一次确认只能发出一次 placement").toBe(1);
    return { response, payload };
  } finally {
    page.off("request", countPlacement);
  }
}

export async function expectOrderHistoryOid(page: Page, oid: number): Promise<void> {
  await page.getByRole("tab", { name: "Order History", exact: true }).click();
  const oidCell = page.getByTestId("ohist-oid").filter({ hasText: new RegExp(`^${oid}$`) });
  const rows = page.locator("tr").filter({ has: oidCell });
  await expect(rows, `TESTNET_WRITE_RESULT: Order History 未完整回写 oid=${oid}`).toHaveCount(2, {
    timeout: 60_000,
  });
  await expect(rows.getByTestId("ohist-status")).toHaveText(["Canceled", "Open"]);
}

function directClients(): { readonly exchange: ExchangeClient; readonly info: InfoClient } {
  const privateKey = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"] as `0x${string}`;
  const transport = new HttpTransport({ isTestnet: true });
  return {
    exchange: new ExchangeClient({ transport, wallet: privateKeyToAccount(privateKey) }),
    info: new InfoClient({ transport }),
  };
}

async function btcAsset(): Promise<{ readonly index: number; readonly szDecimals: number }> {
  const { info } = directClients();
  const meta = await info.meta();
  const index = meta.universe.findIndex((asset) => asset.name === "BTC");
  if (index < 0) throw new Error("CLEANUP_FAILURE: testnet meta 不含 BTC");
  return { index, szDecimals: meta.universe[index]!.szDecimals };
}

export async function beginSubmissionTracking(attempt: SubmissionAttempt): Promise<void> {
  const { info } = directClients();
  const user = userAddress();
  const [orders, snapshot] = await Promise.all([
    info.frontendOpenOrders({ user }),
    info.webData2({ user }),
  ]);
  attempt.baselineOids = orders.filter((order) => order.coin === "BTC").map((order) => order.oid);
  attempt.baselineTwapIds = snapshot.twapStates
    .filter(([, state]) => state.coin === "BTC")
    .map(([id]) => id);
}

export async function cleanupOrderAttempt(_page: Page, attempt: SubmissionAttempt): Promise<void> {
  const { exchange, info } = directClients();
  for (const cloid of attempt.cloids) {
    const recovered = await info.orderStatus({ user: userAddress(), oid: cloid as `0x${string}` });
    if (recovered.status === "order" && recovered.order.status === "open") {
      appendUnique(attempt.oids, [recovered.order.order.oid]);
    }
  }
  const user = userAddress();
  const openOrders = await info.frontendOpenOrders({ user });
  const tracked = new Set(attempt.oids);
  const cleanupOids = openOrders
    .filter(
      (order) =>
        order.coin === "BTC" &&
        (tracked.has(order.oid) || !attempt.baselineOids.includes(order.oid)),
    )
    .map((order) => order.oid);
  if (cleanupOids.length === 0) return;
  const asset = await btcAsset();
  await exchange.cancel({ cancels: cleanupOids.map((o) => ({ a: asset.index, o })) });
}

/** Spot 写测按本次 cloid/oid 精确恢复并撤单；不扫描或触碰同钱包的其他挂单。 */
export async function cleanupSpotOrderAttempt(
  page: Page,
  attempt: SubmissionAttempt,
  spotAsset: number,
): Promise<void> {
  const { exchange, info } = directClients();
  const unresolvedCloids: string[] = [];
  for (const cloid of attempt.cloids) {
    try {
      const recovered = await orderForCloid(page, cloid);
      if (recovered.status === "open") appendUnique(attempt.oids, [recovered.oid]);
    } catch {
      unresolvedCloids.push(cloid);
    }
  }
  const tracked = new Set(attempt.oids);
  if (tracked.size > 0) {
    const openOrders = await info.frontendOpenOrders({ user: userAddress() });
    const cleanupOids = openOrders
      .filter((order) => tracked.has(order.oid))
      .map((order) => order.oid);
    if (cleanupOids.length > 0) {
      const result = await exchange.cancel({
        cancels: cleanupOids.map((o) => ({ a: spotAsset, o })),
      });
      const cancelStatuses = result.response.data.statuses;
      if (
        cancelStatuses.length !== cleanupOids.length ||
        cancelStatuses.some((status) => status !== "success")
      ) {
        throw new Error(
          `CLEANUP_FAILURE: Spot oid 撤单失败：${JSON.stringify({ cleanupOids, cancelStatuses })}`,
        );
      }
    }
  }
  if (unresolvedCloids.length > 0) {
    throw new Error(
      `CLEANUP_FAILURE: Spot cloid 在 ${STATUS_DEADLINE_MS}ms 内不可查询：${unresolvedCloids.join(", ")}`,
    );
  }
}

export async function cleanupBtcPosition(): Promise<void> {
  const { exchange, info } = directClients();
  const user = userAddress();
  const state = await info.clearinghouseState({ user });
  const position = state.assetPositions.find(
    ({ position: value }) => value.coin === "BTC",
  )?.position;
  if (!position || new BigNumber(position.szi).isZero()) return;
  const asset = await btcAsset();
  const mids = await info.allMids();
  const mid = new BigNumber(mids["BTC"] ?? "0");
  if (!mid.isPositive()) throw new Error("CLEANUP_FAILURE: 无法读取 BTC mid");
  const isLong = new BigNumber(position.szi).isPositive();
  const price = formatPrice(mid.multipliedBy(isLong ? "0.9" : "1.1").toFixed(), asset.szDecimals);
  await exchange.order({
    orders: [
      {
        a: asset.index,
        b: !isLong,
        p: price,
        s: new BigNumber(position.szi).abs().toFixed(),
        r: true,
        t: { limit: { tif: "Ioc" } },
      },
    ],
    grouping: "na",
  });
}

export async function cleanupActiveTwaps(attempt: SubmissionAttempt): Promise<void> {
  const { exchange, info } = directClients();
  const snapshot = await info.webData2({ user: userAddress() });
  const asset = await btcAsset();
  for (const [id, state] of snapshot.twapStates) {
    if (state.coin === "BTC" && !attempt.baselineTwapIds.includes(id)) {
      await exchange.twapCancel({ a: asset.index, t: id });
    }
  }
}

export async function cancelExactOrder(page: Page, oid: number): Promise<void> {
  await page.getByTestId("tab-orders").click();
  const row = page.locator(`tr[data-order-oid="${oid}"]`);
  await expect(row, `CLEANUP_FAILURE: 未找到本次创建的订单 oid=${oid}`).toBeVisible();
  const responsePromise = page.waitForResponse((response) => isExactCancelResponse(response, oid));
  await row.getByTestId("order-cancel-btn").click();
  const payload: unknown = await (await responsePromise).json();
  expect(statuses(payload)[0], `CLEANUP_FAILURE: oid=${oid} 撤单未成功`).toBe("success");
  await expect(row).toHaveCount(0);
}

export async function closeExactPosition(page: Page, coin: string): Promise<void> {
  await page.getByTestId("tab-positions").click();
  const row = page.locator(`tr[data-position-coin="${coin}"]`);
  await expect(row, `CLEANUP_FAILURE: 未找到本场景创建的 ${coin} 仓位`).toBeVisible();
  await row.getByTestId("pos-close-market").click();
  const submit = page.getByTestId("market-close-submit");
  await expect(submit).toBeEnabled();
  const responsePromise = page.waitForResponse((response) => isExchangeAction(response, "order"));
  await submit.click();
  await responsePromise;
  await expect(row).toHaveCount(0, { timeout: 60_000 });
}

export async function terminateExactTwap(page: Page, id: number): Promise<void> {
  await page.getByTestId("tab-twap").click();
  const row = page.locator(`tr[data-twap-id="${id}"]`);
  await expect(row, `CLEANUP_FAILURE: 未找到本场景创建的 TWAP #${id}`).toBeVisible({
    timeout: 60_000,
  });
  const responsePromise = page.waitForResponse((response) =>
    isExchangeAction(response, "twapCancel"),
  );
  await row.getByTestId("twap-terminate-btn").click();
  await responsePromise;
  await expect(row).toHaveCount(0, { timeout: 60_000 });
}

/**
 * 现货 TWAP 的精确终止：现货与永续同 tab（tab-twap）、同一张表同一个行内按钮 twap-terminate-btn
 * （SIGLA-206 统一账户活动面板后，现货行只是由 @sigla/spot 读模型驱动）。
 */
export async function terminateExactSpotTwap(page: Page, id: number): Promise<void> {
  await page.getByTestId("tab-twap").click();
  const row = page.locator(`tr[data-twap-id="${id}"]`);
  await expect(row, `CLEANUP_FAILURE: 未找到本场景创建的现货 TWAP #${id}`).toBeVisible({
    timeout: 60_000,
  });
  const responsePromise = page.waitForResponse((response) =>
    isExchangeAction(response, "twapCancel"),
  );
  await row.getByTestId("twap-terminate-btn").click();
  await responsePromise;
  await expect(row).toHaveCount(0, { timeout: 60_000 });
}

/** 兜底终止本场景启动的现货 TWAP（按 twapId 精确定位，绝不动别的母单）。 */
export async function cleanupSpotTwaps(
  attempt: SubmissionAttempt,
  spotAsset: number,
): Promise<void> {
  if (attempt.twapIds.length === 0) return;
  const { exchange, info } = directClients();
  const snapshot = await info.webData2({ user: userAddress() });
  const running = new Set(snapshot.twapStates.map(([id]) => id));
  for (const id of attempt.twapIds) {
    if (running.has(id)) await exchange.twapCancel({ a: spotAsset, t: id });
  }
}

function userAddress(): `0x${string}` {
  const privateKey = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"] as `0x${string}`;
  return privateKeyToAccount(privateKey).address;
}

async function orderForCloid(
  page: Page,
  cloid: string,
): Promise<{ readonly oid: number; readonly status: string }> {
  const startedAt = Date.now();
  while (Date.now() - startedAt <= STATUS_DEADLINE_MS) {
    const response = await page.request.post(INFO_URL, {
      data: { type: "orderStatus", user: userAddress(), oid: cloid },
    });
    const payload: unknown = await response.json();
    const root = asRecord(payload);
    const orderEnvelope = asRecord(root?.["order"]);
    const oid = asRecord(orderEnvelope?.["order"])?.["oid"];
    const status = orderEnvelope?.["status"];
    if (root?.["status"] === "order" && typeof oid === "number" && typeof status === "string") {
      return { oid, status };
    }
    await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
  }
  throw new Error(`TESTNET_WRITE_RESULT: cloid=${cloid} 在 ${STATUS_DEADLINE_MS}ms 内不可查询`);
}

export async function oidForCloid(page: Page, cloid: string): Promise<number> {
  return (await orderForCloid(page, cloid)).oid;
}
