import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { DESKTOP_CONFIRMATION_STATES } from "../../tools/desktop/desktopCards";
import { desktopCardKey, desktopCardsOf } from "./desktopView";

const target = { kind: "desktop", nodeId: "n1", name: "MacBook Pro" } as const;

function message(part: Record<string, unknown>): UIMessage {
  return {
    id: "m1",
    role: "assistant",
    parts: [{ type: "tool-desktop__browser_read", toolCallId: "c1", ...part } as never],
  } as UIMessage;
}

function browserCard() {
  return {
    kind: "desktop.browser",
    url: "https://example.com/a",
    title: "A page",
    tabId: "3",
    capturedAt: "2026-11-10T00:00:00.000Z",
    executionTarget: target,
  };
}

function confirmationCard(state: string) {
  return {
    kind: "desktop.confirmation",
    state,
    by: state === "allowed" ? "phone" : null,
    action: "desktop__browser_read",
    executionTarget: target,
  };
}

describe("桌面节点卡的线程读模型（SIGLA-2246，规格 §4.3 / §7）", () => {
  it("成功：网页卡带展示字段与执行端；正文不进卡", () => {
    const cards = desktopCardsOf(
      message({ state: "output-available", output: { cards: [browserCard()] } }),
    );
    expect(cards).toEqual([
      {
        kind: "browser",
        toolCallId: "c1",
        card: {
          kind: "desktop.browser",
          url: "https://example.com/a",
          title: "A page",
          tabId: "3",
          capturedAt: "2026-11-10T00:00:00.000Z",
          executionTarget: target,
        },
      },
    ]);
  });

  it("文件卡（SIGLA-2254 / 2257）：写卡带大小与是否覆盖，复制卡带云电脑路径；形状不对不出卡", () => {
    const file = {
      kind: "desktop.file",
      op: "write",
      path: "/Users/a/notes.md",
      sizeBytes: 12,
      overwrote: false,
      executionTarget: target,
    };
    const copy = {
      kind: "desktop.file",
      op: "copy",
      path: "/Users/a/trades.csv",
      computerPath: "/workspace/uploads/trades.csv",
      sizeBytes: 2_048,
      executionTarget: target,
    };
    const parts = [
      {
        type: "tool-desktop__write_file",
        toolCallId: "w1",
        state: "output-available",
        output: { cards: [file] },
      },
      {
        type: "tool-desktop__copy_to_computer",
        toolCallId: "p1",
        state: "output-available",
        output: { cards: [copy] },
      },
      {
        type: "tool-desktop__read_file",
        toolCallId: "r1",
        state: "output-available",
        output: { cards: [{ ...file, op: "read", lines: { from: 1, count: -1, total: 3 } }] },
      },
    ];
    const cards = desktopCardsOf({ id: "m", role: "assistant", parts } as unknown as UIMessage);
    expect(cards).toEqual([
      { kind: "file", toolCallId: "w1", card: file },
      { kind: "file", toolCallId: "p1", card: copy },
    ]);
    expect(desktopCardKey(cards[0]!)).toBe("desktop.file:w1");
  });

  it("确认状态卡 6 态都能从帧 / 结果解出（等待态来自展示帧）", () => {
    // 等待态：tool part 还没有 output，状态来自 `sigla_desktop_confirmation`
    const pending = desktopCardsOf(message({ state: "input-available", input: {} }), {
      c1: { state: "pending", by: null, nodeId: "n1", nodeName: "MacBook Pro" },
    });
    expect(pending).toMatchObject([
      { kind: "confirmation", live: true, card: { state: "pending", executionTarget: target } },
    ]);

    for (const state of DESKTOP_CONFIRMATION_STATES) {
      const cards = desktopCardsOf(
        message({ state: "output-available", output: { cards: [confirmationCard(state)] } }),
      );
      expect(cards, state).toMatchObject([{ kind: "confirmation", live: false, card: { state } }]);
    }
  });

  it("手机批准带手机名：结果里的「已允许」卡与等待中的展示帧都解出 byName；坏类型不出卡（SIGLA-2253）", () => {
    const [done] = desktopCardsOf(
      message({
        state: "output-available",
        output: {
          cards: [browserCard(), { ...confirmationCard("allowed"), byName: "Pixel 9" }],
        },
      }),
    ).slice(1);
    expect(done).toMatchObject({ kind: "confirmation", card: { by: "phone", byName: "Pixel 9" } });
    const [live] = desktopCardsOf(message({ state: "input-available" }), {
      c1: {
        state: "allowed",
        by: "phone",
        byName: "Pixel 9",
        nodeId: "n1",
        nodeName: "MacBook Pro",
      },
    });
    expect(live).toMatchObject({ live: true, card: { byName: "Pixel 9" } });
    expect(
      desktopCardsOf(
        message({
          state: "output-available",
          output: { cards: [{ ...confirmationCard("allowed"), byName: 7 }] },
        }),
      ),
    ).toEqual([]);
  });

  it("拒绝 / 超时 / 你不在电脑前：tool 结果缺卡时按错误码合成终态卡", () => {
    for (const [error, state] of [
      ["confirmation_denied", "denied"],
      ["confirmation_timeout", "timeout"],
      ["user_away", "user_away"],
    ] as const) {
      const cards = desktopCardsOf(
        message({
          state: "output-available",
          output: { error, message: "x", executionTarget: target, cards: [] },
        }),
      );
      expect(cards, error).toMatchObject([{ kind: "confirmation", card: { state } }]);
    }
  });

  it("出卡类错误码出错误卡（带名字与最后在线）；靠模型的码不出卡", () => {
    const offline = desktopCardsOf(
      message({
        state: "output-available",
        output: {
          error: "desktop_offline",
          message: "x",
          name: "MacBook Pro",
          lastSeenAt: "2026-11-09T00:00:00.000Z",
        },
      }),
    );
    expect(offline).toEqual([
      {
        kind: "error",
        toolCallId: "c1",
        code: "desktop_offline",
        name: "MacBook Pro",
        lastSeenAt: "2026-11-09T00:00:00.000Z",
      },
    ]);
    expect(
      desktopCardsOf(
        message({ state: "output-available", output: { error: "node_ambiguous", message: "x" } }),
      ),
    ).toEqual([]);
    expect(
      desktopCardsOf(
        message({
          state: "output-available",
          output: { error: "blocked_finance_site", message: "x" },
        }),
      ),
    ).toMatchObject([{ kind: "error", code: "blocked_finance_site" }]);
  });

  it("形状不对 / 未知 kind 不出卡；卡键按 tool part 唯一", () => {
    expect(
      desktopCardsOf(
        message({ state: "output-available", output: { cards: [{ kind: "desktop.browser" }] } }),
      ),
    ).toEqual([]);
    expect(
      desktopCardsOf(message({ state: "output-available", output: { cards: [{ kind: "nope" }] } })),
    ).toEqual([]);
    const [card] = desktopCardsOf(
      message({ state: "output-available", output: { cards: [browserCard()] } }),
    );
    expect(desktopCardKey(card!)).toBe("desktop.browser:c1");
  });
});
