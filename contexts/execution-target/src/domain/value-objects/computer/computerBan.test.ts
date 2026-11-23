import { describe, expect, it } from "vitest";

import {
  COMPUTER_BAN_DIRECTIONS,
  COMPUTER_BAN_REASONS,
  decodeComputerBanRecord,
} from "./computerBan";

describe("云电脑封禁记录（SIGLA-2207）", () => {
  it("理由码是封闭清单，方向只有封 / 解封", () => {
    expect([...COMPUTER_BAN_REASONS]).toEqual([
      "mining",
      "network_abuse",
      "resource_abuse",
      "other",
    ]);
    expect([...COMPUTER_BAN_DIRECTIONS]).toEqual(["ban", "unban"]);
  });

  it("合法记录解码；坏形状 / 未知理由码 → null（按没封处理）", () => {
    expect(decodeComputerBanRecord({ reason: "mining", at: "2026-11-08T09:40:00.000Z" })).toEqual({
      reason: "mining",
      at: "2026-11-08T09:40:00.000Z",
    });
    for (const body of [
      null,
      "mining",
      {},
      { reason: "spam", at: "2026-11-08T09:40:00.000Z" },
      { reason: "mining", at: 7 },
    ])
      expect(decodeComputerBanRecord(body)).toBeNull();
  });
});
