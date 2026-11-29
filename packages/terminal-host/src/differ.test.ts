import { describe, expect, it } from "vitest";

import { decodeScreenFrame, type ScreenFrame } from "./frame.ts";
import { ScreenMirror } from "./mirror.ts";
import { loadTerminalHost } from "./native.ts";

// 差分链路（不接 core）：原生 VT 吃字节 → 差分帧 v1 → 解码 → 镜像。期望值是手写的 VT 字节对应的屏幕
// 字面量与 xterm/主题色字面量，不由被测代码推导。真实 core 的对照在 core-contract.test.ts。

const host = loadTerminalHost();
const required = host.kind === "loaded" || process.env.CI !== undefined;

function differ(cols: number, rows: number) {
  if (host.kind !== "loaded") throw new Error(host.reason);
  const native = host.native.createScreenDiffer(cols, rows);
  const mirror = new ScreenMirror();
  const frames: ScreenFrame[] = [];
  return {
    mirror,
    frames,
    write(text: string) {
      native.write(new TextEncoder().encode(text));
    },
    resize(c: number, r: number) {
      native.resize(c, r);
    },
    /** 取出这一批差分帧，解码后应用到镜像；返回这一批。 */
    flush() {
      const batch = native.frames().map((bytes) => decodeScreenFrame(new Uint8Array(bytes).buffer));
      for (const frame of batch) mirror.apply(frame);
      frames.push(...batch);
      return batch;
    },
  };
}

describe.runIf(required)("原生差分器 → 镜像", () => {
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
});
