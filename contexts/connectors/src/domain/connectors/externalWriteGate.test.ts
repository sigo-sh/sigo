import { describe, expect, it } from "vitest";

import {
  externalWriteGate,
  type ExternalWriteGateInput,
  type OwnWriteAutoInput,
} from "./externalWriteGate";

const BASE: ExternalWriteGateInput = {
  level: "write",
  writeMode: "ask",
  connectionStatus: "active",
  scopesCovered: true,
  writeClass: "own",
};

describe("externalWriteGate（ADR-0290 §5 前三条）", () => {
  it.each<[string, Partial<ExternalWriteGateInput>, ReturnType<typeof externalWriteGate>]>([
    // 1. 授予不是 write / 连接不可用 → deny（兜底）
    ["授予 read", { level: "read" }, { decision: "deny", reason: "not_granted" }],
    ["授予 off", { level: "off" }, { decision: "deny", reason: "not_granted" }],
    [
      "授予 read 也压过发出",
      { level: "read", writeClass: "send" },
      { decision: "deny", reason: "not_granted" },
    ],
    [
      "连接待重新授权",
      { connectionStatus: "needs_reauth" },
      { decision: "deny", reason: "connection_unavailable" },
    ],
    [
      "连接已断开",
      { connectionStatus: "disconnected" },
      { decision: "deny", reason: "connection_unavailable" },
    ],
    ["写 scope 被收回", { scopesCovered: false }, { decision: "deny", reason: "needs_scope" }],
    // 2. 发出永远逐次确认
    [
      "发出 · ask",
      { writeClass: "send" },
      { decision: "needs_approval", reasonCodes: ["external_send"] },
    ],
    [
      "发出 · auto_own 也不放行",
      { writeClass: "send", writeMode: "auto_own" },
      { decision: "needs_approval", reasonCodes: ["external_send"] },
    ],
    // 3. 自有写 + ask
    ["自有写 · ask", {}, { decision: "needs_approval", reasonCodes: ["own_write_confirmation"] }],
    // auto_own 但没给第 4 条的输入（批准那一刻重跑闸）：按不能自动
    [
      "自有写 · auto_own 缺第 4 条输入",
      { writeMode: "auto_own" },
      { decision: "needs_approval", reasonCodes: ["own_write_confirmation"] },
    ],
    [
      "发出 · auto_own + 干净的第 4 条输入也不放行",
      { writeClass: "send", writeMode: "auto_own", auto: CLEAN },
      { decision: "needs_approval", reasonCodes: ["external_send"] },
    ],
    [
      "自有写 · ask + 干净的第 4 条输入仍逐次确认",
      { auto: CLEAN },
      { decision: "needs_approval", reasonCodes: ["own_write_confirmation"] },
    ],
  ])("%s", (_name, patch, expected) => {
    expect(externalWriteGate({ ...BASE, ...patch })).toEqual(expected);
  });
});

const CLEAN: OwnWriteAutoInput = {
  presetModel: true,
  dailyAutoWrites: 0,
  dailyCap: 100,
  ownSpace: true,
  tainted: false,
  taintedAuto: "never",
  inert: false,
  taintedRunAutoWrites: 0,
  taintedRunCap: 10,
};

describe("externalWriteGate 第 4 条（ADR-0292 §6：自有写 auto_own）", () => {
  it.each<[string, Partial<OwnWriteAutoInput>, ReturnType<typeof externalWriteGate>]>([
    // 未污染：tool 类型 / 惰性 / 污染上限都不看
    ["未污染 · never 型 · 内容不惰性 → 自动", {}, { decision: "allow" }],
    [
      "非 preset 模型",
      { presetModel: false },
      { decision: "needs_approval", reasonCodes: ["custom_endpoint"] },
    ],
    [
      "当日自动写到上限（等于即挡）",
      { dailyAutoWrites: 100 },
      { decision: "needs_approval", reasonCodes: ["own_write_daily_cap"] },
    ],
    ["当日差一次到上限 → 自动", { dailyAutoWrites: 99 }, { decision: "allow" }],
    [
      "写进别人可能看得到的地方（非主日历）",
      { ownSpace: false },
      { decision: "needs_approval", reasonCodes: ["own_write_shared_target"] },
    ],
    // 污染：三条全过才自动
    [
      "污染 · additive · 惰性 · 未满 → 自动",
      { tainted: true, taintedAuto: "additive", inert: true, taintedRunAutoWrites: 9 },
      { decision: "allow" },
    ],
    [
      "污染 · never 型",
      { tainted: true, taintedAuto: "never", inert: true },
      { decision: "needs_approval", reasonCodes: ["tainted_context"] },
    ],
    [
      "污染 · 内容不惰性",
      { tainted: true, taintedAuto: "additive", inert: false },
      { decision: "needs_approval", reasonCodes: ["tainted_payload"] },
    ],
    [
      "污染 · 本 Run 自动写满 10 次",
      { tainted: true, taintedAuto: "additive", inert: true, taintedRunAutoWrites: 10 },
      { decision: "needs_approval", reasonCodes: ["tainted_run_cap"] },
    ],
    [
      "多条同时成立：理由码全列",
      {
        presetModel: false,
        dailyAutoWrites: 100,
        ownSpace: false,
        tainted: true,
        taintedAuto: "never",
        inert: false,
        taintedRunAutoWrites: 10,
      },
      {
        decision: "needs_approval",
        reasonCodes: [
          "custom_endpoint",
          "own_write_daily_cap",
          "own_write_shared_target",
          "tainted_context",
          "tainted_payload",
          "tainted_run_cap",
        ],
      },
    ],
  ])("%s", (_name, patch, expected) => {
    expect(
      externalWriteGate({ ...BASE, writeMode: "auto_own", auto: { ...CLEAN, ...patch } }),
    ).toEqual(expected);
  });

  it("前三条仍先判：授予降级 / 连接失效时 auto_own 也 deny", () => {
    expect(
      externalWriteGate({ ...BASE, writeMode: "auto_own", level: "read", auto: CLEAN }),
    ).toEqual({ decision: "deny", reason: "not_granted" });
  });
});

describe("externalWriteGate 第 4 条：带云电脑产物附件（ADR-0300 §5）", () => {
  const auto = (overrides: Partial<OwnWriteAutoInput>) =>
    externalWriteGate({ ...BASE, writeMode: "auto_own", auto: { ...CLEAN, ...overrides } });

  it("没污染也转人审（tainted_payload）；不带附件照常放行", () => {
    expect(auto({})).toEqual({ decision: "allow" });
    expect(auto({ attachments: true })).toEqual({
      decision: "needs_approval",
      reasonCodes: ["tainted_payload"],
    });
  });

  it("污染 + 追加型 + 惰性也挡住：附件内容判不了是否惰性", () => {
    expect(auto({ tainted: true, taintedAuto: "additive", inert: true })).toEqual({
      decision: "allow",
    });
    expect(
      auto({ tainted: true, taintedAuto: "additive", inert: true, attachments: true }),
    ).toEqual({
      decision: "needs_approval",
      reasonCodes: ["tainted_payload"],
    });
  });
});
