import type { TerminalKeyEvent } from "@sigo/terminal-host/client";
import type { TerminalCell, TerminalPrediction } from "@sigo/terminal-view";
import { describe, expect, it } from "vitest";

import { LocalEcho, type LocalEchoScreen } from "./local-echo.ts";

/** 替身屏幕：按行存文字，光标可设；只实现预测要读的那几样。 */
function fakeScreen(cols = 20, rows = 4) {
  const lines = Array.from({ length: rows }, () => " ".repeat(cols));
  const cursor = { x: 0, y: 0, visible: true };
  const cell = (char: string): TerminalCell => ({
    codepoint: char === " " ? 0 : (char.codePointAt(0) ?? 0),
    fg_r: 0,
    fg_g: 0,
    fg_b: 0,
    bg_r: 0,
    bg_g: 0,
    bg_b: 0,
    flags: 0,
    width: 1,
    hyperlink_id: 0,
    grapheme_len: 0,
  });
  const screen: LocalEchoScreen = {
    getCursor: () => ({ ...cursor }),
    getDimensions: () => ({ cols, rows }),
    getLine: (y) => (lines[y] ? lines[y].split("").map(cell) : null),
    getGraphemeString: (y, x) => lines[y]?.[x] ?? "",
  };
  return {
    screen,
    /** 程序回显：在光标处写字并右移光标（像 shell 的行编辑）。 */
    echo(text: string) {
      for (const char of text) {
        const line = lines[cursor.y] ?? "";
        lines[cursor.y] = line.slice(0, cursor.x) + char + line.slice(cursor.x + 1);
        cursor.x += 1;
      }
    },
    moveTo(x: number, y: number) {
      cursor.x = x;
      cursor.y = y;
    },
    hideCursor() {
      cursor.visible = false;
    },
  };
}

/** 可控的时钟与定时器。 */
function fakeClock() {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 1;
  return {
    now: () => now,
    setTimer: (run: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
  };
}

const press = (text: string, mods = 0): TerminalKeyEvent => ({
  action: "press",
  code: `Key${text.toUpperCase()}`,
  mods,
  text,
});
const key = (code: string, mods = 0): TerminalKeyEvent => ({ action: "press", code, mods });

/** 屏幕上叠了哪些预测字（按列），没有为空串。 */
function shown(prediction: TerminalPrediction | null) {
  return prediction?.cells.map((cell) => cell.text).join("") ?? "";
}

/**
 * 搭一套「远程」：每次按键分到递增序号；`written` 模拟回执在一个往返后到达。
 * 默认先用一次不预测的按键（Enter）量出往返，让预测处于启用状态。
 */
function setup({ rtt = 150, warm = true }: { rtt?: number; warm?: boolean } = {}) {
  const terminal = fakeScreen();
  const clock = fakeClock();
  const changes: (TerminalPrediction | null)[] = [];
  const echo = new LocalEcho(terminal.screen, {
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onChange: (prediction) => changes.push(prediction),
  });
  let seq = 0;
  const type = (event: TerminalKeyEvent) => {
    const id = seq++;
    echo.key(event, id);
    return id;
  };
  if (warm) {
    const id = type(key("Enter"));
    clock.advance(rtt);
    echo.written(id);
  }
  return { terminal, clock, echo, changes, type };
}

describe("本地预测回显（SIGO-191）", () => {
  it("往返低于阈值时不预测（桌面本机）", () => {
    const { echo, type, clock } = setup({ rtt: 2 });
    const a = type(press("a"));
    clock.advance(2);
    echo.written(a);
    type(press("b"));
    expect(echo.enabled).toBe(false);
    expect(echo.display()).toBeNull();
  });

  it("新一轮的第一个字只是试探：程序回显确认之前不画", () => {
    const { echo, type, terminal, clock } = setup();
    expect(echo.enabled).toBe(true);
    const a = type(press("a"));
    expect(echo.display()).toBeNull();
    clock.advance(150);
    echo.written(a);
    terminal.echo("a");
    echo.frame();
    // 确认了就从图层撤下（真实格子已经画着同一个字）。
    expect(echo.display()).toBeNull();
  });

  it("确认过的一轮里，后续按键立刻画在光标后面，光标跟到最后一个预测字之后", () => {
    const { echo, type, terminal, clock } = setup();
    const a = type(press("a"));
    clock.advance(150);
    echo.written(a);
    terminal.echo("a");
    echo.frame();
    type(press("b"));
    type(press("c"));
    expect(echo.display()).toEqual({
      cells: [
        { col: 1, row: 0, text: "b" },
        { col: 2, row: 0, text: "c" },
      ],
      cursor: { col: 3, row: 0 },
    });
  });

  /** 让一轮进入「已确认」：打一个字、回执、程序回显。 */
  function confirmRound(env: ReturnType<typeof setup>, char = "a") {
    const id = env.type(press(char));
    env.clock.advance(150);
    env.echo.written(id);
    env.terminal.echo(char);
    env.echo.frame();
  }

  it("密码提示（关了回显）：按键一直停在试探，什么都不画，宽限期后清空也不留残影", () => {
    const env = setup();
    const { echo, type, clock, changes } = env;
    const sent = [type(press("s")), type(press("e")), type(press("c"))];
    clock.advance(150);
    for (const id of sent) echo.written(id);
    echo.frame();
    clock.advance(1000);
    echo.frame();
    expect(echo.display()).toBeNull();
    expect(changes).toEqual([]);
    // 回车后新的一轮照样从试探开始。
    type(key("Enter"));
    type(press("x"));
    expect(echo.display()).toBeNull();
  });

  it("猜错（vim 普通模式：按 j 光标下移而不是回显）：已画的预测整批撤回，之后重新试探", () => {
    const env = setup();
    confirmRound(env);
    const { echo, type, clock, terminal, changes } = env;
    const j = type(press("j"));
    type(press("k"));
    expect(shown(echo.display())).toBe("jk");
    clock.advance(150);
    echo.written(j);
    terminal.moveTo(1, 1);
    echo.frame();
    expect(echo.display()).toBeNull();
    expect(changes.at(-1)).toBeNull();
    type(press("l"));
    expect(echo.display()).toBeNull();
  });

  it("回执到了、过了宽限期仍没回显：撤回", () => {
    const env = setup();
    confirmRound(env);
    const { echo, type, clock } = env;
    const b = type(press("b"));
    expect(shown(echo.display())).toBe("b");
    clock.advance(150);
    echo.written(b);
    echo.frame();
    expect(shown(echo.display())).toBe("b");
    clock.advance(499);
    expect(shown(echo.display())).toBe("b");
    clock.advance(1);
    expect(echo.display()).toBeNull();
  });

  it("回执之前不拿屏幕核对：格子上碰巧已是同一个字也不算确认", () => {
    const env = setup();
    confirmRound(env);
    const { echo, type, terminal } = env;
    // 光标右边本来就有字 b（行中间插入）。
    terminal.echo("b");
    terminal.moveTo(1, 0);
    type(press("b"));
    echo.frame();
    expect(shown(echo.display())).toBe("b");
  });

  it("退格撤掉最后一个还没回显的预测，光标跟着退回", () => {
    const env = setup();
    confirmRound(env);
    const { echo, type } = env;
    type(press("b"));
    type(press("c"));
    type(key("Backspace"));
    expect(echo.display()).toEqual({
      cells: [{ col: 1, row: 0, text: "b" }],
      cursor: { col: 2, row: 0 },
    });
  });

  it("Ctrl 组合与方向键开新一轮（之后的字先试探）；单按 Shift 不打断", () => {
    const env = setup();
    confirmRound(env);
    const { echo, type } = env;
    type(key("ShiftLeft", 1));
    type(press("B", 1));
    expect(shown(echo.display())).toBe("B");
    type(press("c", 2));
    type(press("d"));
    expect(shown(echo.display())).toBe("B");
    type(key("ArrowLeft"));
    type(press("e"));
    expect(shown(echo.display())).toBe("B");
  });

  it("光标藏着（TUI 自己画光标）或落在最后一列时不预测", () => {
    const env = setup();
    confirmRound(env);
    const { echo, type, terminal } = env;
    terminal.hideCursor();
    type(press("b"));
    expect(echo.display()).toBeNull();

    const wide = setup();
    confirmRound(wide);
    wide.terminal.moveTo(19, 0);
    wide.type(press("z"));
    expect(wide.echo.display()).toBeNull();
  });

  it("宽字符、表情与组合字素不预测（并开新一轮）；单码点的拉丁字母照常预测", () => {
    for (const text of ["你", "😀", "e\u0301"]) {
      const env = setup();
      confirmRound(env);
      env.type(press(text));
      env.type(press("b"));
      expect(env.echo.display()).toBeNull();
    }
    const latin = setup();
    confirmRound(latin);
    latin.type(press("\u00e9"));
    expect(shown(latin.echo.display())).toBe("\u00e9");
  });

  it("没送出（unsent）与改尺寸都撤回全部预测", () => {
    const env = setup();
    confirmRound(env);
    const b = env.type(press("b"));
    expect(shown(env.echo.display())).toBe("b");
    env.echo.unsent(b);
    expect(env.echo.display()).toBeNull();

    const other = setup();
    confirmRound(other);
    other.type(press("c"));
    other.echo.reset();
    expect(other.echo.display()).toBeNull();
  });

  it("往返回落到 20ms 以下才停止预测（滞回）", () => {
    const env = setup({ rtt: 40 });
    expect(env.echo.enabled).toBe(true);
    for (let index = 0; index < 4; index++) {
      const id = env.type(key("ArrowUp"));
      env.clock.advance(25);
      env.echo.written(id);
    }
    expect(env.echo.enabled).toBe(true);
    for (let index = 0; index < 30; index++) {
      const id = env.type(key("ArrowUp"));
      env.clock.advance(1);
      env.echo.written(id);
    }
    expect(env.echo.enabled).toBe(false);
  });
});
