import BigNumber from "bignumber.js";

import { asAddress, isValidAddress } from "@sigla/shared-kernel";

import { LeaderboardRow, type LeaderboardPerformance } from "../domain/LeaderboardRow";
import { LEADERBOARD_WINDOWS, type LeaderboardWindow } from "../domain/LeaderboardWindow";

const INVALID_RESPONSE = "Invalid leaderboard stats response";

function fail(): never {
  throw new Error(INVALID_RESPONSE);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFinancial(value: unknown): BigNumber {
  if (typeof value !== "string" || value.trim() === "") fail();
  const parsed = new BigNumber(value);
  if (!parsed.isFinite() || parsed.isNaN()) fail();
  return parsed;
}

function parseDisplayName(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") fail();
  return value;
}

function isWindow(value: unknown): value is LeaderboardWindow {
  return typeof value === "string" && LEADERBOARD_WINDOWS.includes(value as LeaderboardWindow);
}

function parsePerformance(value: unknown): LeaderboardPerformance {
  if (!isRecord(value)) fail();
  return {
    pnl: parseFinancial(value["pnl"]),
    roi: parseFinancial(value["roi"]),
    volume: parseFinancial(value["vlm"]),
  };
}

function parsePerformances(
  value: unknown,
): Readonly<Record<LeaderboardWindow, LeaderboardPerformance>> {
  if (!Array.isArray(value) || value.length !== LEADERBOARD_WINDOWS.length) fail();
  const entries = new Map<LeaderboardWindow, LeaderboardPerformance>();
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2 || !isWindow(entry[0]) || entries.has(entry[0]))
      fail();
    entries.set(entry[0], parsePerformance(entry[1]));
  }
  if (entries.size !== LEADERBOARD_WINDOWS.length) fail();
  return {
    day: entries.get("day") ?? fail(),
    week: entries.get("week") ?? fail(),
    month: entries.get("month") ?? fail(),
    allTime: entries.get("allTime") ?? fail(),
  };
}

function parseRow(value: unknown, sourceIndex: number): LeaderboardRow {
  if (!isRecord(value) || !isValidAddress(value["ethAddress"])) fail();
  const address = asAddress(value["ethAddress"].toLowerCase());
  const displayName = parseDisplayName(value["displayName"]);
  return new LeaderboardRow({
    sourceIndex,
    address,
    displayName,
    accountValue: parseFinancial(value["accountValue"]),
    performances: parsePerformances(value["windowPerformances"]),
  });
}

export function parseLeaderboardStats(value: unknown): readonly LeaderboardRow[] {
  if (!isRecord(value) || !Array.isArray(value["leaderboardRows"])) fail();
  return value["leaderboardRows"].map(parseRow);
}
