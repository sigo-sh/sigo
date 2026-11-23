import { describe, expect, it } from "vitest";

import {
  mergeTaintSources,
  parseTaintSources,
  TAINT_SOURCES_MAX,
  taintsContext,
  taintSourceDetails,
  type TaintSource,
} from "@sigla/agent-tooling";

const web: TaintSource = { kind: "web", ref: "coindesk.com" };
const gmail: TaintSource = {
  kind: "connector",
  connector: "gmail",
  connection: "work",
  ref: "alerts@x.com",
};
const unattributed: TaintSource = { kind: "unattributed", ref: "" };

describe("mergeTaintSources（ADR-0292 §1）", () => {
  it("按首次出现保序去重", () => {
    expect(mergeTaintSources([web, gmail], [web], [{ ...gmail }])).toEqual([web, gmail]);
  });

  it("有具体出处时去掉兜底项；只有兜底项时保留（缺失按污染算）", () => {
    expect(mergeTaintSources([unattributed], [web])).toEqual([web]);
    expect(mergeTaintSources([unattributed])).toEqual([unattributed]);
    expect(mergeTaintSources()).toEqual([]);
  });

  it("至多 TAINT_SOURCES_MAX 条", () => {
    const many = Array.from({ length: TAINT_SOURCES_MAX + 5 }, (_, i) => ({
      kind: "web" as const,
      ref: `d${String(i)}.com`,
    }));
    expect(mergeTaintSources(many)).toHaveLength(TAINT_SOURCES_MAX);
  });
});

describe("taintsContext", () => {
  it("端点来源只上卡、不带 tainted_context；其余任何一条都带", () => {
    expect(taintsContext([])).toBe(false);
    expect(taintsContext([{ kind: "custom_endpoint", ref: "custom" }])).toBe(false);
    expect(taintsContext([{ kind: "custom_endpoint", ref: "custom" }, web])).toBe(true);
    expect(taintsContext([unattributed])).toBe(true);
  });
});

describe("taintSourceDetails / parseTaintSources", () => {
  it("connector 展示名 · 连接 · 对象，空段略去；目录外 id 原样", () => {
    expect(taintSourceDetails(gmail)).toEqual(["gmail", "work", "alerts@x.com"]);
    expect(
      taintSourceDetails({ kind: "venue_text", connector: "hl", ref: "hl__get_markets" }),
    ).toEqual(["Hyperliquid", "hl__get_markets"]);
    expect(taintSourceDetails({ kind: "connector", connector: "constructor", ref: "" })).toEqual([
      "constructor",
    ]);
    expect(taintSourceDetails(unattributed)).toEqual([]);
  });

  it("线上读回：坏形状的项丢弃，非数组为空", () => {
    expect(parseTaintSources([web, { kind: "nope", ref: "x" }, "junk"])).toEqual([web]);
    expect(parseTaintSources(undefined)).toEqual([]);
  });
});
