import { afterEach, describe, expect, test, vi } from "vitest";

import { cellPixels, mountForTest, nextFrame } from "./testing/fixture.ts";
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
  for (const chunk of Array.isArray(text) ? text : [text]) mounted.view.write(chunk);
  await nextFrame();
  return mounted;
}

/** 测试主题里只有灰阶，偏蓝的像素只可能来自链接下划线。 */
function hasUnderline(m: Mounted, col: number, row: number) {
  return cellPixels(m.host, m.view, col, row).some((pixel) => pixel.b - pixel.r > 40);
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

describe("OSC 8 链接", () => {
  test("悬停链接文字画下划线，⌘ 点击打开链接目标", async () => {
    const m = await mountWith("see \x1b]8;;https://sigo.example/doc\x1b\\docs\x1b]8;;\x1b\\ plain");
    const open = spyOpen();

    await hover(m, 5, 0);
    expect(hasUnderline(m, 4, 0)).toBe(true);
    expect(hasUnderline(m, 7, 0)).toBe(true);
    expect(hasUnderline(m, 10, 0)).toBe(false);

    click(m, 6, 0, { metaKey: true });
    click(m, 10, 0, { metaKey: true });
    expect(open.mock.calls).toEqual([
      ["https://sigo.example/doc", "_blank", "noopener,noreferrer"],
    ]);
  });

  test("相邻的两个链接各自打开自己的目标；序列被切在两次写入之间也能认出", async () => {
    const m = await mountWith([
      "\x1b]8;id=a;https://a.example/\x07AA\x1b]8;;\x07\x1b]8;;https://b.ex",
      "ample/\x1b\\BB\x1b]8;;\x1b",
      "\\ tail",
    ]);
    const open = spyOpen();

    await hover(m, 2, 0);
    expect(hasUnderline(m, 3, 0)).toBe(true);
    expect(hasUnderline(m, 1, 0)).toBe(false);

    click(m, 1, 0, { metaKey: true });
    click(m, 2, 0, { metaKey: true });
    expect(open.mock.calls.map(([url]) => url)).toEqual([
      "https://a.example/",
      "https://b.example/",
    ]);
  });

  test("不安全的协议不当链接：不画下划线，点击不打开", async () => {
    const m = await mountWith("\x1b]8;;javascript:alert(1)\x1b\\evil\x1b]8;;\x1b\\");
    const open = spyOpen();
    await hover(m, 1, 0);
    expect(hasUnderline(m, 1, 0)).toBe(false);
    click(m, 1, 0, { metaKey: true });
    expect(open).not.toHaveBeenCalled();
  });

  test("链接文字滚进回看历史后仍可打开", async () => {
    const m = await mountWith(
      "\x1b]8;;https://old.example/\x1b\\old\x1b]8;;\x1b\\" + "\r\nx".repeat(6),
    );
    const open = spyOpen();
    m.view.scrollTo(3);
    await nextFrame();
    // 6 行新输出把第 0 行顶进历史（历史 3 行）；回看 3 行后它回到视口第 0 行。
    click(m, 1, 0, { metaKey: true });
    expect(open.mock.calls.map(([url]) => url)).toEqual(["https://old.example/"]);
  });
});
