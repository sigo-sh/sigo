// ⌘K 的 Ask a bot 文案 / 请求投影（SIGLA-2111）：文本 / `@` / 地址三档与空态。
import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import { askBotCopyOf } from "./commandAsk";

const ADDRESS = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";

i18n.load("en-US", {});
i18n.activate("en-US");

describe("askBotCopyOf", () => {
  it("空态与 `@` 后为空不出现", () => {
    expect(askBotCopyOf({ kind: "empty" }, i18n, null)).toBeNull();
    expect(askBotCopyOf({ kind: "users", query: "   " }, i18n, null)).toBeNull();
  });

  it("普通文本：原话进草稿", () => {
    expect(askBotCopyOf({ kind: "text", query: "hy" }, i18n, null)).toMatchObject({
      request: { prompt: "hy" },
      title: "Ask a bot",
      secondary: "“hy”",
    });
  });

  it("`@` 只搜人：预填 Find traders like", () => {
    const copy = askBotCopyOf({ kind: "users", query: "hy" }, i18n, null);
    expect(copy?.request.prompt).toBe("Find traders like @hy");
    expect(copy?.secondary).toBe("Find traders like @hy");
  });

  it("完整地址：带交易员附件（有 userId 时一并带上）", () => {
    expect(askBotCopyOf({ kind: "address", address: ADDRESS }, i18n, "u1")).toMatchObject({
      request: {
        trader: { address: ADDRESS, userId: "u1" },
      },
      title: "Ask a bot about this trader",
      secondary: "“0x5117…ec09”",
    });
    expect(askBotCopyOf({ kind: "address", address: ADDRESS }, i18n, null)?.request.trader).toEqual(
      { address: ADDRESS },
    );
  });
});
