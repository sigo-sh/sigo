import { expect, type Page } from "@playwright/test";
import BigNumber from "bignumber.js";

import { load, type WsFrame } from "../mocks/recordings";
import { normalizeDecimal, normalizeDisplayDecimal } from "./displayDecimal";

export const PARITY_FIELDS = [
  "mark",
  "oracle",
  "changeAbsolute",
  "changePercent",
  "volume",
  "openInterestUsd",
  "fundingPercent",
] as const;

export type ParityField = (typeof PARITY_FIELDS)[number];

/** 两端共同消费的最小 BTC 行情真值；数值保持 HL 十进制字符串。 */
export interface CanonicalMarketSnapshot {
  readonly coin: "BTC";
  readonly funding: string;
  readonly openInterest: string;
  readonly prevDayPx: string;
  readonly dayNtlVlm: string;
  readonly oraclePx: string;
  readonly markPx: string;
  readonly midPx: string | null;
}

/** 去掉货币符号、分组符、倒计时后的字段级语义快照。 */
export type ParitySnapshot = Readonly<Record<ParityField, string>>;

interface ActiveAssetCtxFrame extends WsFrame {
  readonly channel: "activeAssetCtx";
  readonly data: {
    readonly coin: string;
    readonly ctx: Omit<CanonicalMarketSnapshot, "coin">;
  };
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isCanonicalFrame(frame: unknown): frame is ActiveAssetCtxFrame {
  if (!frame || typeof frame !== "object") return false;
  const candidate = frame as Partial<ActiveAssetCtxFrame>;
  const ctx = candidate.data?.ctx;
  return (
    candidate.channel === "activeAssetCtx" &&
    candidate.data?.coin === "BTC" &&
    !!ctx &&
    isString(ctx.funding) &&
    isString(ctx.openInterest) &&
    isString(ctx.prevDayPx) &&
    isString(ctx.dayNtlVlm) &&
    isString(ctx.oraclePx) &&
    isString(ctx.markPx) &&
    (ctx.midPx === null || isString(ctx.midPx))
  );
}

export function canonicalMarketSnapshotFromFrame(
  frame: unknown,
): CanonicalMarketSnapshot | undefined {
  if (!isCanonicalFrame(frame)) return undefined;
  return { coin: "BTC", ...frame.data.ctx };
}

export function loadCanonicalMarketSnapshot(): CanonicalMarketSnapshot {
  const frame = load<unknown>("ws-activeAssetCtx-BTC.json");
  const snapshot = canonicalMarketSnapshotFromFrame(frame);
  if (!snapshot) {
    throw new Error("FIXTURE_GAP: ws-activeAssetCtx-BTC.json 缺少 BTC differential 所需行情字段");
  }
  // 差分专用舍入探针：明确跨过整数半位，避免整数 fixture 同时放过 floor 与 half-up。
  return { ...snapshot, markPx: "58630.6", oraclePx: "58508.6", prevDayPx: "59032.2" };
}

function normalizeChange(value: string): Pick<ParitySnapshot, "changeAbsolute" | "changePercent"> {
  const match = value.match(/^(.+?)\s*(?:\/|\()\s*([+−-]?[\d,.]+)%\)?$/);
  const absolute = match?.[1]?.trim();
  const percent = match?.[2]?.trim();
  if (!absolute || !percent) throw new Error(`无法解析 24h Change：${value}`);
  return {
    changeAbsolute: normalizeDisplayDecimal(absolute),
    changePercent: normalizeDisplayDecimal(percent),
  };
}

function normalizeFunding(value: string): string {
  const match = value.match(/[+−-]?[\d,.]+%/);
  if (!match) throw new Error(`无法解析 Funding：${value}`);
  return normalizeDisplayDecimal(match[0]);
}

function buildSnapshot(values: {
  readonly mark: string;
  readonly oracle: string;
  readonly change: string;
  readonly volume: string;
  readonly openInterestUsd: string;
  readonly funding: string;
}): ParitySnapshot {
  return {
    mark: normalizeDisplayDecimal(values.mark),
    oracle: normalizeDisplayDecimal(values.oracle),
    ...normalizeChange(values.change),
    volume: normalizeDisplayDecimal(values.volume),
    openInterestUsd: normalizeDisplayDecimal(values.openInterestUsd),
    fundingPercent: normalizeFunding(values.funding),
  };
}

export function buildExpectedSnapshot(raw: CanonicalMarketSnapshot): ParitySnapshot {
  const mark = new BigNumber(raw.markPx);
  const prevDay = new BigNumber(raw.prevDayPx);
  const change = mark.minus(prevDay);
  const changePercent = prevDay.isZero()
    ? new BigNumber(0)
    : change.dividedBy(prevDay).multipliedBy(100);
  // 同输入官方壳差分确认 BTC 行情头在半位使用 ROUND_HALF_UP；协议价格精度见：
  // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
  const changeAbsolute = change.abs().toFixed(0, BigNumber.ROUND_HALF_UP);

  return {
    mark: mark.toFixed(0, BigNumber.ROUND_HALF_UP),
    oracle: new BigNumber(raw.oraclePx).toFixed(0, BigNumber.ROUND_HALF_UP),
    changeAbsolute: normalizeDecimal(change.isNegative() ? `-${changeAbsolute}` : changeAbsolute),
    changePercent: changePercent.toFixed(2),
    volume: new BigNumber(raw.dayNtlVlm).toFixed(2),
    openInterestUsd: new BigNumber(raw.openInterest).multipliedBy(mark).toFixed(2),
    fundingPercent: new BigNumber(raw.funding).multipliedBy(100).toFixed(4),
  };
}

async function textOf(page: Page, testId: string): Promise<string> {
  const locator = page.getByTestId(testId);
  await locator.waitFor({ state: "visible" });
  await expect(locator, `${testId} 应等待首个实时行情值`).toHaveText(/\d/);
  const value = (await locator.innerText()).trim();
  if (!value || value === "—") throw new Error(`PRODUCT_MISMATCH: ${testId} 没有行情值`);
  return value;
}

export async function extractSiglaSnapshot(page: Page): Promise<ParitySnapshot> {
  return buildSnapshot({
    mark: await textOf(page, "market-mark-price-value"),
    oracle: await textOf(page, "market-oracle-price-value"),
    change: await textOf(page, "market-24h-change-value"),
    volume: await textOf(page, "market-24h-volume-value"),
    openInterestUsd: await textOf(page, "market-open-interest-value"),
    funding: await textOf(page, "market-funding-value"),
  });
}

export async function extractHyperliquidSnapshot(page: Page): Promise<ParitySnapshot> {
  const grid = page.getByTestId("info-bar-grid");
  await grid.waitFor({ state: "visible" });
  const values = await grid.evaluate((element) => {
    const rows = [...element.children].map((child) =>
      (child as HTMLElement).innerText
        .split("\n")
        .map((part) => part.trim())
        .filter(Boolean),
    );
    const findValue = (label: string): string => {
      const row = rows.find(([candidate]) => candidate === label);
      if (!row?.[1]) throw new Error(`REFERENCE_DRIFT: 官方行情条缺字段 ${label}`);
      return row.slice(1).join(" ");
    };
    return {
      mark: findValue("Mark"),
      oracle: findValue("Oracle"),
      change: findValue("24h Change"),
      volume: findValue("24h Volume"),
      openInterestUsd: findValue("Open Interest"),
      funding: findValue("Funding / Countdown"),
    };
  });
  return buildSnapshot(values);
}

export function buildActiveAssetCtxFrame(raw: CanonicalMarketSnapshot): WsFrame {
  const { coin, ...ctx } = raw;
  return { channel: "activeAssetCtx", data: { coin, ctx } };
}

export function buildTradesFrame(raw: CanonicalMarketSnapshot, tradePx: string): WsFrame {
  return {
    channel: "trades",
    data: [
      {
        coin: raw.coin,
        side: "B",
        px: tradePx,
        sz: "0.001",
        hash: `0x${"0".repeat(64)}`,
        time: 1_700_000_000_000,
        tid: 1,
      },
    ],
  };
}
