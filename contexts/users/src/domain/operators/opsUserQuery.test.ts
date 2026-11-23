import { describe, expect, it } from "vitest";

import { opsUserQueryOf } from "./opsUserQuery";

describe("运营台按查询词找用户", () => {
  it("地址 / userId / 用户名（可带 @）各自识别并小写", () => {
    expect(opsUserQueryOf("0xAbCdEf0000000000000000000000000000000001")).toEqual({
      by: "address",
      value: "0xabcdef0000000000000000000000000000000001",
    });
    expect(opsUserQueryOf("6F1C2A3B-0000-4000-8000-000000000001")).toEqual({
      by: "userId",
      value: "6f1c2a3b-0000-4000-8000-000000000001",
    });
    expect(opsUserQueryOf("@Alice")).toEqual({ by: "username", value: "alice" });
  });

  it("不是合法用户名形状的词（ULID、群键、带下划线的 ID）不当用户查（review A6）", () => {
    expect(opsUserQueryOf("01KS1G1A0000000000000000001")).toBeNull();
    expect(opsUserQueryOf("asset:BTC")).toBeNull();
    expect(opsUserQueryOf("rpt_01KB")).toBeNull();
  });
});
