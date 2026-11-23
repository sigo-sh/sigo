import { expect, type Frame, type Page } from "@playwright/test";
import BigNumber from "bignumber.js";

import type { RecordedCandle } from "../../mocks/recordings";
import { normalizeDisplayDecimal } from "../displayDecimal";
import type { KlineInterval } from "./klineFixture";

export interface KlineSnapshot {
  readonly interval: KlineInterval;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
}

export function buildExpectedKlineSnapshot(candle: RecordedCandle): KlineSnapshot {
  if (candle.i !== "1h" && candle.i !== "15m") {
    throw new Error(`FIXTURE_GAP: 差分 K 线不支持周期 ${candle.i}`);
  }
  return {
    interval: candle.i,
    open: new BigNumber(candle.o).toFormat(0, BigNumber.ROUND_HALF_UP),
    high: new BigNumber(candle.h).toFormat(0, BigNumber.ROUND_HALF_UP),
    low: new BigNumber(candle.l).toFormat(0, BigNumber.ROUND_HALF_UP),
    close: new BigNumber(candle.c).toFormat(0, BigNumber.ROUND_HALF_UP),
    volume: new BigNumber(candle.v).toFixed(2, BigNumber.ROUND_HALF_UP),
  };
}

async function tradingViewFrame(page: Page): Promise<Frame> {
  await expect
    .poll(() => page.frames().some((frame) => frame.name().startsWith("tradingview_")))
    .toBe(true);
  const frame = page.frames().find((candidate) => candidate.name().startsWith("tradingview_"));
  if (!frame) throw new Error("PRODUCT_MISMATCH: 页面缺少 TradingView iframe");
  return frame;
}

async function legendValue(frame: Frame, title: "O" | "H" | "L" | "C"): Promise<string> {
  const label = frame.locator('[class*="valueTitle-"]').filter({
    hasText: new RegExp(`^${title}$`),
  });
  await expect(label.first()).toBeVisible();
  const value = label.first().locator("..").locator('[class*="valueValue-"]');
  await expect(value).toHaveText(/\d/);
  return (await value.innerText()).trim();
}

function activeInterval(frame: Frame) {
  return frame
    .getByRole("button", { name: "Change interval" })
    .or(frame.getByRole("radio", { checked: true }))
    .first();
}

function normalizeInterval(value: string): KlineInterval {
  const compact = value.trim().toLowerCase();
  if (compact === "1h") return "1h";
  if (compact === "15m") return "15m";
  throw new Error(`REFERENCE_DRIFT: TradingView 当前周期不可识别：${value}`);
}

function normalizeVolume(value: string): string {
  return new BigNumber(normalizeDisplayDecimal(value)).toFixed(2, BigNumber.ROUND_HALF_UP);
}

export async function extractKlineSnapshot(page: Page): Promise<KlineSnapshot> {
  // 切周期菜单会把鼠标留在图内；官方图例此时可能展示 hover 空档（∅），先退出图表。
  await page.mouse.move(1, 1);
  const frame = await tradingViewFrame(page);
  const intervalButton = activeInterval(frame);
  const volume = frame.getByTitle("Volume", { exact: true }).first();
  await expect(intervalButton).toBeVisible();
  await expect(volume).toHaveText(/\d/);
  const [interval, open, high, low, close, volumeText] = await Promise.all([
    intervalButton.innerText(),
    legendValue(frame, "O"),
    legendValue(frame, "H"),
    legendValue(frame, "L"),
    legendValue(frame, "C"),
    volume.innerText(),
  ]);
  return {
    interval: normalizeInterval(interval),
    open,
    high,
    low,
    close,
    // 官方只展示 2 位，Sigla 展示更多位；统一到官方可观察精度后比较数值语义。
    volume: normalizeVolume(volumeText),
  };
}

export async function switchKlineInterval(page: Page, interval: KlineInterval): Promise<void> {
  const frame = await tradingViewFrame(page);
  const current = normalizeInterval(await activeInterval(frame).innerText());
  if (current === interval) return;

  await frame.getByRole("button", { name: "Time Interval" }).click();
  const option = interval === "15m" ? "15 minutes" : "1 hour";
  await frame.getByText(option, { exact: true }).click();
  await expect
    .poll(async () => normalizeInterval(await activeInterval(frame).innerText()))
    .toBe(interval);
}
