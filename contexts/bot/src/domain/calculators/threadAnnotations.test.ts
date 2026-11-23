import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ThreadReplyRecord } from "../entities/threadReply";
import { attachReactions, attachReplyRefs } from "./threadAnnotations";

function message(id: string, metadata?: Record<string, unknown>): UIMessage {
  return {
    id,
    role: "user",
    parts: [{ type: "text", text: id }],
    ...(metadata === undefined ? {} : { metadata }),
  };
}

const reply: ThreadReplyRecord = {
  messageId: "u1",
  replyToMessageId: "a1",
  author: "bot",
  excerpt: "vault APR is 12%",
  nonce: "n-1",
  createdAt: "2026-11-21T00:00:00.000Z",
};

describe("attachReplyRefs", () => {
  it("有记录挂 metadata.replyTo、保留其余 metadata；伪造的同名键剥掉；无记录无键原样", () => {
    const plain = message("a1");
    const [withReply, forged, untouched] = attachReplyRefs(
      [message("u1", { attachments: [] }), message("u2", { replyTo: { id: "x" } }), plain],
      new Map([["u1", reply]]),
    );
    expect(withReply?.metadata).toEqual({
      attachments: [],
      replyTo: { id: "a1", author: "bot", excerpt: "vault APR is 12%" },
    });
    expect(forged?.metadata).toEqual({});
    expect(untouched).toBe(plain);
  });
});

describe("attachReactions", () => {
  it("有记录挂聚合（count 1、mine）；空记录剥掉伪造键；无记录无键原样", () => {
    const plain = message("a1");
    const [reacted, stripped, untouched] = attachReactions(
      [message("r1", { run: null }), message("u1", { reactions: [{ emoji: "👍" }] }), plain],
      new Map([["r1", ["👍", "❤️"]]]),
    );
    expect(reacted?.metadata).toEqual({
      run: null,
      reactions: [
        { emoji: "👍", count: 1, mine: true },
        { emoji: "❤️", count: 1, mine: true },
      ],
    });
    expect(stripped?.metadata).toEqual({});
    expect(untouched).toBe(plain);
  });
});
