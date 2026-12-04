import { afterEach, describe, expect, test, vi } from "vitest";

import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { canvasOf, cellPoint, click, mouseAt, textareaOf } from "./testing/pointer.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
  vi.restoreAllMocks();
});

async function mountWith(text: string | string[]) {
  mounted = await mountForTest({ cols: 40, rows: 4 });
  for (const chunk of Array.isArray(text) ? text : [text]) await mounted.write(chunk);
  await nextFrame();
  return mounted;
}

/** Whether this cell is within the hovered link in the renderer overlay (underline is drawn by the renderer). */
function hasUnderline(m: Mounted, col: number, row: number) {
  const link = m.renderer.layer?.link;
  return !!link && link.row === row && col >= link.startCol && col <= link.endCol;
}

async function hover(m: Mounted, col: number, row: number) {
  mouseAt(canvasOf(m), "mousemove", cellPoint(m, col, row));
  await nextFrame();
}

/** Run with a specific platform: Cmd / Ctrl semantics vary by platform. */
function stubPlatform(platform: string) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
}

function spyOpen() {
  return vi.spyOn(window, "open").mockReturnValue(null);
}

describe("普通 URL", () => {
  test("悬停时整段 URL 画下划线、指针变手形；移开后消失", async () => {
    const m = await mountWith("go https://example.com/a, ok");
    expect(hasUnderline(m, 5, 0)).toBe(false);

    await hover(m, 10, 0);
    expect(hasUnderline(m, 3, 0)).toBe(true);
    expect(hasUnderline(m, 23, 0)).toBe(true);
    expect(hasUnderline(m, 1, 0)).toBe(false);
    // Trailing comma is not part of the URL.
    expect(hasUnderline(m, 24, 0)).toBe(false);
    expect(m.host.querySelector<HTMLElement>("[data-terminal-view]")?.style.cursor).toBe("pointer");

    await hover(m, 1, 0);
    expect(hasUnderline(m, 10, 0)).toBe(false);
    expect(m.host.querySelector<HTMLElement>("[data-terminal-view]")?.style.cursor).toBe("");
  });

  test("⌘ / Ctrl + 点击按原方式在新窗口打开，普通点击不打开（非 macOS）", async () => {
    stubPlatform("Linux x86_64");
    const m = await mountWith("go https://example.com/a ok");
    const open = spyOpen();

    click(m, 10, 0);
    expect(open).not.toHaveBeenCalled();
    click(m, 10, 0, { metaKey: true });
    click(m, 10, 0, { ctrlKey: true });

    expect(open.mock.calls).toEqual([
      ["https://example.com/a", "_blank", "noopener,noreferrer"],
      ["https://example.com/a", "_blank", "noopener,noreferrer"],
    ]);
    expect(m.view.getSelection()).toBe("");
  });

  test("macOS 上 ⌘ + 点击打开；Ctrl + 左键是右键菜单，不打开链接也不起选区", async () => {
    stubPlatform("MacIntel");
    const m = await mountWith("go https://example.com/a ok");
    const open = spyOpen();

    click(m, 10, 0, { ctrlKey: true });
    expect(open).not.toHaveBeenCalled();
    // Same as right-click: move the single textarea under the cursor so the browser's native context menu offers Copy / Paste.
    const point = cellPoint(m, 10, 0);
    expect(document.elementFromPoint(point.x, point.y)).toBe(textareaOf(m));
    expect(m.view.getSelection()).toBe("");

    click(m, 10, 0, { metaKey: true });
    expect(open.mock.calls).toEqual([["https://example.com/a", "_blank", "noopener,noreferrer"]]);
  });
});

// OSC 8 hyperlinks (SIGO-193): the screen SAB row appendix carries link targets, and the view identifies the full link span by hyperlink_id.
describe("OSC 8 超链接", () => {
  const link = (uri: string, text: string) => `\x1b]8;;${uri}\x1b\\${text}\x1b]8;;\x1b\\`;

  test("悬停时整段链接文字画下划线，⌘ / Ctrl + 点击打开链接目标（不是文字）", async () => {
    stubPlatform("Linux x86_64");
    const m = await mountWith(`see ${link("https://example.com/docs", "the docs")} now`);
    const open = spyOpen();

    await hover(m, 6, 0);
    expect(hasUnderline(m, 4, 0)).toBe(true);
    expect(hasUnderline(m, 11, 0)).toBe(true);
    expect(hasUnderline(m, 3, 0)).toBe(false);
    expect(hasUnderline(m, 12, 0)).toBe(false);

    click(m, 6, 0);
    expect(open).not.toHaveBeenCalled();
    click(m, 6, 0, { ctrlKey: true });
    expect(open.mock.calls).toEqual([
      ["https://example.com/docs", "_blank", "noopener,noreferrer"],
    ]);
  });

  test("不可打开的协议（javascript:、file:）不当链接", async () => {
    stubPlatform("Linux x86_64");
    const m = await mountWith(
      `${link("javascript:alert(1)", "evil")} ${link("file:///etc/passwd", "file")}`,
    );
    const open = spyOpen();
    await hover(m, 1, 0);
    expect(m.renderer.layer?.link ?? null).toBeNull();
    click(m, 1, 0, { ctrlKey: true });
    click(m, 6, 0, { ctrlKey: true });
    expect(open).not.toHaveBeenCalled();
  });

  test("滚进回看历史的 OSC 8 链接仍可打开", async () => {
    stubPlatform("Linux x86_64");
    const m = await mountWith(link("https://old.example/b", "old") + "\r\nx".repeat(6));
    const open = spyOpen();
    m.view.scrollTo(3);
    await nextFrame();
    click(m, 1, 0, { ctrlKey: true });
    expect(open.mock.calls.map(([url]) => url)).toEqual(["https://old.example/b"]);
  });
});

describe("回看历史里的 URL", () => {
  test("URL 滚进回看历史后仍可打开", async () => {
    const m = await mountWith("https://old.example/a" + "\r\nx".repeat(6));
    const open = spyOpen();
    m.view.scrollTo(3);
    await nextFrame();
    // 6 lines of new output push row 0 into scrollback (3 history rows); scrolling back 3 rows brings it to viewport row 0.
    click(m, 1, 0, { metaKey: true });
    expect(open.mock.calls.map(([url]) => url)).toEqual(["https://old.example/a"]);
  });
});
