import { describe, expect, it } from "vitest";

import {
  directConversationIdOf,
  directPairOf,
  directPeerOf,
  isDirectConversationId,
} from "./directConversation";

const A = "0b7e4a52-7a1c-4f3e-9b1e-2d6c8f1a0001";
const B = "f3c2d9e1-1111-4a2b-8c3d-4e5f6a7b0002";

describe("directConversationIdOf", () => {
  it("与发起方向无关，形如 dm_ + 52 位 base32", async () => {
    const ab = await directConversationIdOf(A, B);
    expect(ab).toBe(await directConversationIdOf(B, A));
    expect(isDirectConversationId(ab)).toBe(true);
  });

  it("不同的一对得到不同的 ID；同一人不能和自己开会话", async () => {
    expect(await directConversationIdOf(A, B)).not.toBe(await directConversationIdOf(A, A + "x"));
    await expect(directConversationIdOf(A, A)).rejects.toThrow();
  });
});

describe("directPairOf / directPeerOf", () => {
  it("按字节序排好 lo / hi，并能取对方", () => {
    const pair = directPairOf(B, A);
    expect(pair).toEqual({ lo: A, hi: B });
    expect(directPeerOf(pair, A)).toBe(B);
    expect(() => directPeerOf(pair, "someone")).toThrow();
  });
});
