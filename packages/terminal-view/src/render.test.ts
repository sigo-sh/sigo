import { afterEach, describe, expect, test } from "vitest";

import {
  cellHasColor,
  cellIsBlank,
  mountForTest,
  nextFrame,
  TEST_THEME,
} from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

describe("画面", () => {
  test("写入含颜色、宽字符、换行的字节后画在对应格子", async () => {
    mounted = await mountForTest();
    const { host, view } = mounted;
    // 第 0 行：红色 R；第 1 行：宽字符「中」占第 0、1 两格，第 2 格空；第 2 行第 0 格：默认前景 x。
    view.write(new TextEncoder().encode("\x1b[31mR\x1b[0m\r\n中\r\nx"));
    await nextFrame();

    expect(cellHasColor(host, view, 0, 0, TEST_THEME.red)).toBe(true);
    expect(cellIsBlank(host, view, 1, 0)).toBe(true);

    expect(cellIsBlank(host, view, 0, 1)).toBe(false);
    expect(cellIsBlank(host, view, 1, 1)).toBe(false);
    expect(cellIsBlank(host, view, 2, 1)).toBe(true);

    expect(cellHasColor(host, view, 0, 2, TEST_THEME.foreground)).toBe(true);
    expect(cellHasColor(host, view, 0, 2, TEST_THEME.red)).toBe(false);
    expect(cellIsBlank(host, view, 0, 3)).toBe(true);
  });
});
