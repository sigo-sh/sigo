import { beforeAll, describe, expect, it } from "vitest";

import { createKeyEncoder, type KeyEncoder } from "./input.ts";
import { loadVtModule, vtWasmPath } from "./node.ts";

// 期望字节都是终端规范里的已知字面量（xterm 传统编码、DECCKM、kitty 键盘协议 CSI u），不由实现推算。
const available = vtWasmPath() !== undefined || process.env.CI !== undefined;
let encoder: KeyEncoder;

const legacy = { cursorKeys: false, keypad: false, kittyFlags: 0 };
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

describe.skipIf(!available)("主线程按键编码（SIGO-285）", () => {
  beforeAll(async () => {
    encoder = await createKeyEncoder(await loadVtModule());
  });

  it("可打印字符原样、回车 0d、Ctrl+C 03、Backspace 7f", () => {
    expect(hex(encoder.encode({ action: "press", code: "KeyA", mods: 0, text: "a" }, legacy))).toBe(
      "61",
    );
    expect(hex(encoder.encode({ action: "press", code: "Enter", mods: 0, text: "" }, legacy))).toBe(
      "0d",
    );
    expect(hex(encoder.encode({ action: "press", code: "KeyC", mods: 2, text: "" }, legacy))).toBe(
      "03",
    );
    expect(
      hex(encoder.encode({ action: "press", code: "Backspace", mods: 0, text: "" }, legacy)),
    ).toBe("7f");
  });

  it("方向键跟随光标键模式：普通 ESC [ A，应用模式 ESC O A", () => {
    const up = { action: "press", code: "ArrowUp", mods: 0, text: "" } as const;
    expect(hex(encoder.encode(up, legacy))).toBe("1b5b41");
    expect(hex(encoder.encode(up, { ...legacy, cursorKeys: true }))).toBe("1b4f41");
  });

  it("Alt 组合按 ESC 前缀；kitty 消歧（flags 1）下 Ctrl+C 是 CSI 99;5u", () => {
    expect(hex(encoder.encode({ action: "press", code: "KeyB", mods: 4, text: "" }, legacy))).toBe(
      "1b62",
    );
    expect(
      Buffer.from(
        encoder.encode(
          { action: "press", code: "KeyC", mods: 2, text: "" },
          { ...legacy, kittyFlags: 1 },
        ),
      ).toString("latin1"),
    ).toBe("\x1b[99;5u");
  });

  it("传统模式下松开不产生字节；中文文字按 UTF-8", () => {
    expect(
      encoder.encode({ action: "release", code: "KeyA", mods: 0, text: "" }, legacy),
    ).toHaveLength(0);
    expect(
      hex(encoder.encode({ action: "press", code: "KeyN", mods: 0, text: "你" }, legacy)),
    ).toBe("e4bda0");
  });
});
