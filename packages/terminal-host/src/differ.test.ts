import { describe, expect, it } from "vitest";

import { decodeHostFrame, type HistoryFrame, type ScreenFrame } from "./frame.ts";
import { readSearchPage, readSearchResult, readSelectResult } from "./gesture.ts";
import { ScreenMirror } from "./mirror.ts";
import { loadTerminalHost } from "./native.ts";

// 差分链路（不接 core）：原生 VT 吃字节 → 差分帧 v1 → 解码 → 镜像。期望值是手写的 VT 字节对应的屏幕
// 字面量与 xterm/主题色字面量，不由被测代码推导。真实 core 的对照在 core-contract.test.ts。

const host = loadTerminalHost();
const required = host.kind === "loaded" || process.env.CI !== undefined;

function differ(cols: number, rows: number) {
  if (host.kind !== "loaded") throw new Error(host.reason);
  const native = host.native.createScreenDiffer(cols, rows);
  const requested: { first: number; count: number }[] = [];
  const mirror = new ScreenMirror(1, 1, {
    requestHistory: (first, count) => requested.push({ first, count }),
  });
  const frames: ScreenFrame[] = [];
  const history: HistoryFrame[] = [];
  return {
    native,
    mirror,
    frames,
    history,
    requested,
    write(text: string) {
      native.write(new TextEncoder().encode(text));
    },
    resize(c: number, r: number) {
      native.resize(c, r);
    },
    /** 取出这一批帧，解码后应用到镜像；返回这一批里的屏幕帧（历史帧另收在 `history`）。 */
    flush() {
      const batch: ScreenFrame[] = [];
      for (const bytes of native.frames()) {
        const frame = decodeHostFrame(new Uint8Array(bytes).buffer);
        mirror.apply(frame);
        if (frame.kind === "history") history.push(frame);
        else if (frame.kind === "size" || frame.kind === "snapshot" || frame.kind === "delta")
          batch.push(frame);
      }
      frames.push(...batch);
      return batch;
    },
  };
}

/** 镜像里第 `offset` 行历史的文字（0 是最旧的一行）。 */
function scrollbackText(mirror: ScreenMirror, offset: number): string {
  return (mirror.getScrollbackLine(offset) ?? [])
    .filter((cell) => cell.width !== 0)
    .map((cell) => (cell.codepoint ? String.fromCodePoint(cell.codepoint) : " "))
    .join("")
    .trimEnd();
}

function numbered(from: number, to: number): string {
  let text = "";
  for (let n = from; n < to; n++) text += `line-${n}\r\n`;
  return text;
}

describe.runIf(required)("原生差分器 → 镜像", () => {
  it("首次整屏快照公开程序已启用的 kitty 键盘标志", () => {
    const screen = differ(12, 4);
    screen.write("\x1b[>3u");
    expect(screen.flush().map((frame) => frame.kind)).toEqual(["size", "snapshot"]);
    expect(screen.mirror).toHaveProperty("kittyKeyboardFlags", 3);
  });

  it("主屏与备用屏各自推栈、弹栈，模式变化单独出帧", () => {
    const screen = differ(12, 4);
    const mode = () => [screen.mirror.isAlternateScreen(), screen.mirror.kittyKeyboardFlags];
    const nextMode = (output: string) => {
      screen.write(output);
      screen.flush();
      return mode();
    };
    expect(mode()).toEqual([false, undefined]);
    screen.flush();
    expect(mode()).toEqual([false, 0]);
    screen.write("\x1b[>1u");
    expect(screen.flush()).toMatchObject([{ kind: "delta", kittyKeyboardFlags: 1 }]);
    expect(nextMode("\x1b[>3u")).toEqual([false, 3]);
    expect(nextMode("\x1b[?1049h")).toEqual([true, 0]);
    expect(nextMode("\x1b[>11u\x1b[>31u")).toEqual([true, 31]);
    expect(nextMode("\x1b[<u")).toEqual([true, 11]);
    screen.native.requestSnapshot();
    expect(screen.flush()).toMatchObject([{ kind: "snapshot", kittyKeyboardFlags: 11 }]);
    expect(nextMode("\x1b[?1049l")).toEqual([false, 3]);
    expect(nextMode("\x1b[<u")).toEqual([false, 1]);
    expect(nextMode("\x1b[<u")).toEqual([false, 0]);
  });

  it("订阅开始先发尺寸帧和整屏快照，镜像屏幕与写入的内容一致", () => {
    const screen = differ(12, 4);
    screen.write("hello\r\n\x1b[1mworld\x1b[0m");
    const batch = screen.flush();
    expect(batch.map((frame) => frame.kind)).toEqual(["size", "snapshot"]);
    expect(screen.mirror.getDimensions()).toEqual({ cols: 12, rows: 4 });
    expect(screen.mirror.text()).toBe("hello\nworld");
    expect(screen.mirror.getCursor()).toEqual({ x: 5, y: 1, visible: true });
    expect(screen.mirror.getLine(1)?.[0]?.flags).toBe(1);
  });

  it("选区与搜索（SIGO-192）按 Host 序号回来，经镜像换回镜像行号后指着同一行", () => {
    const screen = differ(20, 4);
    screen.write(numbered(0, 30));
    screen.flush();
    const { native, mirror } = screen;
    // line-7 在历史第 7 行；双击它的编号「7」以外的词：Ghostty 的分词符不含 `-`，整个「line-7」是一个词。
    const at = { row: mirror.sequenceOfRow(7), col: 2, x: 2.5, y: 0.5, rows: 4 };
    native.select?.({ action: "press", ...at, time: 1000 });
    native.select?.({ action: "release", ...at, time: 1000 });
    const word = readSelectResult(native.select?.({ action: "press", ...at, time: 1100 }));
    expect(word.clicks).toBe(2);
    expect(word.selection && mirror.rowOfSequence(word.selection.start.row)).toBe(7);
    expect(word.selection?.end.col).toBe(5);
    const done = readSelectResult(native.select?.({ action: "release", ...at, time: 1100 }));
    expect(done.text).toBe("line-7");

    const found = readSearchResult(native.search?.("LINE-2"));
    // line-2、line-20..29：最新在前。
    expect(found.total).toBe(11);
    expect(found.matches.map((match) => mirror.rowOfSequence(match.start.row))).toEqual([
      29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 2,
    ]);
  });

  it("原生搜索切换大小写选项或仅改变关键词大小写时刷新结果", () => {
    const screen = differ(20, 4);
    screen.write("e\u0301 E\u0301 中e\u0301");
    screen.flush();
    const search = screen.native.search?.bind(screen.native);
    if (!search) throw new Error("缺少原生搜索");

    const columns = (query: string, caseSensitive: boolean) =>
      readSearchResult(search(query, caseSensitive)).matches.map((match) => match.start.col);
    expect(columns("E", false)).toEqual([6, 2, 0]);
    expect(columns("E", true)).toEqual([2]);
    expect(columns("e", true)).toEqual([6, 0]);
    expect(columns("e", false)).toEqual([6, 2, 0]);
  });

  it("搜索在原生端按大小写匹配，再裁剪公开结果", () => {
    const screen = differ(12, 4);
    screen.write("needle\r\n" + "NEEDLE\r\n".repeat(1003));
    screen.flush();
    const broad = readSearchResult(screen.native.search?.("needle"));
    expect(broad.total).toBe(1004);
    expect(broad.matches).toHaveLength(1000);
    const older = readSearchPage(screen.native.searchPage?.("needle", false, 1000));
    if (!older || older === "pending") throw new Error("缺少原生搜索页");
    expect(older.total).toBe(1004);
    expect(older.matches.map(({ start }) => screen.mirror.rowOfSequence(start.row))).toEqual([
      3, 2, 1, 0,
    ]);
    const exact = readSearchResult(screen.native.search?.("needle", true));
    expect(exact.total).toBe(1);
    expect(exact.matches.map(({ start }) => screen.mirror.rowOfSequence(start.row))).toEqual([0]);

    readSearchResult(screen.native.search?.("needle"));
    screen.write("\x1b[3J");
    screen.flush();
    const retained = readSearchPage(screen.native.searchPage?.("needle", false, 0));
    if (!retained || retained === "pending") throw new Error("缺少原生搜索页");
    expect(retained.revision).not.toBe(older.revision);
    expect(retained.total).toBe(3);
  });

  it("跨原生历史分块按实际位置从新到旧分页", () => {
    const screen = differ(143, 39);
    screen.write("\x1b[2J\x1b[HKEYS[]");
    screen.flush();
    screen.write(
      Array.from(
        { length: 1004 },
        (_, index) => `${String(index).padStart(4, "0")} NEEDLE-PAGE\r\n`,
      ).join(""),
    );
    screen.flush();

    const first = readSearchPage(screen.native.searchPage?.("needle-page", false, 0));
    const older = readSearchPage(screen.native.searchPage?.("needle-page", false, 1000));
    if (!first || first === "pending" || !older || older === "pending")
      throw new Error("缺少原生搜索页");

    expect(first.total).toBe(1004);
    expect(first.matches).toHaveLength(1000);
    expect(older.total).toBe(1004);
    expect(older.matches).toHaveLength(4);
    expect(older.revision).toBe(first.revision);
    expect(
      [...first.matches, ...older.matches].map(({ start }) =>
        screen.mirror.rowOfSequence(start.row),
      ),
    ).toEqual(Array.from({ length: 1004 }, (_, index) => 1003 - index));
  });

  it("原生搜索的同格重叠字素各占一个匹配位置", () => {
    const screen = differ(20, 4);
    screen.write("e\u0301\u0301 e\u0301\u0301");
    screen.flush();

    const first = readSearchPage(screen.native.searchPage?.("\u0301", true, 0));
    const remaining = readSearchPage(screen.native.searchPage?.("\u0301", true, 1));
    if (!first || first === "pending" || !remaining || remaining === "pending")
      throw new Error("缺少原生搜索页");

    expect(first.total).toBe(4);
    expect(first.matches.map(({ start, end }) => [start.col, end.col])).toEqual([
      [2, 2],
      [2, 2],
      [0, 0],
      [0, 0],
    ]);
    expect(remaining.matches).toEqual(first.matches.slice(1));
  });

  it("精确搜索保留尾空格、宽字符及跨软换行的匹配", () => {
    const spaced = differ(6, 4);
    spaced.write("Ab  X\r\naB   Z");
    spaced.flush();
    expect(readSearchResult(spaced.native.search?.("Ab ", true)).total).toBe(1);

    const wrapped = differ(4, 4);
    wrapped.write("中ABcd");
    wrapped.flush();
    const exact = readSearchResult(wrapped.native.search?.("中ABcd", true));
    expect(exact.total).toBe(1);
    expect(exact.matches[0]).toMatchObject({
      start: { row: 0, col: 0 },
      end: { row: 1, col: 1 },
    });
    expect(readSearchResult(wrapped.native.search?.("中abCD", true)).total).toBe(0);
  });

  it("之后只发增量：只带变了的行，屏幕没变时不发帧", () => {
    const screen = differ(10, 5);
    screen.write("a\r\nb\r\nc");
    screen.flush();
    expect(screen.flush()).toEqual([]);
    screen.write("\x1b[2;1Hxyz");
    const [delta] = screen.flush();
    expect(delta?.kind).toBe("delta");
    // 光标离开的那一行也算脏（libghostty-vt 的约定），没动的第一行不发。
    const ys = delta?.kind === "size" ? [] : (delta?.lines.map((line) => line.y) ?? []);
    expect(ys).toContain(1);
    expect(ys).not.toContain(0);
    expect(screen.mirror.text()).toBe("a\nxyz\nc");
    expect(screen.mirror.isRowDirty(1)).toBe(true);
  });

  it("颜色按主题解析：16 色取主题调色板，256 色取 xterm 色立方，真彩色原样，默认底留空", () => {
    const screen = differ(6, 1);
    screen.mirror.setColors({ foreground: 0x112233, palette: [0, 0xaa0000] });
    screen.write("\x1b[31mA\x1b[38;5;196mB\x1b[38;2;1;2;3;48;5;232mC\x1b[0mD");
    screen.flush();
    const [a, b, c, d] = screen.mirror.getLine(0) ?? [];
    expect([a?.fg_r, a?.fg_g, a?.fg_b]).toEqual([0xaa, 0, 0]);
    expect([b?.fg_r, b?.fg_g, b?.fg_b]).toEqual([0xff, 0, 0]);
    expect([c?.fg_r, c?.fg_g, c?.fg_b, c?.bg_r]).toEqual([1, 2, 3, 8]);
    expect([d?.fg_r, d?.fg_g, d?.fg_b]).toEqual([0x11, 0x22, 0x33]);
    expect([d?.bg_r, d?.bg_g, d?.bg_b]).toEqual([0, 0, 0]);
  });

  it("宽字符占两格，尾格宽度为 0；多码点字素经 getGraphemeString 取全", () => {
    const screen = differ(8, 1);
    screen.write("中é");
    screen.flush();
    const line = screen.mirror.getLine(0) ?? [];
    expect(line.slice(0, 3).map((cell) => [cell.codepoint, cell.width])).toEqual([
      [0x4e2d, 2],
      [0, 0],
      [0x65, 1],
    ]);
    expect(line[2]?.grapheme_len).toBe(1);
    expect(screen.mirror.getGraphemeString(0, 2)).toBe("é");
  });

  it("模式位驱动输入层要读的终端模式，标题变了才带", () => {
    const screen = differ(10, 2);
    screen.flush();
    expect(screen.mirror.getMode(1)).toBe(false);
    screen.write("\x1b[?1h\x1b[?1006h\x1b[?1002h\x1b[?2004h\x1b]2;构建\x07");
    const [delta] = screen.flush();
    expect(delta?.kind !== "size" && delta?.title).toBe("构建");
    expect(screen.mirror.title).toBe("构建");
    expect(screen.mirror.getMode(1)).toBe(true);
    expect(screen.mirror.getMode(1006)).toBe(true);
    expect(screen.mirror.getMode(1002)).toBe(true);
    expect(screen.mirror.hasBracketedPaste()).toBe(true);
    expect(screen.mirror.isAlternateScreen()).toBe(false);
    screen.write("\x1b[?1049h");
    const [next] = screen.flush();
    expect(next?.kind !== "size" && next?.title).toBeUndefined();
    expect(screen.mirror.isAlternateScreen()).toBe(true);
  });

  it("改尺寸后先发尺寸帧再发整屏快照，镜像按新网格", () => {
    const screen = differ(10, 3);
    screen.write("keep");
    screen.flush();
    screen.resize(20, 6);
    const batch = screen.flush();
    expect(batch.map((frame) => frame.kind)).toEqual(["size", "snapshot"]);
    expect(screen.mirror.getDimensions()).toEqual({ cols: 20, rows: 6 });
    expect(screen.mirror.getLine(0)).toHaveLength(20);
    expect(screen.mirror.text()).toBe("keep");
    expect(screen.mirror.needsFullRedraw()).toBe(true);
  });

  it("滚出屏幕的行以历史帧只增不改地追加，镜像能按偏移读回（0 是最旧的一行）", () => {
    const screen = differ(10, 3);
    screen.write(numbered(0, 5));
    screen.flush();
    // 订阅开始的历史帧是「重来」：带 Host 现有的全部历史（这里 3 行，没超过单帧上限）。
    expect(screen.history.map((frame) => [frame.reset, frame.oldest, frame.end])).toEqual([
      [true, 0, 3],
    ]);
    expect(screen.mirror.getScrollbackLength()).toBe(3);
    expect(scrollbackText(screen.mirror, 0)).toBe("line-0");
    expect(scrollbackText(screen.mirror, 2)).toBe("line-2");

    screen.write(numbered(5, 9));
    screen.flush();
    const append = screen.history.at(-1);
    expect([append?.reset, append?.first, append?.lines.length, append?.end]).toEqual([
      false,
      3,
      4,
      7,
    ]);
    expect(screen.mirror.getScrollbackLength()).toBe(7);
    expect(scrollbackText(screen.mirror, 6)).toBe("line-6");
    expect(screen.mirror.text()).toBe("line-7\nline-8");
    expect(screen.requested).toEqual([]);
  });

  it("一帧里滚过的行超过上限时只带最新的一段，其余按需向 Host 拉取", () => {
    const screen = differ(12, 4);
    screen.flush();
    screen.write(numbered(0, 1_000));
    screen.flush();
    const append = screen.history.at(-1);
    expect(append?.end).toBe(997);
    expect(append?.lines.length).toBeLessThan(997);
    // 缓存里没有的旧行先给空行并发一次拉取请求，Host 回页帧后读得到。
    expect(scrollbackText(screen.mirror, 10)).toBe("");
    expect(screen.requested).toHaveLength(1);
    const [request] = screen.requested;
    expect(request && request.first <= 10 && request.first + request.count > 10).toBe(true);
    scrollbackText(screen.mirror, 11);
    expect(screen.requested).toHaveLength(1);
    screen.native.requestHistory(request?.first ?? 0, request?.count ?? 0);
    screen.flush();
    expect(screen.history.at(-1)?.page).toBe(true);
    expect(scrollbackText(screen.mirror, 10)).toBe("line-10");
    expect(scrollbackText(screen.mirror, 11)).toBe("line-11");
  });

  it("同步输出（DEC 2026）期间不出帧，结束后一份合并差分", () => {
    const screen = differ(10, 3);
    screen.write("before");
    screen.flush();
    screen.write("\x1b[?2026h\x1b[2J\x1b[Hhalf");
    expect(screen.flush()).toEqual([]);
    screen.write("-way\r\nmore");
    expect(screen.flush()).toEqual([]);
    expect(screen.mirror.text()).toBe("before");
    screen.write("\x1b[?2026l");
    const batch = screen.flush();
    expect(batch.map((frame) => frame.kind)).toEqual(["delta"]);
    expect(screen.mirror.text()).toBe("half-way\nmore");
  });

  it("请求快照后下一批是整屏快照与历史重来，镜像整体替换", () => {
    const screen = differ(10, 3);
    screen.write(numbered(0, 6));
    screen.flush();
    expect(screen.flush()).toEqual([]);
    screen.native.requestSnapshot();
    const batch = screen.flush();
    expect(batch.map((frame) => frame.kind)).toEqual(["snapshot"]);
    expect(screen.history.at(-1)?.reset).toBe(true);
    expect(screen.mirror.getScrollbackLength()).toBe(4);
    expect(screen.mirror.text()).toBe("line-4\nline-5");
  });

  it("改尺寸后历史重来（换行重排会改旧行），镜像丢掉旧缓存", () => {
    const screen = differ(10, 3);
    screen.write(numbered(0, 6));
    screen.flush();
    screen.resize(20, 3);
    screen.flush();
    const reset = screen.history.at(-1);
    expect(reset?.reset).toBe(true);
    expect(reset?.cols).toBe(20);
    expect(screen.mirror.getScrollbackLength()).toBe((reset?.end ?? 0) - (reset?.oldest ?? 0));
    expect(scrollbackText(screen.mirror, 0)).toBe("line-0");
  });

  it("列数重排后原物理序号可以指向另一段文字", () => {
    const screen = differ(12, 2);
    screen.write("abcdefghijklmnopqrstuvwx\r\nANCHOR\r\nend\r\n");
    screen.flush();
    const sequence = screen.mirror.sequenceOfRow(2);
    expect(scrollbackText(screen.mirror, 2)).toBe("ANCHOR");
    screen.resize(6, 2);
    screen.flush();
    expect(screen.history.at(-1)?.reset).toBe(true);
    expect(scrollbackText(screen.mirror, screen.mirror.rowOfSequence(sequence))).not.toBe("ANCHOR");
    expect(scrollbackText(screen.mirror, 4)).toBe("ANCHOR");
    expect(screen.mirror.findCachedHistoryRow("ANCHOR")).toBe(4);
    expect(screen.mirror.findCachedHistoryRow("")).toBeUndefined();
    screen.write("ANCHOR\r\nmore\r\nend\r\n");
    screen.flush();
    expect(screen.mirror.findCachedHistoryRow("ANCHOR")).toBeUndefined();
  });

  it("备用屏没有历史：镜像在备用屏时历史长度为 0，回到主屏后历史仍在", () => {
    const screen = differ(10, 3);
    screen.write(numbered(0, 6));
    screen.flush();
    screen.write("\x1b[?1049h");
    screen.write(numbered(100, 110));
    screen.flush();
    expect(screen.mirror.getScrollbackLength()).toBe(0);
    screen.write("\x1b[?1049l");
    screen.flush();
    expect(screen.mirror.getScrollbackLength()).toBe(4);
    expect(scrollbackText(screen.mirror, 3)).toBe("line-3");
  });
});

/** 带附加内容（SIGO-193：链接、图片、剪贴板）的差分器，另收剪贴板帧。 */
function extrasDiffer(cols: number, rows: number) {
  const screen = differ(cols, rows);
  screen.native.enableExtras();
  screen.native.setCell(10, 20);
  const clipboard: { target: string; text: string }[] = [];
  return {
    ...screen,
    clipboard,
    flush() {
      for (const bytes of screen.native.frames()) {
        const frame = decodeHostFrame(new Uint8Array(bytes).buffer);
        if (frame.kind === "clipboard") clipboard.push({ target: frame.target, text: frame.text });
        else screen.mirror.apply(frame);
      }
    },
  };
}

function linkOf(mirror: ScreenMirror, cells: ReturnType<ScreenMirror["getLine"]>, col: number) {
  return mirror.hyperlinkUri(cells?.[col]?.hyperlink_id ?? 0);
}

describe.runIf(required)("附加内容：链接、图片、剪贴板（SIGO-193）", () => {
  it("OSC 8 链接随屏幕帧到镜像，链接外的格子没有链接", () => {
    const screen = extrasDiffer(20, 3);
    screen.write("go \x1b]8;;https://example.com/a\x1b\\here\x1b]8;;\x1b\\ now");
    screen.flush();
    const line = screen.mirror.getLine(0);
    expect(linkOf(screen.mirror, line, 2)).toBeUndefined();
    expect([3, 4, 5, 6].map((col) => linkOf(screen.mirror, line, col))).toEqual(
      Array(4).fill("https://example.com/a"),
    );
    expect(linkOf(screen.mirror, line, 7)).toBeUndefined();
  });

  it("增量只替换带来的行的链接：重写成普通文字后链接消失", () => {
    const screen = extrasDiffer(20, 3);
    screen.write("\x1b]8;;https://example.com/a\x1b\\link\x1b]8;;\x1b\\");
    screen.flush();
    screen.write("\r\x1b[2Kplain");
    screen.flush();
    expect(linkOf(screen.mirror, screen.mirror.getLine(0), 0)).toBeUndefined();
  });

  it("滚进历史的行也带链接", () => {
    const screen = extrasDiffer(20, 2);
    screen.write("\x1b]8;;https://example.com/old\x1b\\old\x1b]8;;\x1b\\\r\nb\r\nc\r\nd");
    screen.flush();
    expect(linkOf(screen.mirror, screen.mirror.getScrollbackLine(0), 1)).toBe(
      "https://example.com/old",
    );
  });

  it("没开附加内容的订阅（旧渲染端）不收链接", () => {
    const screen = differ(20, 3);
    screen.write("\x1b]8;;https://example.com/a\x1b\\here\x1b]8;;\x1b\\");
    screen.flush();
    expect(screen.mirror.getLine(0)?.[0]?.hyperlink_id).toBe(0);
  });

  it("空图片层已经确认后，仅改变单元格像素不使整屏缓存失效", () => {
    const screen = extrasDiffer(20, 5);
    screen.flush();
    const previous = screen.mirror.images();
    expect(previous.complete).toBe(true);
    screen.native.setCell(12, 24);
    screen.flush();
    expect(screen.mirror.images()).toEqual({
      ...previous,
      cellWidth: 12,
      cellHeight: 24,
    });
  });

  it("整屏和每次尺寸快照都由完整图片放置收尾，缺少像素时镜像仍待画", () => {
    const screen = extrasDiffer(20, 5);
    screen.write("\x1b_Gi=7,a=T,f=32,s=2,v=1,q=2;/wAA/wD/AP8=\x1b\\");
    const frames = () =>
      screen.native.frames().map((bytes) => decodeHostFrame(new Uint8Array(bytes).buffer));
    const batch = frames();
    const pixels = batch.find((frame) => frame.kind === "image")!;
    const placements = batch.find((frame) => frame.kind === "placements")!;
    expect(batch.map((frame) => frame.kind)).toEqual([
      "size",
      "snapshot",
      "image",
      "placements",
      "history",
    ]);
    screen.mirror.apply(placements);
    expect(screen.mirror.images().complete).toBe(false);
    screen.mirror.apply(pixels);
    expect(screen.mirror.images().complete).toBe(false);
    screen.mirror.apply(placements);
    expect(screen.mirror.images().complete).toBe(true);
    screen.resize(21, 5);
    const phases = frames().map((frame) => {
      screen.mirror.apply(frame);
      return [frame.kind, screen.mirror.images().complete];
    });
    expect(phases).toContainEqual(["snapshot", false]);
    expect(phases).toContainEqual(["placements", true]);
  });

  it("kitty 图片：像素与放置到镜像，删掉后放置也清空", () => {
    const screen = extrasDiffer(20, 5);
    screen.write("\r\n  \x1b_Gi=7,a=T,f=32,s=2,v=1,q=2;/wAA/wD/AP8=\x1b\\");
    screen.flush();
    const images = screen.mirror.images();
    expect({ cellWidth: images.cellWidth, cellHeight: images.cellHeight }).toEqual({
      cellWidth: 10,
      cellHeight: 20,
    });
    expect(images.placements).toHaveLength(1);
    const [placement] = images.placements;
    expect(placement).toMatchObject({ col: 2, row: 1, width: 2, height: 1, z: 0 });
    expect(placement?.image.width).toBe(2);
    expect([...(placement?.image.rgba ?? [])]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    screen.write("\x1b_Ga=d,d=A,q=2\x1b\\");
    screen.flush();
    expect(screen.mirror.images().placements).toEqual([]);
  });

  it("没开附加内容时不收图片，也不应答 kitty 查询", () => {
    const screen = differ(20, 5);
    screen.write("\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\");
    screen.flush();
    expect([...screen.native.takeReplies()]).toEqual([]);
  });

  it("kitty 查询的应答可以取出（交给 core），其余查询的应答不给", () => {
    const screen = extrasDiffer(20, 5);
    screen.write("\x1b[c\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[6n");
    expect(new TextDecoder().decode(screen.native.takeReplies())).toBe("\x1b_Gi=31;OK\x1b\\");
    expect([...screen.native.takeReplies()]).toEqual([]);
  });

  it("OSC 52 写剪贴板出剪贴板帧，读请求没有任何输出", () => {
    const screen = extrasDiffer(20, 3);
    screen.write("\x1b]52;c;5L2g5aW9\x07\x1b]52;c;?\x07");
    screen.flush();
    expect(screen.clipboard).toEqual([{ target: "standard", text: "你好" }]);
    expect([...screen.native.takeReplies()]).toEqual([]);
  });
});
