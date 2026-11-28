import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

// iOS 终端输入法（SIGO-150）：候选框几何与硬件键盘按键路由在 expo-libghostty patch 的
// Swift 文件里，这里用 swiftc 把它们和固定用例一起编译运行，对照手算的期望值。
// 几何用例的格子 8×16pt，光标在第 3 列、第 2 行，所以光标格的左上角是 (24, 32)。
const require = createRequire(import.meta.url);
const libghostty = dirname(require.resolve("expo-libghostty/package.json"));
const sharedDir = join(libghostty, "ios/vendor/GhosttyTerminal/Platform/Shared");
const swiftSources = ["TerminalIMEGeometry.swift", "TerminalIMEKeyRouting.swift"].map((name) =>
  join(sharedDir, name),
);
const casesSource = join(import.meta.dirname, "fixtures/ime-geometry/main.swift");

let workDir;
let results;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "sigo-ime-geometry-"));
  const binary = join(workDir, "ime-geometry");
  // 用例文件名必须是 main.swift，swiftc 才允许它带顶层代码。
  execFileSync("swiftc", ["-o", binary, ...swiftSources, casesSource], {
    stdio: "pipe",
  });
  results = JSON.parse(execFileSync(binary, { encoding: "utf8" }));
}, 120_000);

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

describe("iOS 终端 IME 候选框矩形", () => {
  test("没有预编辑串时，光标矩形就是光标所在格子，不下移一行、不右移半格", () => {
    expect(results.emptyCaret).toEqual([24, 32, 8, 16]);
  });

  test("拼音预编辑串里的光标按 ASCII 每字 1 格右移，不受 Ghostty 返回的 width 影响", () => {
    expect(results.asciiCaretEnd).toEqual([40, 32, 8, 16]);
  });

  test("宽字符每个占 2 格", () => {
    expect(results.wideCaretMiddle).toEqual([40, 32, 8, 16]);
    expect(results.wideCaretEnd).toEqual([56, 32, 8, 16]);
    expect(results.mixedCaretEnd).toEqual([56, 32, 8, 16]);
  });

  test("UTF-16 代理对组成的 emoji 只算一个 2 格字符", () => {
    expect(results.emojiCaretEnd).toEqual([40, 32, 8, 16]);
  });

  test("firstRect 覆盖预编辑范围的显示宽度", () => {
    expect(results.wideMarkedRect).toEqual([24, 32, 32, 16]);
    expect(results.wideSecondCharRect).toEqual([40, 32, 16, 16]);
    expect(results.emptyRangeRect).toEqual([32, 32, 2, 16]);
  });

  test("点按位置换算回 UTF-16 下标时按显示宽度落到字符起点", () => {
    expect(results.indexInsideSecondWide).toBe(1);
    expect(results.indexBeforeFirst).toBe(0);
    expect(results.indexPastEnd).toBe(2);
    expect(results.indexAfterEmoji).toBe(2);
  });
});

describe("iPad 外接键盘按键交给系统输入法", () => {
  test("拼音等组字输入法下，未组字时字母交给输入法，其余键照常直送终端", () => {
    expect(results.routing.pinyinLetter).toBe(true);
    expect(results.routing.pinyinShiftLetter).toBe(true);
    expect(results.routing.pinyinReturnIdle).toBe(false);
    expect(results.routing.pinyinDigitIdle).toBe(false);
  });

  test("组字中空格、退格等编辑键都归输入法，不漏到终端", () => {
    expect(results.routing.pinyinSpaceComposing).toBe(true);
    expect(results.routing.pinyinBackspaceComposing).toBe(true);
  });

  test("Control / Command 组合键始终直送终端", () => {
    expect(results.routing.pinyinControlLetter).toBe(false);
    expect(results.routing.pinyinCommandComposing).toBe(false);
  });

  test("只有中日韩组字输入法才接管，英文或未知输入法不变", () => {
    expect(results.routing.japaneseLetter).toBe(true);
    expect(results.routing.koreanLetter).toBe(true);
    expect(results.routing.englishLetter).toBe(false);
    expect(results.routing.unknownLanguage).toBe(false);
  });
});
