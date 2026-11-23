import { describe, expect, it } from "vitest";

import {
  createViolations,
  resolveInfo,
  resolveWs,
  type InfoEntry,
  type WsEntry,
} from "./fixtureRegistry";

/**
 * resolution 策略低层单测（ADR-0051 低层优先）——证「缺 required 录制/未登记 = 响亮记违规」，
 * 「emptyDefault/override/computed = 静默放行」。跑在真实录制态上（meta 在场、spotMeta 缺席）。
 */
describe("resolveInfo", () => {
  it("required + 录制在场 → 回真数据、零违规", () => {
    const v = createViolations();
    const out = resolveInfo({ type: "meta" }, undefined, v) as { universe: unknown[] };
    expect(out.universe.length).toBeGreaterThan(0);
    expect(v.list).toHaveLength(0);
  });

  it("required + 录制缺失 → 记违规 + 回安全空 shape", () => {
    const v = createViolations();
    // 注入一条指向不存在文件的 required 条目——缺失路径不依赖磁盘偶然态（现所有真 required 均已补录）
    const registry: Record<string, InfoEntry> = {
      probe: { policy: "required", recording: "info-does-not-exist.json", empty: { safe: true } },
    };
    const out = resolveInfo({ type: "probe" }, undefined, v, registry);
    expect(out).toEqual({ safe: true });
    expect(v.list).toHaveLength(1);
    expect(v.list[0]).toContain("info-does-not-exist.json");
  });

  it("emptyDefault + 无录制 → 回空基线、零违规", () => {
    const v = createViolations();
    const out = resolveInfo({ type: "frontendOpenOrders" }, undefined, v);
    expect(out).toEqual([]);
    expect(v.list).toHaveLength(0);
  });

  it("未登记 type → 记违规 + 回 {}", () => {
    const v = createViolations();
    const out = resolveInfo({ type: "bogusUnhandledType" }, undefined, v);
    expect(out).toEqual({});
    expect(v.list).toHaveLength(1);
    expect(v.list[0]).toContain("bogusUnhandledType");
  });

  it("override 命中 required → bypass 检查，零违规", () => {
    const v = createViolations();
    const sentinel = [{ tokens: [{ name: "X" }], universe: [{ name: "X/Y" }] }, []];
    const out = resolveInfo(
      { type: "spotMetaAndAssetCtxs" },
      { spotMetaAndAssetCtxs: sentinel },
      v,
    );
    expect(out).toBe(sentinel);
    expect(v.list).toHaveLength(0);
  });

  it("函数 override 在每次请求时读取最新可变链上态", () => {
    const v = createViolations();
    let agents: unknown[] = [];
    const overrides = { extraAgents: () => agents };

    expect(resolveInfo({ type: "extraAgents" }, overrides, v)).toEqual([]);
    agents = [{ address: "0xagent" }];
    expect(resolveInfo({ type: "extraAgents" }, overrides, v)).toBe(agents);
  });

  it("computed → 现算、零违规", () => {
    const v = createViolations();
    expect(resolveInfo({ type: "userRole" }, undefined, v)).toEqual({ role: "user" });
    expect(v.list).toHaveLength(0);
  });

  it("合法的 null 响应原样返回，不替换成对象改变账户身份", () => {
    const v = createViolations();
    expect(resolveInfo({ type: "userToMultiSigSigners" }, undefined, v)).toBeNull();
    expect(resolveInfo({ type: "tokenAnnotation" }, undefined, v)).toBeNull();
    expect(v.list).toHaveLength(0);
  });

  it("Account Mode Summary 的全 DEX 与 lending metadata 口均有确定性基线", () => {
    const v = createViolations();

    expect(resolveInfo({ type: "perpDexs" }, undefined, v)).toEqual([null]);
    expect(resolveInfo({ type: "allPerpMetas" }, undefined, v)).toMatchObject([
      { collateralToken: 0 },
    ]);
    expect(resolveInfo({ type: "allBorrowLendReserveStates" }, undefined, v)).toEqual([]);
    expect(resolveInfo({ type: "borrowLendUserState" }, undefined, v)).toEqual({
      tokenToState: [],
      health: "healthy",
      healthFactor: null,
    });
    expect(resolveInfo({ type: "userBorrowLendInterest" }, undefined, v)).toEqual([]);
    expect(v.list).toHaveLength(0);
  });

  it("MarketSelector 的可选分类口缺席时回安全空表", () => {
    const v = createViolations();

    expect(resolveInfo({ type: "perpCategories" }, undefined, v)).toEqual([]);
    expect(v.list).toHaveLength(0);
  });
});

describe("resolveWs", () => {
  it("l2使用c/s/m请求，首s保持coin；legacy full l2Book形状独立", () => {
    const v = createViolations();
    const frame = resolveWs({ type: "l2", c: "ETH", s: 5, m: 2 }, undefined, v);
    expect(frame).toMatchObject({ channel: "l2", data: { s: { coin: "ETH" } } });
    expect(resolveWs({ type: "l2Book", coin: "ETH" }, undefined, v)).toMatchObject({
      channel: "l2Book",
      data: { coin: "ETH" },
    });
    expect(v.list).toEqual([]);
  });
  it("required channel 录制在场 → 回帧并改写 coin、零违规", () => {
    const v = createViolations();
    const frame = resolveWs({ type: "l2Book", coin: "ETH" }, undefined, v);
    expect(frame?.channel).toBeTruthy();
    expect((frame?.data as { coin?: string }).coin).toBe("ETH");
    expect(v.list).toHaveLength(0);
  });

  it("未登记 channel → 记违规 + 回 null", () => {
    const v = createViolations();
    expect(resolveWs({ type: "bogusChannel" }, undefined, v)).toBeNull();
    expect(v.list).toHaveLength(1);
    expect(v.list[0]).toContain("bogusChannel");
  });

  it("required channel 录制缺失 → 记违规 + 回 null", () => {
    const v = createViolations();
    const registry: Record<string, WsEntry> = {
      probe: { policy: "required", recording: "ws-does-not-exist.json" },
    };
    expect(resolveWs({ type: "probe" }, undefined, v, registry)).toBeNull();
    expect(v.list).toHaveLength(1);
    expect(v.list[0]).toContain("ws-does-not-exist.json");
  });

  it("computed orderUpdates → 空帧、零违规", () => {
    const v = createViolations();
    expect(resolveWs({ type: "orderUpdates" }, undefined, v)).toEqual({
      channel: "orderUpdates",
      data: [],
    });
    expect(v.list).toHaveLength(0);
  });

  it("Account Mode Summary 的 all-DEX frame 对齐订阅用户", () => {
    const v = createViolations();
    const user = "0x1111111111111111111111111111111111111111";
    const frame = resolveWs({ type: "allDexsClearinghouseState", user }, undefined, v);

    expect(frame?.channel).toBe("allDexsClearinghouseState");
    expect((frame?.data as { user?: string }).user).toBe(user);
    expect(v.list).toHaveLength(0);
  });

  it("all-DEX override 仍按真实订阅用户归一化", () => {
    const v = createViolations();
    const user = "0x2222222222222222222222222222222222222222";
    const frame = resolveWs(
      { type: "allDexsClearinghouseState", user },
      {
        allDexsClearinghouseState: {
          channel: "allDexsClearinghouseState",
          data: { user: "0x0000000000000000000000000000000000000000", clearinghouseStates: [] },
        },
      },
      v,
    );

    expect((frame?.data as { user?: string }).user).toBe(user);
    expect(v.list).toHaveLength(0);
  });

  it("spec 改了 clearinghouseState 时 all-DEX 主 DEX 槽同步派生（持仓读面走 all-DEX）", () => {
    const v = createViolations();
    const state = { assetPositions: [{ position: { coin: "BTC" } }] };
    const frame = resolveWs(
      { type: "allDexsClearinghouseState", user: "0x3333333333333333333333333333333333333333" },
      {
        clearinghouseState: { channel: "clearinghouseState", data: { clearinghouseState: state } },
      },
      v,
    );

    expect((frame?.data as { clearinghouseStates?: unknown }).clearinghouseStates).toEqual([
      ["", state],
    ]);
    expect(v.list).toHaveLength(0);
  });
});
