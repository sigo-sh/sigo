import { expect, test, vi } from "vitest";

import { ghosttyOf } from "./engine.ts";
import { frameCells } from "./frame-cells.ts";
import { loadTerminalEngine } from "./index.ts";

// 适配对象和 ghostty-web 原生 getLine 逐行给出同样的格子，但一帧只从 wasm 取一次视口。
test("一帧只取一次视口，逐行格子与原生 getLine 相同", async () => {
  const terminal = ghosttyOf(await loadTerminalEngine()).createTerminal(40, 12);
  try {
    terminal.write("\x1b[31mred\x1b[0m 中文 plain\r\n第二行 \x1b[1mbold\x1b[0m\r\n");
    for (let row = 0; row < 30; row += 1) terminal.write(`line ${row}\r\n`);
    const expected = Array.from({ length: 12 }, (_, y) => terminal.getLine(y));
    const viewport = vi.spyOn(terminal, "getViewport");
    const frame = frameCells(terminal);
    const lines = Array.from({ length: 12 }, (_, y) => frame.getLine(y));
    expect(lines).toEqual(expected);
    expect(viewport).toHaveBeenCalledTimes(1);
    expect(frame.getLine(-1)).toBeNull();
    expect(frame.getLine(12)).toBeNull();
    // 返回的是副本：改它不影响下一行或下一帧。
    lines[0]![0]!.codepoint = 0;
    expect(frameCells(terminal).getLine(0)).toEqual(expected[0]);
  } finally {
    terminal.free();
  }
});
