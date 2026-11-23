import { beforeEach, describe, expect, it } from "vitest";

import { bindFundsDeviceStorage } from "./bindFundsDeviceStorage";
import { withdrawalFlowKey, withdrawalFlowStore } from "./withdrawalFlowStore";

const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const KEY = withdrawalFlowKey("testnet", MASTER);
const ARRIVAL = {
  txHash: "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66",
  amount: "6.8",
  time: 1_790_749_566_000,
  claimKey: "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66:19",
};

/** v2 落盘的已提交 Flow：只有 `destination`（v2 恒 = master）。 */
function v2Flow(stage: "confirming" | "processing" | "arrived") {
  const base = {
    amount: "7",
    asset: "USDC",
    targetNetwork: "arbitrum",
    routeId: "cctp",
    destination: MASTER,
    maxFeeUsdc: "0.2",
    signedNonce: "1790749555912",
    submittedAt: 1_790_749_555_907,
    ledgerHash: null,
    ledgerFee: null,
  };
  if (stage === "confirming") return { ...base, stage, confirmingSince: 1_790_749_556_000 };
  if (stage === "processing") return { ...base, stage, heldArrival: null };
  return { ...base, stage, arrival: ARRIVAL };
}

async function rehydrateFrom(persisted: { state: unknown; version: number }) {
  const disk = new Map([["funds-withdrawal-flow", JSON.stringify(persisted)]]);
  await bindFundsDeviceStorage({
    getItem: (name) => disk.get(name) ?? null,
    setItem: (name, value) => void disk.set(name, value),
    removeItem: (name) => void disk.delete(name),
  });
}

beforeEach(() => {
  withdrawalFlowStore.setState({ flows: {}, claimedArrivals: {}, notSentKeys: {} });
});

describe("withdrawalFlowStore 持久化迁移", () => {
  it.each(["confirming", "processing", "arrived"] as const)(
    "v2 → v3：进行中的 %s Flow 不丢、阶段不变，master 由旧目的地址回填（v2 两者恒等）",
    async (stage) => {
      await rehydrateFrom({
        state: { flows: { [KEY]: v2Flow(stage) }, claimedArrivals: { [KEY]: [] } },
        version: 2,
      });
      expect(withdrawalFlowStore.getState().flows[KEY]).toEqual({
        ...v2Flow(stage),
        master: MASTER,
      });
    },
  );

  it("v1 → v3：逐版本补齐 ledgerFee / heldArrival 与 master", async () => {
    const {
      ledgerFee: _fee,
      heldArrival: _held,
      ...v1
    } = v2Flow("processing") as ReturnType<typeof v2Flow> & { heldArrival: null };
    await rehydrateFrom({ state: { flows: { [KEY]: v1 } }, version: 1 });
    expect(withdrawalFlowStore.getState().flows[KEY]).toEqual({
      ...v2Flow("processing"),
      master: MASTER,
    });
    expect(withdrawalFlowStore.getState().claimedArrivals).toEqual({});
  });
});
