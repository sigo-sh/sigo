// `hl__get_trader`（SIGLA-2090）× 主缝：真 domain + application + repository，替身只换出站 fetch。
// 关键断言：①读的是**入参地址**（不是 context.owner）；②只发 info 读请求，没有任何 exchange 写；③地址不合法给结构化错误。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createInfoClientOver, NetworkConfig, type Address } from "@sigla/shared-kernel/server";

import {
  FAKE_HL_NOW,
  FAKE_HL_USER,
  handleFakeHyperliquidRequest,
} from "../../../testing/fakeHyperliquid";
import { createHyperliquidReaders } from "../infrastructure/hlReaders";
import { HlReadService } from "./HlReadService";

const OWNER = FAKE_HL_USER as Address;
const TRADER = "0x00000000000000000000000000000000000000aa";

let urls: string[];
let overrides: Record<string, unknown>;
let bodies: Array<Record<string, unknown>>;

function service(): HlReadService {
  const config = new NetworkConfig(null);
  config.lockNetwork("mainnet");
  return new HlReadService(
    createHyperliquidReaders(createInfoClientOver(config, (inner) => inner)),
    { now: () => FAKE_HL_NOW, nonce: () => "test-nonce" },
  );
}

beforeEach(() => {
  urls = [];
  bodies = [];
  overrides = {};
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    urls.push(new URL(request.url).pathname);
    const body = (await request.clone().json()) as Record<string, unknown>;
    bodies.push(body);
    if (typeof body["type"] === "string" && body["type"] in overrides)
      return Response.json(overrides[body["type"]]);
    const response = await handleFakeHyperliquidRequest(request, () => undefined);
    return response ?? new Response("unexpected host", { status: 599 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hl__get_trader", () => {
  it("读入参地址的持仓 / 区间盈亏 / 成交汇总；不读所有者地址；不出卡", async () => {
    const result = await service().run(
      "hl__get_trader",
      { address: TRADER, range: "day" },
      { owner: OWNER, network: "mainnet" },
    );
    expect(result).toMatchObject({ taintSources: [], errorCode: null });
    const out = result.output as Record<string, unknown>;
    expect(out).toMatchObject({
      connector: "hl",
      network: "mainnet",
      address: TRADER,
      performance: { range: "day", accountValueUsd: "100.25", pnlUsd: "1.00", volumeUsd: "150.50" },
      trades: { days: 7, partial: false },
      cards: [],
    });
    // 资金费用户盈亏口径（SIGLA-2091）：夹具 cumFunding.sinceOpen BTC 0.01（HL 正 = 已付）/ ETH -0.4（已收）
    expect(out["positions"]).toMatchObject([
      { coin: "BTC", fundingPnlSinceOpenUsd: "-0.01" },
      { coin: "ETH", fundingPnlSinceOpenUsd: "0.40" },
    ]);
    const users = bodies
      .map((body) => body["user"])
      .filter((user): user is string => typeof user === "string");
    expect(users.length).toBeGreaterThan(0);
    expect(new Set(users.map((user) => user.toLowerCase()))).toEqual(new Set([TRADER]));
  });

  it("只读：全部请求走 /info，没有 /exchange", async () => {
    await service().run(
      "hl__get_trader",
      { address: TRADER },
      { owner: OWNER, network: "mainnet" },
    );
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((path) => path === "/info")).toBe(true);
  });

  it("地址不合法 → invalid_input，不发任何请求", async () => {
    const result = await service().run(
      "hl__get_trader",
      { address: "0x1" },
      { owner: OWNER, network: "mainnet" },
    );
    expect(result.errorCode).toBe("invalid_input");
    expect(urls).toEqual([]);
  });

  it("成交只发一次 userFills（不翻页）；汇总按币、口径只含主 DEX", async () => {
    await service().run(
      "hl__get_trader",
      { address: TRADER, days: 30 },
      { owner: OWNER, network: "mainnet" },
    );
    const types = bodies.map((body) => body["type"]);
    expect(types.filter((type) => type === "userFills")).toHaveLength(1);
    expect(types).not.toContain("userFillsByTime");
    expect(types).not.toContain("userFunding");
  });

  it("2000 笔装满且最老一笔晚于窗口起点 → partial，给出 coversFrom（汇总是下界）", async () => {
    const fills = Array.from({ length: 2000 }, (_, index) => ({
      coin: "BTC",
      px: "80000.0",
      sz: "0.01",
      side: index % 2 === 0 ? "B" : "A",
      time: FAKE_HL_NOW - index * 1000,
      startPosition: "0.0",
      dir: "Open Long",
      closedPnl: "0.0",
      hash: "0x" + "0".repeat(64),
      oid: 1000 + index,
      crossed: true,
      fee: "0.1",
      tid: 5000 + index,
      feeToken: "USDC",
    }));
    overrides["userFills"] = fills;
    const result = await service().run(
      "hl__get_trader",
      { address: TRADER, days: 7 },
      { owner: OWNER, network: "mainnet" },
    );
    expect(result.output).toMatchObject({
      trades: {
        fills: 2000,
        partial: true,
        coversFrom: new Date(FAKE_HL_NOW - 1999 * 1000).toISOString(),
        perp: [{ coin: "BTC", buys: 1000, sells: 1000, fills: 2000, volumeUsd: "1600000.00" }],
      },
    });
  });
});
