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

/** 交给渲染器的交互图层里，这一格在不在悬停链接（下划线由渲染器画）。 */
function hasUnderline(m: Mounted, col: number, row: number) {
  const link = m.renderer.layer?.link;
  return !!link && link.row === row && col >= link.startCol && col <= link.endCol;
}

async function hover(m: Mounted, col: number, row: number) {
  mouseAt(canvasOf(m), "mousemove", cellPoint(m, col, row));
  await nextFrame();
}

/** 按指定平台跑：⌘ / Ctrl 的含义随平台变。 */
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
    // 末尾的逗号不算 URL。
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
    // 和右键一样：唯一输入框挪到鼠标下，浏览器随后弹出的原生菜单才有复制 / 粘贴。
    const point = cellPoint(m, 10, 0);
    expect(document.elementFromPoint(point.x, point.y)).toBe(textareaOf(m));
    expect(m.view.getSelection()).toBe("");

    click(m, 10, 0, { metaKey: true });
    expect(open.mock.calls).toEqual([["https://example.com/a", "_blank", "noopener,noreferrer"]]);
  });
});

// OSC 8 超链接（SIGO-193）：差分帧带上链接目标（ADR-0017 链接区段），视图按镜像的 hyperlink_id 认出整段链接。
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
    // 6 行新输出把第 0 行顶进历史（历史 3 行）；回看 3 行后它回到视口第 0 行。
    click(m, 1, 0, { metaKey: true });
    expect(open.mock.calls.map(([url]) => url)).toEqual(["https://old.example/a"]);
  });
});
