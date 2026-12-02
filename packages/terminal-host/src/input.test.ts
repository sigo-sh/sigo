import { describe, expect, it } from "vitest";

import {
  TERMINAL_KEY_MODS,
  terminalHostRequestSchema,
  type TerminalKeyEvent,
  type TerminalMouseEvent,
} from "./contract.ts";
import { loadTerminalHost } from "./native.ts";

// 按键编码迁到 Host（SIGO-186）：渲染端发语义化事件，Host 按自己那份 VT 此刻的模式编码。
// 期望字节逐条取自 packages/terminal-view/src/keyboard.test.ts、mouse.test.ts（改造前 ghostty-web 编码器的期望，
// 来源 xterm ctlseqs / VT100），kitty 部分取自 kitty 键盘协议文档；不由被测代码推导。

const host = loadTerminalHost();
const required = host.kind === "loaded" || process.env.CI !== undefined;
const { shift: SHIFT, ctrl: CTRL, alt: ALT } = TERMINAL_KEY_MODS;

function differ() {
  if (host.kind !== "loaded") throw new Error(host.reason);
  const native = host.native.createScreenDiffer(20, 4);
  const decoder = new TextDecoder();
  return {
    write: (text: string) => native.write(new TextEncoder().encode(text)),
    key: (event: TerminalKeyEvent) => decoder.decode(native.encodeKey(event)),
    mouse: (event: TerminalMouseEvent) => decoder.decode(native.encodeMouse(event)),
  };
}

function press(code: string, mods = 0, text?: string): TerminalKeyEvent {
  return { action: "press", code, mods, ...(text !== undefined && { text }) };
}

/** 格子 8×16 像素，点在第 `col` 列、第 `row` 行的中间。 */
function at(
  action: TerminalMouseEvent["action"],
  button: TerminalMouseEvent["button"],
  col: number,
  row: number,
  mods = 0,
): TerminalMouseEvent {
  return {
    action,
    ...(button && { button }),
    mods,
    x: col * 8 + 4,
    y: row * 16 + 8,
    cellWidth: 8,
    cellHeight: 16,
  };
}

describe.runIf(required)("Host 按键编码（与 terminal-view 原期望一致）", () => {
  it("英文字母与 Shift 大写直接送字符", () => {
    const d = differ();
    expect([d.key(press("KeyA", 0, "a")), d.key(press("KeyZ", SHIFT, "Z"))]).toEqual(["a", "Z"]);
  });

  it("Ctrl 组合的字节按实际布局字符编码", () => {
    const d = differ();
    expect(d.key({ ...press("KeyV", CTRL, "k"), unshifted: 107 })).toBe("\x0b");
    expect(d.key({ ...press("KeyC", CTRL, "v"), unshifted: 118 })).toBe("\x16");
    d.write("\x1b[>1u");
    expect(d.key({ ...press("KeyC", CTRL, "v"), unshifted: 118 })).toBe("\x1b[118;5u");
  });

  it("方向键：普通模式发 CSI，应用光标模式（DECCKM）发 SS3", () => {
    const d = differ();
    const sent = ["ArrowUp", "ArrowDown", "ArrowRight", "ArrowLeft"].map((code) =>
      d.key(press(code)),
    );
    d.write("\x1b[?1h");
    sent.push(d.key(press("ArrowUp")), d.key(press("ArrowLeft")));
    d.write("\x1b[?1l");
    sent.push(d.key(press("ArrowUp")));
    expect(sent).toEqual(["\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D", "\x1bOA", "\x1bOD", "\x1b[A"]);
  });

  it("Ctrl 组合键发控制字符", () => {
    const d = differ();
    expect(
      ["c", "d", "l"].map((letter) => d.key(press(`Key${letter.toUpperCase()}`, CTRL, letter))),
    ).toEqual(["\x03", "\x04", "\x0c"]);
  });

  it("Tab、Esc、回车、退格", () => {
    const d = differ();
    expect(["Tab", "Escape", "Enter", "Backspace"].map((code) => d.key(press(code)))).toEqual([
      "\t",
      "\x1b",
      "\r",
      "\x7f",
    ]);
  });

  it("Alt 组合按 ESC 前缀送出", () => {
    expect(differ().key(press("KeyB", ALT, "b"))).toBe("\x1bb");
  });
});

describe.runIf(required)("Host 按键编码：kitty 键盘协议", () => {
  it.each([
    ["ArrowLeft", ALT, "word-left", "\x1bb"],
    ["ArrowRight", ALT, "word-right", "\x1bf"],
    ["Backspace", ALT, "delete-word", "\x17"],
    ["ArrowLeft", TERMINAL_KEY_MODS.super, "line-start", "\x01"],
    ["ArrowRight", TERMINAL_KEY_MODS.super, "line-end", "\x05"],
    ["Backspace", TERMINAL_KEY_MODS.super, "delete-line", "\x15"],
  ] as const)("传统编辑 %s 发送声明的输入，松开不发送", (code, mods, legacyEdit, bytes) => {
    const d = differ();
    const edit = { code, mods, legacyEdit };
    expect(d.key({ ...edit, action: "press" })).toBe(bytes);
    expect(d.key({ ...edit, action: "release" })).toBe("");
  });

  it("同一编辑请求到达 Host 时用活动屏模式决定替换还是保留原键", () => {
    const d = differ();
    const event: TerminalKeyEvent = { ...press("ArrowLeft", ALT), legacyEdit: "word-left" };
    expect(d.key(event)).toBe("\x1bb");
    d.write("\x1b[>11u");
    expect(d.key(event)).toBe(d.key(press("ArrowLeft", ALT)));
    expect(d.key(event)).not.toBe("\x1bb");
  });

  it("全部键、事件类型和关联文字按同一个活动屏栈编码", () => {
    const d = differ();
    d.write("\x1b[>1u\x1b[>31u");
    const shifted = { code: "KeyA", mods: SHIFT, unshifted: 97 };
    expect([
      d.key({ ...shifted, action: "press", text: "A" }),
      d.key({ ...shifted, action: "repeat", text: "A" }),
      d.key({ ...shifted, action: "release" }),
    ]).toEqual(["\x1b[97:65;2;65u", "\x1b[97:65;2:2;65u", "\x1b[97;2:3u"]);
    d.write("\x1b[?1049h");
    expect(d.key(press("KeyC", CTRL, "c"))).toBe("\x03");
    d.write("\x1b[?1049l\x1b[<u");
    expect(d.key(press("KeyC", CTRL, "c"))).toBe("\x1b[99;5u");
  });

  it("程序推入 disambiguate 后 Esc 与 Ctrl 组合改发 CSI u，弹出后回到原样", () => {
    const d = differ();
    d.write("\x1b[>1u");
    expect([
      d.key(press("Escape")),
      d.key(press("KeyC", CTRL, "c")),
      d.key(press("KeyA", 0, "a")),
    ]).toEqual(["\x1b[27u", "\x1b[99;5u", "a"]);
    d.write("\x1b[<u");
    expect(d.key(press("Escape"))).toBe("\x1b");
  });

  it("报事件类型时松开与连发带事件类型；没开时松开不产生输出", () => {
    const d = differ();
    expect(d.key({ action: "release", code: "KeyA", mods: 0 })).toBe("");
    d.write("\x1b[>3u");
    expect(d.key({ action: "release", code: "KeyA", mods: 0 })).toBe("\x1b[97;1:3u");
    expect(d.key({ action: "repeat", code: "ArrowUp", mods: 0 })).toBe("\x1b[1;1:2A");
  });

  it("全部按转义码时字母也发 CSI u，码点用不按 Shift 的那个", () => {
    const d = differ();
    d.write("\x1b[>9u");
    expect([d.key(press("KeyA", 0, "a")), d.key(press("KeyA", SHIFT, "A"))]).toEqual([
      "\x1b[97u",
      "\x1b[97;2u",
    ]);
  });
});

describe.runIf(required)("Host 鼠标编码（与 terminal-view 原期望一致）", () => {
  it("程序没开上报时不产生输出", () => {
    expect(differ().mouse(at("press", "left", 2, 1))).toBe("");
  });

  it("SGR：点击、右键 + Ctrl、滚轮", () => {
    const d = differ();
    d.write("\x1b[?1000h\x1b[?1006h");
    expect([
      d.mouse(at("press", "left", 2, 1)),
      d.mouse(at("release", "left", 2, 1)),
      d.mouse(at("press", "right", 0, 0, CTRL)),
      d.mouse(at("press", "wheelUp", 4, 2)),
      d.mouse(at("press", "wheelDown", 4, 2)),
    ]).toEqual(["\x1b[<0;3;2M", "\x1b[<0;3;2m", "\x1b[<18;1;1M", "\x1b[<64;5;3M", "\x1b[<65;5;3M"]);
  });

  it("默认 X10 字节编码", () => {
    const d = differ();
    d.write("\x1b[?1000h");
    expect([d.mouse(at("press", "left", 2, 1)), d.mouse(at("release", "left", 2, 1))]).toEqual([
      '\x1b[M #"',
      '\x1b[M##"',
    ]);
  });

  it("1002 报按住时的移动，1003 不按键也报", () => {
    const d = differ();
    d.write("\x1b[?1002h\x1b[?1006h");
    expect(d.mouse(at("motion", "left", 3, 0))).toBe("\x1b[<32;4;1M");
    expect(d.mouse(at("motion", undefined, 5, 2))).toBe("");
    d.write("\x1b[?1003h");
    expect(d.mouse(at("motion", undefined, 5, 2))).toBe("\x1b[<35;6;3M");
  });
});

describe("端口上的语义化输入请求", () => {
  it("按键与鼠标请求按 schema 校验，不合规的拒收", () => {
    const key = { kind: "key", id: "t1", seq: 3, event: press("KeyA", SHIFT, "A") };
    expect(terminalHostRequestSchema.safeParse(key).success).toBe(true);
    const mouse = { kind: "mouse", id: "t1", seq: 4, event: at("press", "left", 1, 1) };
    expect(terminalHostRequestSchema.safeParse(mouse).success).toBe(true);
    for (const event of [
      { action: "hold", code: "KeyA", mods: 0 },
      { action: "press", code: "KeyA", mods: 1 << 12 },
      { action: "press", code: "KeyA", mods: 0, text: "x".repeat(100) },
    ])
      expect(terminalHostRequestSchema.safeParse({ ...key, event }).success).toBe(false);
    expect(
      terminalHostRequestSchema.safeParse({ ...mouse, event: { ...mouse.event, cellWidth: 0 } })
        .success,
    ).toBe(false);
    expect(
      terminalHostRequestSchema.safeParse({ ...mouse, event: { ...mouse.event, button: "back" } })
        .success,
    ).toBe(false);
  });
});
