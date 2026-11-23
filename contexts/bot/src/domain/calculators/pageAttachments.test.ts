import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { historyWithPageAttachments } from "./pageAttachments";

function user(id: string, text: string, metadata?: unknown): UIMessage {
  return {
    id,
    role: "user",
    parts: [{ type: "text", text }],
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

const assistant: UIMessage = {
  id: "a1",
  role: "assistant",
  parts: [{ type: "text", text: "ok" }],
};

describe("historyWithPageAttachments", () => {
  it("没有任何带附件的消息 → null（不替换 Think 的默认转换）", () => {
    expect(historyWithPageAttachments([user("u1", "hi"), assistant])).toBeNull();
  });

  it("历史上每条带附件的 user 消息各自在正文后多一段独立 text part，正文 part 原样保留", () => {
    const first = user("u1", "看看这个", { attachments: [{ kind: "coin", coin: "BTC" }] });
    const second = user("u2", "这单呢", {
      attachments: [{ kind: "order", coin: "ETH", oid: 42 }],
    });
    const history = historyWithPageAttachments([first, assistant, user("u3", "plain"), second]);
    expect(history?.map((message) => message.parts.length)).toEqual([2, 1, 1, 2]);
    const [own1, own2] = [history?.[0]?.parts[1], history?.[3]?.parts[1]];
    expect(history?.[0]?.parts[0]).toEqual({ type: "text", text: "看看这个" });
    expect(own1).toMatchObject({ type: "text" });
    expect(JSON.stringify(own1)).toContain("BTC");
    expect(JSON.stringify(own1)).not.toContain("ETH");
    expect(JSON.stringify(own2)).toContain("ETH, oid 42");
    expect(JSON.stringify(own2)).toContain("this message");
  });

  it("不改写入参（存储的正文不含附件文本）", () => {
    const stored = user("u1", "hi", { attachments: [{ kind: "coin", coin: "BTC" }] });
    historyWithPageAttachments([stored]);
    expect(stored.parts).toEqual([{ type: "text", text: "hi" }]);
  });

  it("assistant 消息上的同名 metadata 不渲染（附件只属于用户发言）", () => {
    const odd = { ...assistant, metadata: { attachments: [{ kind: "coin", coin: "BTC" }] } };
    expect(historyWithPageAttachments([odd])).toBeNull();
  });
});
