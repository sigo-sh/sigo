import { ScreenMirror } from "@sigo/terminal-host/client";
import { describe, expect, it, vi } from "vitest";

import { terminalViewHost } from "./terminal-gestures.ts";

/** Host 现有历史是序号 [100, 140)（前 100 行已被裁掉），镜像屏幕 5 行。 */
function mirror() {
  const value = new ScreenMirror(10, 5);
  value.apply({
    kind: "history",
    cols: 10,
    rows: 5,
    reset: true,
    page: false,
    oldest: 100,
    end: 140,
    first: 140,
    lines: [],
  });
  return value;
}

const range = (start: number, end: number) => ({
  start: { row: start, col: 1 },
  end: { row: end, col: 3 },
  rectangle: false,
});

describe("终端视图的 Host 选区与搜索（SIGO-192）", () => {
  it("视图行号换成 Host 序号发出，Host 的序号换回视图行号", async () => {
    const sent: unknown[] = [];
    const host = terminalViewHost(
      {
        select: (event) => {
          sent.push(event);
          return Promise.resolve({ selection: range(141, 141), clicks: 2, text: "abc" });
        },
        search: (query) => {
          sent.push(query);
          return Promise.resolve({ total: 7, matches: [range(105, 105)] });
        },
      },
      mirror(),
    );
    // 视图第 41 行 = 屏幕第 1 行（历史 40 行之后）= 序号 141。
    const outcome = await host.select({
      action: "press",
      row: 41,
      col: 2,
      x: 2.5,
      y: 1.5,
      rows: 5,
    });
    expect(sent[0]).toMatchObject({ row: 141, col: 2 });
    expect(outcome).toEqual({ selection: range(41, 41), clicks: 2, text: "abc" });
    await expect(host.search("err")).resolves.toEqual({ total: 7, matches: [range(5, 5)] });
  });

  it("网格交接期间不发送旧坐标，也不采用旧网格选区的迟到结果", async () => {
    let grid: number | undefined = 1;
    const select = vi.fn(async () => ({ selection: range(141, 141), clicks: 1 }));
    const host = terminalViewHost({ select, search: async () => null }, mirror(), () => grid);
    const gesture = { action: "press", row: 41, col: 2, x: 2.5, y: 1.5, rows: 5 } as const;
    const first = host.select(gesture);
    grid = undefined;
    const waiting = host.select(gesture);
    grid = 2;
    await expect(first).resolves.toBeNull();
    await expect(waiting).resolves.toBeNull();
    expect(select).toHaveBeenCalledTimes(1);
    await expect(host.select(gesture)).resolves.toMatchObject({ selection: range(41, 41) });
  });

  it("订阅已结束（结果为 null）时原样回 null", async () => {
    const host = terminalViewHost(
      { select: () => Promise.resolve(null), search: () => Promise.resolve(null) },
      mirror(),
    );
    await expect(host.search("x")).resolves.toBeNull();
    await expect(
      host.select({ action: "release", row: 0, col: 0, x: 0, y: 0, rows: 5 }),
    ).resolves.toBeNull();
  });
});
