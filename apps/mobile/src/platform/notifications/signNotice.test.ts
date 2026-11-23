import { describe, expect, it } from "vitest";

import { readSignNotice } from "./notificationPayload";

const REQUEST = "8b0b7c38-0a39-4c55-9d7b-1d6c5c0ab001";

describe("readSignNotice（手机待签请求推送）", () => {
  it("只投影不透明 ID", () => {
    expect(
      readSignNotice({
        v: 1,
        kind: "sign",
        u: "user_1",
        requestId: REQUEST,
        intentId: `sign:${REQUEST}`,
        payload: { x: 1 },
      }),
    ).toEqual({ notificationId: `sign:${REQUEST}`, userId: "user_1", requestId: REQUEST });
  });

  it("别的种类 / 形状不对一律不认", () => {
    expect(readSignNotice({ v: 1, kind: "bot", u: "user_1", intentId: "x" })).toBeNull();
    expect(
      readSignNotice({ v: 1, kind: "sign", u: "user_1", requestId: "nope", intentId: "x" }),
    ).toBeNull();
    expect(readSignNotice(null)).toBeNull();
  });
});
