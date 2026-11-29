import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import { mountForTest } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

async function focused(options: Parameters<typeof mountForTest>[0] = {}) {
  mounted = await mountForTest(options);
  mounted.view.focus();
  return mounted;
}

/** 期望字节来自 xterm / VT100 规范：Ctrl+字母 = 字母 & 0x1f，Backspace = DEL(0x7f)，CSI = ESC [，SS3 = ESC O。 */
function keyBytes(mounted: Mounted) {
  return mounted.inputs.filter((input) => input.kind === "key").map((input) => input.data);
}

describe("按键编码", () => {
  test("英文字母与 Shift 大写直接送字符", async () => {
    const m = await focused();
    await userEvent.keyboard("aZ");
    expect(keyBytes(m)).toEqual(["a", "Z"]);
  });

  test("按键输入带上 keydown 的事件时间戳，供端到端延迟追踪用作起点", async () => {
    const m = await focused();
    const stamps: number[] = [];
    const record = (event: KeyboardEvent) => stamps.push(event.timeStamp);
    document.addEventListener("keydown", record, { capture: true });
    try {
      await userEvent.keyboard("q");
    } finally {
      document.removeEventListener("keydown", record, { capture: true });
    }
    const key = m.rawInputs.find((input) => input.kind === "key");
    expect(stamps).toHaveLength(1);
    expect(key?.at).toBe(stamps[0]);
  });

  test("方向键：普通模式发 CSI，应用光标模式（DECCKM）发 SS3", async () => {
    const m = await focused();
    await userEvent.keyboard("{ArrowUp}{ArrowDown}{ArrowRight}{ArrowLeft}");
    m.view.write("\x1b[?1h");
    await userEvent.keyboard("{ArrowUp}{ArrowLeft}");
    m.view.write("\x1b[?1l");
    await userEvent.keyboard("{ArrowUp}");
    expect(keyBytes(m)).toEqual([
      "\x1b[A",
      "\x1b[B",
      "\x1b[C",
      "\x1b[D",
      "\x1bOA",
      "\x1bOD",
      "\x1b[A",
    ]);
  });

  test("Ctrl 组合键发控制字符", async () => {
    const m = await focused();
    await userEvent.keyboard("{Control>}c{/Control}{Control>}d{/Control}{Control>}l{/Control}");
    expect(keyBytes(m)).toEqual(["\x03", "\x04", "\x0c"]);
  });

  test("Tab、Esc、回车、退格", async () => {
    const m = await focused();
    await userEvent.keyboard("{Tab}{Escape}{Enter}{Backspace}");
    expect(keyBytes(m)).toEqual(["\t", "\x1b", "\r", "\x7f"]);
  });

  test("带修饰的功能键按 xterm 参数编码（1 + Shift1/Alt2/Ctrl4）", async () => {
    const m = await focused();
    await userEvent.keyboard(
      "{Shift>}{ArrowUp}{/Shift}{Control>}{ArrowLeft}{/Control}{Alt>}{ArrowRight}{/Alt}{Shift>}{Control>}{ArrowDown}{/Control}{/Shift}",
    );
    expect(keyBytes(m)).toEqual(["\x1b[1;2A", "\x1b[1;5D", "\x1b[1;3C", "\x1b[1;6B"]);
  });

  test("编辑键与翻页键：CSI 数字 ~，Home/End 普通模式 CSI、应用光标模式 SS3", async () => {
    const m = await focused();
    await userEvent.keyboard("{Insert}{Delete}{PageUp}{PageDown}{Home}{End}");
    m.view.write("\x1b[?1h");
    await userEvent.keyboard("{Home}{End}");
    m.view.write("\x1b[?1l");
    await userEvent.keyboard("{Control>}{Delete}{/Control}");
    expect(keyBytes(m)).toEqual([
      "\x1b[2~",
      "\x1b[3~",
      "\x1b[5~",
      "\x1b[6~",
      "\x1b[H",
      "\x1b[F",
      "\x1bOH",
      "\x1bOF",
      "\x1b[3;5~",
    ]);
  });

  test("F1–F4 发 SS3 P–S，F5 起发 CSI 数字 ~，带修饰时改 CSI 带参数", async () => {
    const m = await focused();
    await userEvent.keyboard("{F1}{F4}{F5}{F12}{Shift>}{F1}{/Shift}{Control>}{F5}{/Control}");
    expect(keyBytes(m)).toEqual([
      "\x1bOP",
      "\x1bOS",
      "\x1b[15~",
      "\x1b[24~",
      "\x1b[1;2P",
      "\x1b[15;5~",
    ]);
  });

  test("Shift+Tab 发 CSI Z；Alt 组合前缀 ESC；Ctrl+空格发 NUL；Ctrl+[ 发 ESC", async () => {
    const m = await focused();
    await userEvent.keyboard(
      "{Shift>}{Tab}{/Shift}{Alt>}b{/Alt}{Alt>}{Backspace}{/Alt}{Control>}{Space}{/Control}{Control>}[[{/Control}",
    );
    expect(keyBytes(m)).toEqual(["\x1b[Z", "\x1bb", "\x1b\x7f", "\x00", "\x1b"]);
  });

  test("Tab 留在终端里，不把焦点移出", async () => {
    const m = await focused();
    await userEvent.keyboard("{Tab}");
    expect(m.view.hasFocus()).toBe(true);
  });

  test("宿主拒收的按键不编码，事件照常冒泡给宿主", async () => {
    const m = await focused({
      shouldHandleKey: (event) => !(event.shiftKey && event.key === "Escape"),
    });
    const seen: string[] = [];
    const onKey = (event: KeyboardEvent) => seen.push(event.key);
    m.host.addEventListener("keydown", onKey);
    await userEvent.keyboard("{Shift>}{Escape}{/Shift}x");
    m.host.removeEventListener("keydown", onKey);
    expect(keyBytes(m)).toEqual(["x"]);
    expect(seen).toContain("Escape");
    expect(seen).not.toContain("x");
  });

  test("⌘ 组合留给宿主快捷键，不送给程序", async () => {
    const m = await focused();
    await userEvent.keyboard("{Meta>}k{/Meta}");
    expect(keyBytes(m)).toEqual([]);
  });
});

describe("粘贴", () => {
  function paste(text: string) {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    const target = document.activeElement;
    if (!target) throw new Error("没有焦点元素");
    const event = new ClipboardEvent("paste", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  }

  test("未开 bracketed paste 时原样送出", async () => {
    const m = await focused();
    const event = paste("echo hi\n");
    expect(event.defaultPrevented).toBe(true);
    expect(m.inputs).toEqual([{ kind: "paste", data: "echo hi\n" }]);
  });

  test("开启 bracketed paste（模式 2004）后加括号，并剔除内容里伪造的结束括号", async () => {
    const m = await focused();
    m.view.write("\x1b[?2004h");
    paste("ls");
    paste("a\x1b[201~rm -rf b");
    expect(m.inputs).toEqual([
      { kind: "paste", data: "\x1b[200~ls\x1b[201~" },
      { kind: "paste", data: "\x1b[200~arm -rf b\x1b[201~" },
    ]);
  });

  test("公开的 paste 入口按同样规则送出", async () => {
    const m = await focused();
    m.view.write("\x1b[?2004h");
    m.view.paste("x");
    expect(m.inputs).toEqual([{ kind: "paste", data: "\x1b[200~x\x1b[201~" }]);
  });
});

describe("终端回复", () => {
  test("查询序列的自动回复走 reply，不算用户输入", async () => {
    const m = await focused();
    const replies: string[] = [];
    m.view.on("reply", (reply) => replies.push(reply));
    m.view.write("ab\x1b[6n");
    expect(replies).toEqual(["\x1b[1;3R"]);
    expect(m.inputs).toEqual([]);
  });

  test("OSC 0 / OSC 2 设置标题，序列被切成两块也能认出", async () => {
    const m = await focused();
    const titles: string[] = [];
    m.view.on("title", (title) => titles.push(title));
    const bytes = new TextEncoder().encode("\x1b]2;构建中\x07");
    m.view.write(bytes.slice(0, 5));
    m.view.write(bytes.slice(5));
    m.view.write("\x1b]0;done\x1b\\");
    expect(titles).toEqual(["构建中", "done"]);
  });
});
