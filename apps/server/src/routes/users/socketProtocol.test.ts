import { describe, expect, it } from "vitest";

import { closeReplyCode } from "./socketProtocol";

// webSocketClose 回关闭帧时，对端码原样传给 ws.close() 会在保留码上抛错（1005 / 1006 / 1015 等）。
describe("closeReplyCode", () => {
  it.each([1000, 3000, 4401, 4999])("可回的码原样回：%i", (code) => {
    expect(closeReplyCode(code)).toBe(code);
  });

  it.each([1001, 1005, 1006, 1011, 1015, 2999, 5000, 0])("其余一律回 1000：%i", (code) => {
    expect(closeReplyCode(code)).toBe(1000);
  });
});
