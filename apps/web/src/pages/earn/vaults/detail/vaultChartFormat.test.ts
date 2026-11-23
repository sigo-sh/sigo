import { describe, expect, it } from "vitest";

import {
  formatVaultAxisValue,
  formatVaultChartTooltip,
  getVaultChartAxis,
} from "./vaultChartFormat";

describe("getVaultChartAxis", () => {
  it("跨零约四个nice整数刻度，包含零点且覆盖端点", () => {
    expect(getVaultChartAxis(["-1.8", "3.6"])).toEqual({
      ticks: ["-2", "0", "2", "4"],
      domain: ["-2", "4"],
    });
  });
  it("零和非零平线有合理坐标域与多个刻度", () => {
    expect(getVaultChartAxis(["0", "0"])).toEqual({
      ticks: ["0", "1", "2", "3"],
      domain: ["0", "3"],
    });
    expect(getVaultChartAxis(["10", "10"])).toEqual({
      ticks: ["9", "10", "11", "12"],
      domain: ["9", "12"],
    });
  });
  it("小数跨度不产生重复整数标签；空序列仍有坐标域", () => {
    const { ticks, domain } = getVaultChartAxis(["0.1", "0.3"]);
    expect(ticks).toEqual(["0", "1", "2", "3"]);
    expect(domain).toEqual(["0", "3"]);
    expect(getVaultChartAxis([]).domain).toEqual(["0", "3"]);
  });
  it("HighVoltage 30D 的真实端点按官方整数绘制和 adaptive 四刻度对齐", () => {
    expect(getVaultChartAxis(["-0.508212", "6.161201"])).toEqual({
      ticks: ["-3", "0", "3", "6"],
      domain: ["-3", "6"],
    });
    expect(getVaultChartAxis(["-1.8", "7"])).toEqual({
      ticks: ["-4", "0", "4", "8"],
      domain: ["-4", "8"],
    });
  });
  it("负半与正半按官方 toFixed 向远离零取整，正负平线仍有四个刻度", () => {
    expect(getVaultChartAxis(["-0.5", "-0.5"])).toEqual({
      ticks: ["-2", "-1", "0", "1"],
      domain: ["-2", "1"],
    });
    expect(getVaultChartAxis(["0.5", "0.5"])).toEqual({
      ticks: ["0", "1", "2", "3"],
      domain: ["0", "3"],
    });
  });
  it("大额单位跨度不经 number 丢失 tick 金额", () => {
    expect(getVaultChartAxis(["9007199254740993", "9007199254740995"])).toEqual({
      ticks: ["9007199254740993", "9007199254740994", "9007199254740995", "9007199254740996"],
      domain: ["9007199254740993", "9007199254740996"],
    });
  });
});

describe("formatVaultAxisValue", () => {
  it.each([
    ["1234567890", "1,234,567,890"],
    ["-1234.6", "-1,235"],
    ["-0.1", "0"],
  ])("%s 不带美元或缩写", (value, expected) => {
    expect(formatVaultAxisValue(value)).toBe(expected);
  });
});

describe("formatVaultChartTooltip", () => {
  const timestamp = new Date(2026, 9, 3, 12).getTime();
  it.each([
    ["-1.6", "$-2"],
    ["0.3", "$0"],
    ["1234.5", "$1,235"],
  ])("%s 日期到日、整数美元且负号在美元后", (value, expected) => {
    expect(formatVaultChartTooltip({ timestamp, value }, "en-US")).toBe(`2026 Oct 3: ${expected}`);
  });
  it("月份按locale显示", () => {
    expect(formatVaultChartTooltip({ timestamp, value: "0" }, "zh-CN")).toBe("2026 10月 3: $0");
  });
});
