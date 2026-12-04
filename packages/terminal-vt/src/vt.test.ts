import { beforeAll, describe, expect, it } from "vitest";

import {
  CELL_WORDS,
  EXTRA_WORDS,
  INFO,
  KEY_FLAGS,
  STYLE,
  WIDTH,
  cellWidth,
  decodeColor,
  decodeExtras,
} from "./layout.ts";
import { frameMode } from "./modes.ts";
import { loadVtModule, vtWasmPath } from "./node.ts";
import {
  BACKGROUND_SCROLLBACK_LINES,
  RECENT_SCROLLBACK_LINES,
  createVtRuntime,
  frameCursor,
  packedLines,
  type VtRuntime,
  type VtTerminal,
} from "./vt.ts";

// Expected values are known literals from VT specs (sequences -> expected modes, flags, events), not derived from the implementation.
const available = vtWasmPath() !== undefined || process.env.CI !== undefined;
const encoder = new TextEncoder();
let runtime: VtRuntime;

function terminal(cols = 80, rows = 24, scrollback = RECENT_SCROLLBACK_LINES): VtTerminal {
  return runtime.createTerminal(cols, rows, scrollback);
}

function feed(vt: VtTerminal, text: string) {
  vt.write(encoder.encode(text));
}

function screenLines(vt: VtTerminal): string[] {
  const frame = vt.capture(true);
  return packedLines(frame.cells, frame.extras, frame.cols, frame.rows);
}

describe.runIf(available)("wasm 版 libghostty-vt", () => {
  beforeAll(async () => {
    runtime = await createVtRuntime(await loadVtModule());
  });

  it("读屏给出模式位：括号粘贴、SGR 鼠标、光标显隐", () => {
    const vt = terminal();
    let info = vt.capture().info;
    expect([
      frameMode(info, 2004),
      frameMode(info, 1000),
      frameMode(info, 1006),
      frameMode(info, 25),
    ]).toEqual([false, false, false, true]);
    feed(vt, "\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[?25l");
    info = vt.capture().info;
    expect([
      frameMode(info, 2004),
      frameMode(info, 1000),
      frameMode(info, 1006),
      frameMode(info, 25),
    ]).toEqual([true, true, true, false]);
    expect(frameCursor(info).visible).toBe(false);
    feed(vt, "\x1b[?2004l");
    expect(frameMode(vt.capture().info, 2004)).toBe(false);
    vt.free();
  });

  it("读屏给出按键编码要的其余状态：modifyOtherKeys 2 级、DECBKM 67、1035/1036 默认开", () => {
    const vt = terminal();
    let info = vt.capture().info;
    expect(info[INFO.keyFlags]! & KEY_FLAGS.modifyOtherKeys2).toBe(0);
    expect([frameMode(info, 67), frameMode(info, 1035), frameMode(info, 1036)]).toEqual([
      false,
      true,
      true,
    ]);
    feed(vt, "\x1b[>4;2m\x1b[?67h\x1b[?1036l");
    info = vt.capture().info;
    expect(info[INFO.keyFlags]! & KEY_FLAGS.modifyOtherKeys2).toBe(KEY_FLAGS.modifyOtherKeys2);
    expect([frameMode(info, 67), frameMode(info, 1036)]).toEqual([true, false]);
    feed(vt, "\x1b[>4m");
    expect(vt.capture().info[INFO.keyFlags]! & KEY_FLAGS.modifyOtherKeys2).toBe(0);
    vt.free();
  });

  it("读屏给出 kitty 键盘标志，推入弹出按栈生效", () => {
    const vt = terminal();
    expect(vt.capture().info[INFO.kitty]).toBe(0);
    feed(vt, "\x1b[>11u");
    expect(vt.capture().info[INFO.kitty]).toBe(11);
    feed(vt, "\x1b[>1u");
    expect(vt.capture().info[INFO.kitty]).toBe(1);
    feed(vt, "\x1b[<u");
    expect(vt.capture().info[INFO.kitty]).toBe(11);
    vt.free();
  });

  it("OSC 8 超链接按格子范围写进行附加区", () => {
    const vt = terminal();
    feed(
      vt,
      "see \x1b]8;;https://sigo.example/doc\x1b\\docs\x1b]8;;\x1b\\ and \x1b]8;id=a;file:///tmp/x\x07x\x1b]8;;\x07",
    );
    const frame = vt.capture(true);
    const row = decodeExtras(frame.extras, 0);
    expect(row.links).toEqual([
      { x: 4, xEnd: 7, uri: "https://sigo.example/doc" },
      { x: 13, xEnd: 13, uri: "file:///tmp/x" },
    ]);
    expect((frame.cells[4 * CELL_WORDS + 3] ?? 0) & STYLE.hyperlink).not.toBe(0);
    expect((frame.cells[8 * CELL_WORDS + 3] ?? 0) & STYLE.hyperlink).toBe(0);
    vt.free();
  });

  it("OSC 52 写剪贴板变成事件，读剪贴板不应答", () => {
    const vt = terminal();
    feed(vt, "\x1b]52;c;aGVsbG8g5Lit5paH\x07\x1b]52;p;cHJpbWFyeQ==\x1b\\\x1b]52;c;?\x07");
    vt.capture();
    expect(vt.takeEvents()).toEqual([
      { kind: "clipboard", target: "standard", text: "hello 中文" },
      { kind: "clipboard", target: "primary", text: "primary" },
    ]);
    expect(vt.takeEvents()).toEqual([]);
    vt.free();
  });

  it("标题与响铃变成事件", () => {
    const vt = terminal();
    feed(vt, "\x1b]2;构建中\x07\x07\x1b]0;done\x1b\\");
    expect(vt.takeEvents()).toEqual([
      { kind: "title", title: "构建中" },
      { kind: "bell" },
      { kind: "title", title: "done" },
    ]);
    expect(vt.title).toBe("done");
    vt.free();
  });

  it("查询序列的应答丢弃：DA、DSR 不产生事件也不改屏幕", () => {
    const vt = terminal();
    feed(vt, "a\x1b[c\x1b[6n\x1b[>c\x1b]10;?\x07b");
    expect(vt.takeEvents()).toEqual([]);
    expect(screenLines(vt)[0]).toBe("ab");
    vt.free();
  });

  it("搜索屏幕与历史，大小写选项生效，匹配给整屏坐标", () => {
    const vt = terminal(40, 5);
    feed(
      vt,
      "Foo one\r\nfoo two\r\nnothing\r\nFOO three\r\nx\r\ny\r\nz\r\nfoo\x1b[1;31mbar\x1b[0m",
    );
    // 8 lines written into a 5-row screen: first 3 lines entered scrollback; full coordinates still start at the oldest line.
    const insensitive = vt.search("foo");
    expect(insensitive.total).toBe(4);
    expect(insensitive.matches.map((match) => [match.start, match.end])).toEqual([
      [
        { x: 0, y: 7 },
        { x: 2, y: 7 },
      ],
      [
        { x: 0, y: 3 },
        { x: 2, y: 3 },
      ],
      [
        { x: 0, y: 1 },
        { x: 2, y: 1 },
      ],
      [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
      ],
    ]);
    const sensitive = vt.search("foo", { caseSensitive: true });
    expect(sensitive.total).toBe(2);
    expect(sensitive.matches.map((match) => match.start.y)).toEqual([7, 1]);
    expect(vt.search("FOO", { caseSensitive: true }).matches.map((match) => match.start.y)).toEqual(
      [3],
    );
    expect(vt.search("foobar").total).toBe(1);
    expect(vt.search("foo", { limit: 2 }).matches).toHaveLength(2);
    expect(vt.search("")).toEqual({ total: 0, matches: [] });
    vt.free();
  });

  it("打包格子：宽字符、组合字素、颜色来源与样式位", () => {
    const vt = terminal();
    feed(
      vt,
      "终é\x1b[1;3;31mR\x1b[0m\x1b[38;5;200mP\x1b[38;2;1;2;3;48;2;4;5;6mT\x1b[0m\x1b[44m\x1b[K",
    );
    const frame = vt.capture(true);
    const cell = (x: number, word: number) => frame.cells[x * CELL_WORDS + word] ?? 0;
    expect(String.fromCodePoint(cell(0, 0))).toBe("终");
    expect(cellWidth(cell(0, 3))).toBe(WIDTH.wide);
    expect(cellWidth(cell(1, 3))).toBe(WIDTH.spacerTail);
    expect(String.fromCodePoint(cell(2, 0))).toBe("e");
    expect(decodeExtras(frame.extras, 0).graphemes.get(2)).toEqual([0x301]);
    expect(cell(3, 3) & (STYLE.bold | STYLE.italic)).toBe(STYLE.bold | STYLE.italic);
    expect(decodeColor(cell(3, 1))).toEqual({ kind: "palette", index: 1 });
    expect(decodeColor(cell(4, 1))).toEqual({ kind: "palette", index: 200 });
    expect(decodeColor(cell(5, 1))).toEqual({ kind: "rgb", rgb: 0x010203 });
    expect(decodeColor(cell(5, 2))).toEqual({ kind: "rgb", rgb: 0x040506 });
    expect(decodeColor(cell(6, 1))).toEqual({ kind: "default" });
    // Erasing with background color: the erased cells' background color is stored in the cell data.
    expect(decodeColor(cell(10, 2))).toEqual({ kind: "palette", index: 4 });
    expect(packedLines(frame.cells, frame.extras, frame.cols, 1)).toEqual(["终e\u0301RPT"]);
    vt.free();
  });

  it("只打包脏行：没改动的行不重新读出", () => {
    const vt = terminal(20, 6);
    feed(vt, "a\r\nb\r\nc");
    vt.capture(true);
    feed(vt, "\x1b[2;1HB");
    const frame = vt.capture();
    // Row 2 was modified and row 3 lost the cursor, so both are dirty; other rows remain clean.
    expect(Array.from(frame.dirty)).toEqual([0, 1, 1, 0, 0, 0]);
    expect(packedLines(frame.cells, frame.extras, 20, 6)[1]).toBe("B");
    expect(vt.capture().dirtyRows).toBe(0);
    vt.free();
  });

  it("后台终端历史留 2000 行，按页裁剪只多不少一页", () => {
    const vt = terminal(110, 30, BACKGROUND_SCROLLBACK_LINES);
    let text = "";
    for (let line = 0; line < 6000; line += 1) text += `line ${line}\r\n`;
    feed(vt, text);
    const scrollback = vt.capture().info[INFO.scrollback] ?? 0;
    expect(scrollback).toBeGreaterThanOrEqual(2000);
    expect(scrollback).toBeLessThan(3000);
    vt.free();
  });

  it("去掉字节上限后 110 列下留满 10000 行历史，读出的最旧到最新连续", () => {
    const vt = terminal(110, 30, RECENT_SCROLLBACK_LINES);
    let text = "";
    // Fill 100 columns of colored text per line; the default byte limit would retain only a few hundred lines.
    for (let line = 0; line < 12000; line += 1)
      text += `\x1b[3${line % 8}m${String(line).padStart(6, "0")} ${"x".repeat(93)}\x1b[0m\r\n`;
    feed(vt, text);
    const frame = vt.capture(true);
    const screenTop = packedLines(frame.cells, frame.extras, 110, 1)[0];
    const scrollback = frame.info[INFO.scrollback] ?? 0;
    expect(scrollback).toBeGreaterThanOrEqual(10000);
    const history = vt.history(scrollback - 10000, 10000);
    expect(history.rows).toBe(10000);
    const lines = packedLines(history.cells, history.extras, history.cols, history.rows);
    const numbers = lines.map((line) => Number(line.slice(0, 6)));
    // The last scrollback line is directly above the first screen row, decrementing upward.
    expect(numbers.at(-1)).toBe(Number(screenTop?.slice(0, 6)) - 1);
    expect(
      numbers.every((value, index) => index === 0 || value === (numbers[index - 1] ?? 0) + 1),
    ).toBe(true);
    expect(history.cells.length).toBe(10000 * 110 * CELL_WORDS);
    expect(history.extras.length).toBe(10000 * EXTRA_WORDS);
    vt.free();
  });

  it("读历史不吞掉屏幕的脏行", () => {
    const vt = terminal(20, 4);
    feed(vt, "1\r\n2\r\n3\r\n4\r\n5\r\n6");
    vt.capture(true);
    feed(vt, "\x1b[1;1HX");
    vt.history(0, 2);
    // Reading scrollback uses a separate render_state, preserving dirty screen rows for the next screen capture.
    const frame = vt.capture();
    expect(frame.dirty[0]).toBe(1);
    expect(packedLines(frame.cells, frame.extras, 20, 4)[0]).toBe("X");
    vt.free();
  });
});
