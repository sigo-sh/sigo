import BigNumber from "bignumber.js";

import { accountOf, reserveOf } from "../domain/calculators/lendingFixtures.fixture";
import { projectEarnTablesState } from "./earnTablesState";

const USDC = 0;
const HYPE = 150;
const reserves = [reserveOf(HYPE, "0.65", "40"), reserveOf(USDC, "0", "1")];
const tokens = [
  { index: USDC, name: "USDC", displayName: "USDC", szDecimals: 8, weiDecimals: 8 },
  { index: HYPE, name: "HYPE", displayName: "HYPE", szDecimals: 2, weiDecimals: 8 },
];
const base = {
  address: "0xa",
  reserves: { data: reserves, isError: false },
  tokens: { data: tokens, isLoading: false, isError: false },
  accountMode: { data: "default" as const, isError: false },
  account: accountOf([{ token: HYPE, supply: "1" }]),
  spotBalances: {
    data: [{ token: HYPE, total: new BigNumber(3), available: new BigNumber(3) }],
    isLoading: false,
    isError: false,
  },
  manualBorrowEnabled: true,
};

describe("projectEarnTablesState", () => {
  it("数据齐 ⇒ ready，tables 与 view 同一份投影", () => {
    const state = projectEarnTablesState(base);
    expect(state.view.kind).toBe("ready");
    expect(state.tables?.supply.rows.map((row) => row.asset)).toEqual(["HYPE", "USDC"]);
  });

  it("reserves 未到 ⇒ loading", () => {
    const state = projectEarnTablesState({
      ...base,
      reserves: { data: undefined, isError: false },
    });
    expect(state).toEqual({ tables: undefined, view: { kind: "loading" } });
  });

  it("spot metadata 加载中 ⇒ loading", () => {
    const state = projectEarnTablesState({
      ...base,
      tokens: { data: [], isLoading: true, isError: false },
    });
    expect(state.view).toEqual({ kind: "loading" });
  });

  it("已登录且账户模式未到 ⇒ loading；访客不等账户模式", () => {
    const pendingMode = { data: undefined, isError: false };
    expect(projectEarnTablesState({ ...base, accountMode: pendingMode }).view).toEqual({
      kind: "loading",
    });
    expect(
      projectEarnTablesState({
        ...base,
        address: undefined,
        account: undefined,
        accountMode: pendingMode,
      }).view.kind,
    ).toBe("ready");
  });

  it("Spot 余额加载中 / 失败不阻塞表格，按 unknown 进投影（行内 Supply fail closed）", () => {
    for (const status of [
      { isLoading: true, isError: false },
      { isLoading: false, isError: true },
    ]) {
      const state = projectEarnTablesState({
        ...base,
        spotBalances: { ...base.spotBalances, ...status },
      });
      expect(state.view.kind).toBe("ready");
      const hype = state.tables?.supply.rows.find((row) => row.token === HYPE);
      expect(hype?.actions.supply).toEqual({ enabled: false, reason: "noSpotAvailable" });
    }
  });

  it("查询失败 ⇒ error（无诊断）；投影仍成功时 tables 照常给出", () => {
    const state = projectEarnTablesState({
      ...base,
      accountMode: { data: "default", isError: true },
    });
    expect(state.view).toEqual({ kind: "error", diagnostic: undefined });
    expect(state.tables).toBeDefined();
  });

  it("reserves 查询失败且无数据 ⇒ error，tables unknown", () => {
    const state = projectEarnTablesState({ ...base, reserves: { data: undefined, isError: true } });
    expect(state).toEqual({ tables: undefined, view: { kind: "error", diagnostic: undefined } });
  });

  it("缺 token metadata ⇒ error 带诊断，不抛到渲染层", () => {
    const state = projectEarnTablesState({
      ...base,
      tokens: { data: tokens.slice(0, 1), isLoading: false, isError: false },
    });
    expect(state.tables).toBeUndefined();
    expect(state.view.kind).toBe("error");
    if (state.view.kind !== "error") return;
    expect(state.view.diagnostic?.message).toBe(
      `Missing spot token metadata for lending reserve ${HYPE}`,
    );
  });
});
