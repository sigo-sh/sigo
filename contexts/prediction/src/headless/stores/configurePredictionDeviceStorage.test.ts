import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configurePredictionDeviceStorage } from "./configurePredictionDeviceStorage";
import { depositBaselineStore } from "./depositBaseline";
import { eventFavoritesStore } from "./eventFavorites";
import type { PredictionDeviceStorage } from "./predictionDeviceStorage";
import { withdrawalTrackerStore, type WithdrawalRecord } from "./withdrawalTracker";

const ACCOUNT = "0xAbC";
const ACCOUNT_KEY = ACCOUNT.toLowerCase();
const RECORD: WithdrawalRecord = {
  address: "0xbridge",
  chainId: "42161",
  tokenAddress: "0xtoken",
  symbol: "USDC",
  recipient: "0xrecipient",
  amountPusd: "12.34",
  txHash: null,
  confirmedAtMs: null,
  startedAtMs: 123,
};

function memoryStorage(
  initial: Readonly<Record<string, string>> = {},
  asynchronous = false,
): PredictionDeviceStorage & { readonly values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => {
      const value = values.get(key) ?? null;
      return asynchronous ? Promise.resolve(value) : value;
    },
    setItem: (key, value) => {
      values.set(key, value);
      return asynchronous ? Promise.resolve() : undefined;
    },
    removeItem: (key) => {
      values.delete(key);
      return asynchronous ? Promise.resolve() : undefined;
    },
  };
}

function envelope(state: object): string {
  return JSON.stringify({ state, version: 0 });
}

beforeEach(() => {
  eventFavoritesStore.setState({ favorites: [] });
  depositBaselineStore.setState({ baselines: {} });
  withdrawalTrackerStore.setState({ records: {} });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("configurePredictionDeviceStorage", () => {
  it.each([
    ["同步", false],
    ["异步", true],
  ])("从%s adapter 恢复三份既有 wire schema", async (_kind, asynchronous) => {
    const storage = memoryStorage(
      {
        "prediction-event-favorites": envelope({ favorites: ["evt-1"] }),
        "prediction-deposit-baseline": envelope({
          baselines: { [ACCOUNT_KEY]: { pusd: "10.25", sinceMs: 99 } },
        }),
        "prediction-withdrawal-tracker": envelope({ records: { [ACCOUNT_KEY]: RECORD } }),
      },
      asynchronous,
    );

    await configurePredictionDeviceStorage(storage);

    expect(eventFavoritesStore.getState().favorites).toEqual(["evt-1"]);
    expect(depositBaselineStore.getState().baselines[ACCOUNT_KEY]).toEqual({
      pusd: "10.25",
      sinceMs: 99,
    });
    expect(withdrawalTrackerStore.getState().records[ACCOUNT_KEY]).toEqual(RECORD);
  });

  it("写回时保留三个 persist key 与字段名", async () => {
    const storage = memoryStorage();
    await configurePredictionDeviceStorage(storage);

    eventFavoritesStore.getState().toggle("evt-2");
    depositBaselineStore.getState().arm(ACCOUNT, "20.5", 456);
    withdrawalTrackerStore.getState().start(ACCOUNT, RECORD);

    expect(JSON.parse(storage.values.get("prediction-event-favorites") ?? "")).toEqual({
      state: { favorites: ["evt-2"] },
      version: 0,
    });
    expect(JSON.parse(storage.values.get("prediction-deposit-baseline") ?? "")).toEqual({
      state: { baselines: { [ACCOUNT_KEY]: { pusd: "20.5", sinceMs: 456 } } },
      version: 0,
    });
    expect(JSON.parse(storage.values.get("prediction-withdrawal-tracker") ?? "")).toEqual({
      state: { records: { [ACCOUNT_KEY]: RECORD } },
      version: 0,
    });
  });

  it("storage 拒绝时确定完成并保留内存态", async () => {
    const failure = new Error("device unavailable");
    const storage: PredictionDeviceStorage = {
      getItem: () => Promise.reject(failure),
      setItem: () => Promise.reject(failure),
      removeItem: () => Promise.reject(failure),
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(configurePredictionDeviceStorage(storage)).resolves.toBeUndefined();
    eventFavoritesStore.getState().toggle("evt-memory");
    depositBaselineStore.getState().arm(ACCOUNT, "1", 1);
    withdrawalTrackerStore.getState().start(ACCOUNT, RECORD);
    await Promise.resolve();

    expect(eventFavoritesStore.getState().favorites).toEqual(["evt-memory"]);
    expect(depositBaselineStore.getState().baselines[ACCOUNT_KEY]?.pusd).toBe("1");
    expect(withdrawalTrackerStore.getState().records[ACCOUNT_KEY]).toEqual(RECORD);
    expect(error).toHaveBeenCalled();
  });
});
