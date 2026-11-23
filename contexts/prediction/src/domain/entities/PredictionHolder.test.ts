/**
 * 主力单测（PRD R-G1）。核心那条是**反证式**的：组序打乱仍 join 对 —— 把实现改成吃数组位置，
 * 第一个用例必红（实测多 market 请求时组序既不按 market 交错、也不按请求序）。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { HoldersColumnsRef } from "../calculators/market/holdersColumns";
import {
  HOLDER_FETCH_LIMIT,
  HOLDER_ROWS_COLLAPSED,
  projectHolderColumns,
  projectPredictionHolder,
  type PredictionHolder,
  type PredictionHolderGroup,
} from "./PredictionHolder";

const ref: HoldersColumnsRef = {
  conditionId: "0xcond",
  columns: [
    { tokenId: "up", label: "Up", sideIndex: 0, isYesNo: false },
    { tokenId: "down", label: "Down", sideIndex: 1, isYesNo: false },
  ],
};

const holder = (wallet: string, shares: string): PredictionHolder =>
  projectPredictionHolder({
    proxyWallet: wallet,
    name: "",
    pseudonym: "",
    displayUsernamePublic: false,
    avatarUrl: null,
    shares: new BigNumber(shares),
  });

const group = (
  tokenId: string,
  ...holders: readonly PredictionHolder[]
): PredictionHolderGroup => ({
  tokenId,
  holders,
});

const wallets = (column: { readonly holders: readonly PredictionHolder[] }) =>
  column.holders.map((row) => row.proxyWallet);

describe("projectHolderColumns", () => {
  it("🔴 组序打乱仍按 `token` join 对（改成吃数组位置 ⇒ 本用例必红）", () => {
    const upFirst = projectHolderColumns(
      [group("up", holder("0xa", "10")), group("down", holder("0xb", "20"))],
      ref,
    );
    const downFirst = projectHolderColumns(
      [group("down", holder("0xb", "20")), group("up", holder("0xa", "10"))],
      ref,
    );

    expect(upFirst).toEqual(downFirst);
    expect(wallets(upFirst[0])).toEqual(["0xa"]);
    expect(wallets(upFirst[1])).toEqual(["0xb"]);
  });

  it("匹配不上的组丢弃（别的 market 的 token 落不进任何一列）", () => {
    const [up, down] = projectHolderColumns(
      [group("some-other-market-token", holder("0xz", "999")), group("up", holder("0xa", "10"))],
      ref,
    );

    expect(wallets(up)).toEqual(["0xa"]);
    expect(down.holders).toEqual([]);
  });

  it("只剩 1 组（结算后赢家赎回衰减的常态）⇒ 另一列 `holders: []`，列头照在", () => {
    const [up, down] = projectHolderColumns([group("down", holder("0xb", "20"))], ref);

    expect(down.holders).toHaveLength(1);
    expect(down).toMatchObject({ tokenId: "down", label: "Down", sideIndex: 1 });
    // 🔴 缺失的那列是「空列」而不是「少一个元素」——栅格不能塌。
    expect(up).toEqual({ tokenId: "up", label: "Up", sideIndex: 0, isYesNo: false, holders: [] });
  });

  it("顶层 `null`（ACL 已归一成 `[]`）⇒ 两列皆空，恒 2 列", () => {
    const columns = projectHolderColumns([], ref);

    expect(columns).toHaveLength(2);
    expect(columns.map((column) => column.holders)).toEqual([[], []]);
  });

  it("已降序输入 ⇒ **逐位保序**（服务端组内已严格降序，客户端不重排）", () => {
    const ordered = [holder("0xa", "1062123.994814"), holder("0xb", "1400"), holder("0xc", "81.3")];

    expect(wallets(projectHolderColumns([group("up", ...ordered)], ref)[0])).toEqual([
      "0xa",
      "0xb",
      "0xc",
    ]);
  });
});

describe("行数常量", () => {
  /**
   * 🔴 **替代原来那道红灯**：拉取量与渲染行数曾是同一个常量（「拉 8 印 10」立刻红）。拆成两个数以后
   * 只剩这一条挡着——折叠态印得比一发拉得多，多出来的行永远拿不到数据。
   *
   * 反证：把 `HOLDER_ROWS_COLLAPSED` 调到 51 ⇒ 本用例必红。
   */
  it("折叠行数 ≤ 一发拉取量", () => {
    expect(HOLDER_ROWS_COLLAPSED).toBeLessThanOrEqual(HOLDER_FETCH_LIMIT);
  });
});

describe("projectPredictionHolder", () => {
  it("`proxyWallet` 原样不小写（同 CommentAuthor 的既有口径）", () => {
    const row = holder("0xFED5D6ea3bEB9af6D48fC65D475aC1373c993f49", "1");

    expect(row.proxyWallet).toBe("0xFED5D6ea3bEB9af6D48fC65D475aC1373c993f49");
  });

  it("匿名行（dUP=false 且两者皆空，实测 61/61）落 `address` 档", () => {
    expect(holder("0xabc", "1").displayName).toEqual({ kind: "address", value: "0xabc" });
  });
});
