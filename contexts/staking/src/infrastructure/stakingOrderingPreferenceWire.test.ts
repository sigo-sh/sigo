import { describe, expect, it } from "vitest";

import {
  parseStakingOrderingPreference,
  serializeStakingOrderingPreference,
} from "./stakingOrderingPreferenceWire";

const DEFAULTS = {
  validator: { key: "status", direction: "asc" },
  reward: { key: "time", direction: "desc" },
  action: { key: "time", direction: "desc" },
} as const;

describe("staking ordering preference wire", () => {
  it("用 Sigla version 序列化并可原样解析回三张表的 ordering", () => {
    const serialized = serializeStakingOrderingPreference({
      validator: { key: "stake", direction: "asc" },
      reward: { key: "amount", direction: "asc" },
      action: { key: "validator", direction: "desc" },
    });

    expect(serialized).toBe(
      '{"version":1,"validator":{"key":"stake","direction":"asc"},"reward":{"key":"amount","direction":"asc"},"action":{"key":"validator","direction":"desc"}}',
    );
    expect(parseStakingOrderingPreference(serialized)).toEqual({
      validator: { key: "stake", direction: "asc" },
      reward: { key: "amount", direction: "asc" },
      action: { key: "validator", direction: "desc" },
    });
  });

  it.each([
    ["缺失", null],
    ["损坏 JSON", "{"],
    ["非对象", "1"],
    ["旧版本", '{"version":0,"validator":{"key":"stake","direction":"asc"}}'],
  ])("%s preference 整体回退三张表出厂默认", (_name, stored) => {
    expect(parseStakingOrderingPreference(stored)).toEqual(DEFAULTS);
  });

  it("单张表 key 未知时只那张表回退默认，不拖累另外两张", () => {
    const stored = JSON.stringify({
      version: 1,
      validator: { key: "unknown", direction: "asc" },
      reward: { key: "amount", direction: "asc" },
      action: { key: "validator", direction: "desc" },
    });

    expect(parseStakingOrderingPreference(stored)).toEqual({
      validator: DEFAULTS.validator,
      reward: { key: "amount", direction: "asc" },
      action: { key: "validator", direction: "desc" },
    });
  });

  it("单张表 direction 未知时只那张表回退默认", () => {
    const stored = JSON.stringify({
      version: 1,
      validator: { key: "stake", direction: "sideways" },
      reward: DEFAULTS.reward,
      action: DEFAULTS.action,
    });

    expect(parseStakingOrderingPreference(stored)).toEqual(DEFAULTS);
  });

  it("单张表子键缺失（非对象）时只那张表回退默认", () => {
    const stored = JSON.stringify({ version: 1, reward: { key: "amount", direction: "asc" } });

    expect(parseStakingOrderingPreference(stored)).toEqual({
      validator: DEFAULTS.validator,
      reward: { key: "amount", direction: "asc" },
      action: DEFAULTS.action,
    });
  });
});
