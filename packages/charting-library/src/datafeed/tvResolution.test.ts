import { describe, expect, it } from "vitest";

import {
  isTradingViewResolution,
  TV_SUPPORTED_RESOLUTIONS,
  tvResolutionToHlInterval,
} from "./tvResolution";

describe("TradingView candle resolution", () => {
  describe("tvResolutionToHlInterval", () => {
    it.each([
      ["1", "1m"],
      ["3", "3m"],
      ["5", "5m"],
      ["15", "15m"],
      ["30", "30m"],
      ["60", "1h"],
      ["120", "2h"],
      ["240", "4h"],
      ["480", "8h"],
      ["720", "12h"],
      ["1D", "1d"],
      ["3D", "3d"],
      ["1W", "1w"],
      ["1M", "1M"],
    ] as const)("%s → %s", (tv, expected) => {
      expect(tvResolutionToHlInterval(tv)).toBe(expected);
    });

    it("未知 TV resolution 抛 RangeError", () => {
      expect(() => tvResolutionToHlInterval("2")).toThrow(RangeError);
      expect(() => tvResolutionToHlInterval("xyz")).toThrow(RangeError);
      expect(() => tvResolutionToHlInterval("")).toThrow(RangeError);
    });
  });

  describe("isTradingViewResolution", () => {
    it("接受所有 TV_SUPPORTED_RESOLUTIONS", () => {
      TV_SUPPORTED_RESOLUTIONS.forEach((res) => {
        expect(isTradingViewResolution(res)).toBe(true);
      });
    });

    it("拒绝非法输入", () => {
      expect(isTradingViewResolution("2D")).toBe(false);
      expect(isTradingViewResolution(undefined)).toBe(false);
    });
  });
});
