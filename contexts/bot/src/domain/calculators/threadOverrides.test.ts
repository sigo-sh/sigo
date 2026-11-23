// 线程消息编辑 / 撤回投影（SIG-256）：编辑替换正文、撤回清空并挂墓碑、模型上下文整条丢撤回消息；
// 只有所有者自己的 user 消息可编辑。
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { TELEGRAM_UNTRUSTED_BLOCK_HEADER } from "../channel/telegramInbound";
import type { ThreadOverrideRecord } from "../entities/threadOverride";
import {
  attachThreadOverrides,
  historyWithThreadOverrides,
  isThreadOwnerMessage,
} from "./threadOverrides";

function message(
  role: UIMessage["role"],
  text: string,
  options: { readonly id?: string; readonly metadata?: Record<string, unknown> } = {},
): UIMessage {
  return {
    id: options.id ?? "m1",
    role,
    parts: [{ type: "text", text }],
    ...(options.metadata === undefined ? {} : { metadata: options.metadata }),
  };
}

const edited = (body: string): ThreadOverrideRecord => ({
  messageId: "m1",
  body,
  editedAt: "2026-11-22T00:00:00.000Z",
  removedAt: null,
});

const removed = (): ThreadOverrideRecord => ({
  messageId: "m1",
  body: null,
  editedAt: null,
  removedAt: "2026-11-22T00:00:00.000Z",
});

describe("isThreadOwnerMessage", () => {
  it("只认所有者自己发的 user 消息；bot 产出 / Routine / 后台命令都不算", () => {
    expect(isThreadOwnerMessage(message("user", "hi"))).toBe(true);
    expect(isThreadOwnerMessage(message("assistant", "hello"))).toBe(false);
    expect(isThreadOwnerMessage(message("user", "hi", { metadata: { source: "routine" } }))).toBe(
      false,
    );
    expect(
      isThreadOwnerMessage(message("user", "hi", { metadata: { source: "desktop_command" } })),
    ).toBe(false);
    // 投影进 metadata 的入口标记不影响归属（Telegram 进来的仍是所有者本人）
    expect(isThreadOwnerMessage(message("user", "hi", { metadata: { entry: "telegram" } }))).toBe(
      true,
    );
  });
});

describe("attachThreadOverrides · 线程回读", () => {
  it("编辑替换正文并挂 editedAt；撤回清空 parts 并挂 removed=author（墓碑）", () => {
    const [edit] = attachThreadOverrides(
      [message("user", "old")],
      new Map([["m1", edited("new")]]),
    );
    expect(edit).toMatchObject({
      parts: [{ type: "text", text: "new" }],
      metadata: { editedAt: "2026-11-22T00:00:00.000Z" },
    });

    const [gone] = attachThreadOverrides([message("user", "secret")], new Map([["m1", removed()]]));
    expect(gone).toMatchObject({ parts: [], metadata: { removed: "author" } });
  });

  it("剥掉客户端伪造的覆写键；没有覆写且没有伪造键 → 原对象", () => {
    const original = message("user", "hi");
    expect(attachThreadOverrides([original], new Map())[0]).toBe(original);
    const forged = message("user", "hi", { metadata: { editedAt: "x", removed: "author" } });
    expect(attachThreadOverrides([forged], new Map())[0]?.metadata).toEqual({});
  });

  it("Telegram 转发的第三方数据块保持原位，只替换所有者自己那段文字", () => {
    const untrusted = `${TELEGRAM_UNTRUSTED_BLOCK_HEADER}\nthird-party`;
    const source: UIMessage = {
      id: "m1",
      role: "user",
      parts: [
        { type: "text", text: "mine" },
        { type: "text", text: untrusted },
      ],
    };
    const [view] = attachThreadOverrides([source], new Map([["m1", edited("edited mine")]]));
    expect(view?.parts).toEqual([
      { type: "text", text: "edited mine" },
      { type: "text", text: untrusted },
    ]);
  });
});

describe("historyWithThreadOverrides · 模型上下文", () => {
  it("编辑用新正文；撤回的消息整条不出现；没有覆写 → null", () => {
    const messages = [
      message("user", "old", { id: "m1" }),
      message("assistant", "reply", { id: "m2" }),
      message("user", "secret", { id: "m3" }),
    ];
    const history = historyWithThreadOverrides(
      messages,
      new Map([
        ["m1", edited("new")],
        ["m3", { ...removed(), messageId: "m3" }],
      ]),
    );
    expect(history?.map((item) => item.id)).toEqual(["m1", "m2"]);
    expect(history?.[0]?.parts).toEqual([{ type: "text", text: "new" }]);
    expect(historyWithThreadOverrides(messages, new Map())).toBeNull();
  });
});
