import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decodeHostFrame, type ScreenFrame } from "./frame.ts";
import { ScreenMirror } from "./mirror.ts";
import { loadTerminalHost, type TerminalEndReason } from "./native.ts";

// Host 契约（SIGO-179，SIGO-175「接缝 2」）：Host 接隔离的真实 core，把差分帧应用到参考镜像，屏幕文字必须与
// core 自己读出的屏幕（`hc read`，即 terminal.read）一致。覆盖首画与连续增量。
// 需要真实 hc：按现有约定由 SIGO_TEST_HC（hc 的绝对路径）门控；临时 HOME/XDG、显式 HC_SOCKET，结束时停掉 core。

const hc = process.env.SIGO_TEST_HC;
const host = loadTerminalHost();

// 程序：先画一屏带颜色、粗体、中文与宽字符的首画，之后每收到一行就以不同颜色回显一行。
const PROGRAM = String.raw`
import sys
sys.stdout.write("\x1b]2;contract\x07\x1b[1;32mready\x1b[0m 中文 \x1b[38;2;10;20;30mrgb\x1b[0m\r\n")
sys.stdout.flush()
n = 0
for line in sys.stdin:
    sys.stdout.write("\x1b[3%dm%d: %s\x1b[0m\r\n" % (n % 8, n, line.strip()))
    sys.stdout.flush()
    n += 1
`;

describe.runIf(hc && host.kind === "loaded")("Host 接真实 core 的差分契约", () => {
  let root: string;
  let env: Record<string, string>;
  let address: string;
  let coreId: string;
  const run = (...args: string[]) =>
    execFileSync(hc ?? "hc", args, { env, cwd: root, encoding: "utf8", timeout: 10_000 });

  beforeAll(() => {
    root = mkdtempSync("/tmp/hbhost-");
    env = {
      PATH: process.env.PATH ?? "",
      HOME: root,
      HC_SESSION: "contract",
      HC_SOCKET: join(root, "core.sock"),
      XDG_RUNTIME_DIR: root,
      XDG_CONFIG_HOME: root,
      XDG_STATE_HOME: root,
      XDG_DATA_HOME: root,
      XDG_CACHE_HOME: root,
    };
    writeFileSync(join(root, "program.py"), PROGRAM);
    run("server", "start");
    const started = JSON.parse(
      run(
        "run",
        "--bg",
        "--no-parent",
        "--no-notify",
        "--name",
        "contract",
        "python3",
        join(root, "program.py"),
      ),
    ) as { address: string };
    address = started.address;
    run("wait", address, "--output", "rgb");
    coreId = (JSON.parse(run("server", "status", "--json")) as { core: { id: string } }).core.id;
  });

  afterAll(() => {
    try {
      run("server", "stop");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  /** core 自己读出的屏幕文字（去掉行尾空白与末尾空行，与镜像 text() 同一写法）。 */
  function coreScreen() {
    return coreScreenOf(address);
  }

  function coreScreenOf(terminal: string) {
    const { text } = JSON.parse(run("read", terminal, "--json")) as { text: string };
    const lines = text.split("\n").map((line) => line.trimEnd());
    while (lines.length && !lines.at(-1)) lines.pop();
    return lines.join("\n");
  }

  async function until(check: () => boolean, timeout = 5_000) {
    const deadline = Date.now() + timeout;
    while (!check() && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    return check();
  }

  it("首画与连续增量应用到镜像后，屏幕文字与 hc read 一致", async () => {
    if (host.kind !== "loaded") throw new Error(host.reason);
    const mirror = new ScreenMirror();
    const frames: ScreenFrame[] = [];
    const firstEvents: ("direct" | "machine" | "frame")[] = [];
    let ended: TerminalEndReason | undefined;
    const observation = host.native.observeTerminal(
      ["/nonexistent/other.sock", env.HC_SOCKET ?? ""],
      coreId,
      address,
      (event) => {
        if (event.kind === "end") ended = event.reason;
        else if (event.kind === "route") firstEvents.push(event.direct ? "direct" : "machine");
        else if (event.kind === "frame") {
          if (!frames.length) firstEvents.push("frame");
          // 原生订阅总带历史帧（SIGO-181，类型 4）：全部交给镜像，只把屏幕帧记下来核对顺序。
          const frame = decodeHostFrame(new Uint8Array(event.frame).buffer);
          if (frame.kind === "size" || frame.kind === "snapshot" || frame.kind === "delta")
            frames.push(frame);
          mirror.apply(frame);
        }
      },
      { reportRoute: true },
    );
    try {
      // 首画：先尺寸帧再整屏快照，内容就是 core 当前的屏幕。
      expect(await until(() => mirror.text().includes("rgb"))).toBe(true);
      expect(firstEvents).toEqual(["direct", "frame"]);
      expect(frames.slice(0, 2).map((frame) => frame.kind)).toEqual(["size", "snapshot"]);
      expect(mirror.title).toBe("contract");
      expect(mirror.text()).toBe(coreScreen());
      const firstLine = mirror.getLine(0) ?? [];
      expect(firstLine[0]?.flags).toBe(1);

      // 连续增量：每发一行程序回显一行，镜像只靠增量帧跟上。
      for (let index = 0; index < 5; index++) run("send", address, `line-${index}`);
      expect(await until(() => mirror.text().includes("4: line-4"))).toBe(true);
      expect(frames.slice(2).some((frame) => frame.kind === "delta")).toBe(true);
      expect(frames.slice(2).every((frame) => frame.kind === "delta")).toBe(true);
      expect(await until(() => mirror.text() === coreScreen())).toBe(true);
      expect(mirror.text()).toBe(coreScreen());
      expect(ended).toBeUndefined();
    } finally {
      observation.close();
    }
    expect(await until(() => ended !== undefined)).toBe(true);
    expect(ended).toBe("cancelled");
  }, 30_000);

  // SIGO-180：接管与这次按键连着发，Host 在同一条 core 连接上按序写——先按本窗格网格 attach active
  // （PTY 尺寸随之改变），再写按键；放开后再输入不发出。程序收到 SIGWINCH 时报尺寸、每收到一行回显一行。
  it("接管与按键连着发：PTY 先调整到本窗格网格再收到按键；放开后的输入报 unsent", async () => {
    if (host.kind !== "loaded") throw new Error(host.reason);
    writeFileSync(
      join(root, "sized.py"),
      [
        "import os, signal, sys",
        "def size(*_):",
        "    cols, rows = os.get_terminal_size(0)",
        "    sys.stdout.write('size %dx%d\\r\\n' % (cols, rows)); sys.stdout.flush()",
        "signal.signal(signal.SIGWINCH, size)",
        "size()",
        "for line in sys.stdin:",
        "    sys.stdout.write('got %s\\r\\n' % line.strip()); sys.stdout.flush()",
      ].join("\n"),
    );
    const sized = JSON.parse(
      run("run", "--bg", "--no-parent", "--no-notify", "python3", join(root, "sized.py")),
    ) as { address: string };
    run("wait", sized.address, "--output", "size");
    const mirror = new ScreenMirror();
    const events: unknown[] = [];
    const observation = host.native.observeTerminal(
      [env.HC_SOCKET ?? ""],
      coreId,
      sized.address,
      (event) => {
        if (event.kind === "frame")
          mirror.apply(decodeHostFrame(new Uint8Array(event.frame).buffer));
        else events.push(event);
      },
    );
    try {
      expect(await until(() => mirror.text().includes("size"))).toBe(true);
      const sentAt = Date.now();
      observation.take(101, 31, 41);
      observation.input(1, new TextEncoder().encode("你好\r"));
      expect(await until(() => mirror.text().includes("got 你好"))).toBe(true);
      const text = mirror.text();
      expect(text.indexOf("size 101x31")).toBeGreaterThan(-1);
      expect(text.indexOf("size 101x31")).toBeLessThan(text.indexOf("got 你好"));
      expect(events[0]).toMatchObject({ kind: "control", state: "active", takeId: 41 });
      const written = events[1] as { kind: string; seq: number; at: number };
      expect(written).toMatchObject({ kind: "written", seq: 1 });
      expect(written.at).toBeGreaterThanOrEqual(sentAt - 1);
      expect(written.at).toBeLessThan(sentAt + 2_000);

      // 接管中再改尺寸，走同一个 active 通道。
      observation.resize(90, 25);
      expect(await until(() => mirror.text().includes("size 90x25"))).toBe(true);

      observation.release();
      observation.input(2, new TextEncoder().encode("late\r"));
      expect(
        await until(() => events.some((event) => JSON.stringify(event).includes('"unsent"'))),
      ).toBe(true);
      expect(events.at(-1)).toEqual({ kind: "unsent", seq: 2 });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(mirror.text()).not.toContain("got late");
      // 放开不改 PTY 尺寸：仍是最后一次接管的网格。
      expect(coreScreenOf(sized.address)).toContain("size 90x25");
    } finally {
      observation.close();
    }
  }, 30_000);

  it("语义化按键由 Host 按程序此刻的模式编码（SIGO-186）：程序收到的字节随应用光标模式与 kitty 协议变化", async () => {
    if (host.kind !== "loaded") throw new Error(host.reason);
    // 程序进 raw 模式，把每次读到的字节按十六进制回显；收到 a 打开应用光标模式，收到 k 推入 kitty disambiguate。
    writeFileSync(
      join(root, "keys.py"),
      [
        "import os, sys, tty",
        "tty.setraw(0)",
        "sys.stdout.write('ready\\r\\n'); sys.stdout.flush()",
        "while True:",
        "    data = os.read(0, 1024)",
        "    if not data: break",
        "    sys.stdout.write('keys %s\\r\\n' % data.hex())",
        "    if data == b'a': sys.stdout.write('\\x1b[?1hmode app\\r\\n')",
        "    if data == b'k': sys.stdout.write('\\x1b[>1umode kitty\\r\\n')",
        "    sys.stdout.flush()",
      ].join("\n"),
    );
    const probe = JSON.parse(
      run("run", "--bg", "--no-parent", "--no-notify", "python3", join(root, "keys.py")),
    ) as { address: string };
    run("wait", probe.address, "--output", "ready");
    const mirror = new ScreenMirror();
    const results: unknown[] = [];
    const observation = host.native.observeTerminal(
      [env.HC_SOCKET ?? ""],
      coreId,
      probe.address,
      (event) => {
        if (event.kind === "frame")
          mirror.apply(decodeHostFrame(new Uint8Array(event.frame).buffer));
        else if (event.kind === "written" || event.kind === "unsent") results.push(event);
      },
    );
    let seq = 0;
    const key = (code: string, mods = 0, text?: string) =>
      observation.key(seq++, { action: "press", code, mods, ...(text && { text }) });
    const shows = (line: string) => until(() => mirror.text().split("\n").includes(line));
    try {
      expect(await shows("ready")).toBe(true);
      expect(mirror.kittyKeyboardFlags).toBe(0);
      observation.take(80, 24, 41);
      key("ArrowUp");
      expect(await shows("keys 1b5b41")).toBe(true);
      key("KeyC", 2, "c");
      expect(await shows("keys 03")).toBe(true);
      key("KeyA", 0, "a");
      expect(await shows("mode app")).toBe(true);
      key("ArrowUp");
      expect(await shows("keys 1b4f41")).toBe(true);
      key("KeyK", 0, "k");
      expect(await shows("mode kitty")).toBe(true);
      expect(mirror.kittyKeyboardFlags).toBe(1);
      key("Escape");
      expect(await shows("keys 1b5b323775")).toBe(true);
      key("KeyC", 2, "c");
      expect(await shows("keys 1b5b39393b3575")).toBe(true);
      // legacy 下没有输出的松开同样按序号报 written（kitty 只开了 disambiguate，不报松开）。
      observation.key(seq++, { action: "release", code: "KeyA", mods: 0 });
      expect(await until(() => results.length === seq)).toBe(true);
      expect(results.every((result) => (result as { kind: string }).kind === "written")).toBe(true);

      // 用新订阅重连同一个 PTY：首画直接带当前模式，此时还未向 PTY 写入新输入。
      const restored = new ScreenMirror();
      const reconnected = host.native.observeTerminal(
        [env.HC_SOCKET ?? ""],
        coreId,
        probe.address,
        (event) => {
          if (event.kind === "frame")
            restored.apply(decodeHostFrame(new Uint8Array(event.frame).buffer));
        },
      );
      try {
        expect(await until(() => restored.text().includes("mode kitty"))).toBe(true);
        expect(restored.kittyKeyboardFlags).toBe(1);
      } finally {
        reconnected.close();
      }
    } finally {
      observation.close();
    }
  }, 30_000);

  it("附加内容（SIGO-193）：kitty 查询经接管通道应答、格子像素经 FACTS 回答像素查询、放置的图片到镜像、OSC 52 出剪贴板帧、焦点上报", async () => {
    if (host.kind !== "loaded") throw new Error(host.reason);
    // 程序进 raw 模式回显收到的字节；按收到的字母发 kitty 查询、像素尺寸查询、放图、写剪贴板或打开焦点上报。
    writeFileSync(
      join(root, "extras.py"),
      [
        "import os, sys, tty",
        "tty.setraw(0)",
        "w = sys.stdout.write",
        "w('ready\\r\\n'); sys.stdout.flush()",
        "while True:",
        "    data = os.read(0, 1024)",
        "    if not data: break",
        "    w('keys %s\\r\\n' % data.hex())",
        "    if data == b'q': w('\\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\\x1b\\\\')",
        "    if data == b's': w('\\x1b[14t')",
        "    if data == b'p': w('\\x1b_Gi=7,a=T,f=32,s=2,v=1,c=2,r=1,q=2;/wAA/wD/AP8=\\x1b\\\\placed\\r\\n')",
        "    if data == b'c': w('\\x1b]52;c;5L2g5aW9\\x07copied\\r\\n')",
        "    if data == b'f': w('\\x1b[?1004hmode focus\\r\\n')",
        "    sys.stdout.flush()",
      ].join("\n"),
    );
    const probe = JSON.parse(
      run("run", "--bg", "--no-parent", "--no-notify", "python3", join(root, "extras.py")),
    ) as { address: string };
    run("wait", probe.address, "--output", "ready");
    const mirror = new ScreenMirror();
    const clipboard: string[] = [];
    const observation = host.native.observeTerminal(
      [env.HC_SOCKET ?? ""],
      coreId,
      probe.address,
      (event) => {
        if (event.kind !== "frame") return;
        const frame = decodeHostFrame(new Uint8Array(event.frame).buffer);
        if (frame.kind === "clipboard") clipboard.push(frame.text);
        else mirror.apply(frame);
      },
      { extras: true },
    );
    let seq = 0;
    const type = (text: string) => observation.input(seq++, new TextEncoder().encode(text));
    const shows = (needle: string) => until(() => mirror.text().includes(needle));
    try {
      expect(await shows("ready")).toBe(true);
      observation.cell(9, 18);
      observation.take(80, 24, 41);
      // kitty 查询：Host 的 VT 应答 OK（ESC _ G i=31;OK ESC \），经接管通道交给 core 转给程序。
      type("q");
      expect(await shows("1b5f47693d33313b4f4b1b5c")).toBe(true);
      // 像素尺寸查询（CSI 14 t）：core 按 FACTS 的格子像素回答 24×18 高、80×9 宽。
      type("s");
      expect(await shows("1b5b343b3433323b37323074")).toBe(true);
      type("p");
      expect(await shows("placed")).toBe(true);
      expect(await until(() => mirror.images().placements.length === 1)).toBe(true);
      expect(mirror.images().placements[0]).toMatchObject({ width: 18, height: 18 });
      expect([...(mirror.images().placements[0]?.image.rgba ?? [])]).toEqual([
        255, 0, 0, 255, 0, 255, 0, 255,
      ]);
      type("c");
      expect(await shows("copied")).toBe(true);
      expect(await until(() => clipboard.length === 1)).toBe(true);
      expect(clipboard).toEqual(["你好"]);
      type("f");
      expect(await shows("mode focus")).toBe(true);
      observation.focus(false);
      expect(await shows("keys 1b5b4f")).toBe(true);
      observation.focus(true);
      expect(await shows("keys 1b5b49")).toBe(true);
    } finally {
      observation.close();
    }
  }, 30_000);

  it("core id 对不上或终端不存在时以 unavailable 结束", async () => {
    if (host.kind !== "loaded") throw new Error(host.reason);
    const ends: TerminalEndReason[] = [];
    host.native.observeTerminal([env.HC_SOCKET ?? ""], "not-this-core", address, (event) => {
      if (event.kind === "end") ends.push(event.reason);
    });
    host.native.observeTerminal([env.HC_SOCKET ?? ""], coreId, "t999", (event) => {
      if (event.kind === "end") ends.push(event.reason);
    });
    expect(await until(() => ends.length === 2)).toBe(true);
    expect(ends).toEqual(["unavailable", "unavailable"]);
  }, 30_000);

  it("程序退出时 core 关流，订阅以 closed 结束，最后一屏已送到", async () => {
    if (host.kind !== "loaded") throw new Error(host.reason);
    const short = JSON.parse(
      run(
        "run",
        "--bg",
        "--no-parent",
        "--no-notify",
        "sh",
        "-c",
        "sleep 1; printf bye; sleep 0.3",
      ),
    ) as { address: string };
    const mirror = new ScreenMirror();
    let ended: TerminalEndReason | undefined;
    host.native.observeTerminal([env.HC_SOCKET ?? ""], coreId, short.address, (event) => {
      if (event.kind === "end") ended = event.reason;
      else if (event.kind === "frame")
        mirror.apply(decodeHostFrame(new Uint8Array(event.frame).buffer));
    });
    expect(await until(() => ended !== undefined, 10_000)).toBe(true);
    expect(ended).toBe("closed");
    expect(mirror.text()).toContain("bye");
  }, 30_000);
});
