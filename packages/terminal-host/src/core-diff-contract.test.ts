import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decodeHostFrame, type HostFrame } from "./frame.ts";
import { ScreenMirror } from "./mirror.ts";
import {
  loadTerminalHost,
  type NativeObservation,
  type NativeObservationStats,
  type TerminalEndReason,
} from "./native.ts";

// Host 差分补全的契约（SIGO-181）：接隔离的真实 core，覆盖回看历史、同步输出、尺寸变化、暂停恢复与刷屏节流。
// 对照来源是 core 自己读出的屏幕与历史（`hc read --lines`，即 terminal.read）与按协议手写的期望。
// 需要真实 hc：由 SIGO_TEST_HC（hc 的绝对路径）门控；临时 HOME/XDG、显式 HC_SOCKET，结束时停掉 core。
// 刷屏实测值写到 stdout；给了 SIGO_EVIDENCE_DIR 时另存 flood.json。

const hc = process.env.SIGO_TEST_HC;
const host = loadTerminalHost();

/** 先印 `count` 行编号行（带颜色），之后每收到一行输入再印 `count` 行。 */
const HISTORY_PROGRAM = String.raw`
import sys
count = int(sys.argv[1])
n = 0
def burst():
    global n
    for _ in range(count):
        sys.stdout.write("\x1b[3%dmL%05d\x1b[0m history line\r\n" % (n % 7 + 1, n))
        n += 1
    sys.stdout.write("burst-done %d\r\n" % n)
    sys.stdout.flush()
burst()
for line in sys.stdin:
    burst()
`;

/** 用同步输出画几帧，每帧中途停顿：清屏写开始行，停 150ms，再写结束行并结束同步。 */
const SYNC_PROGRAM = String.raw`
import sys, time
time.sleep(1.0)
for n in range(6):
    sys.stdout.write("\x1b[?2026h\x1b[2J\x1b[Hstart %d\r\n" % n)
    sys.stdout.flush()
    time.sleep(0.15)
    sys.stdout.write("end %d\x1b[?2026l" % n)
    sys.stdout.flush()
    time.sleep(0.1)
sys.stdout.write("\r\nfinished\r\n")
sys.stdout.flush()
time.sleep(60)
`;

/** 尽快往外写：每行 78 个可见字符，写满 `seconds` 秒。 */
const FLOOD_PROGRAM = String.raw`
import sys, time
seconds = float(sys.argv[1])
time.sleep(1.0)
line = ("0123456789abcdefghijklmnopqrstuvwxyz" * 3)[:78] + "\r\n"
chunk = (line * 4096).encode()
out = sys.stdout.buffer
end = time.time() + seconds
while time.time() < end:
    out.write(chunk)
out.write(b"\r\nflood-done\r\n")
out.flush()
time.sleep(60)
`;

describe.runIf(hc && host.kind === "loaded")("Host 差分补全接真实 core（SIGO-181）", () => {
  let root: string;
  let env: Record<string, string>;
  let coreId: string;
  const run = (...args: string[]) =>
    execFileSync(hc ?? "hc", args, { env, cwd: root, encoding: "utf8", timeout: 20_000 });

  beforeAll(() => {
    root = mkdtempSync("/tmp/hbdiff-");
    env = {
      PATH: process.env.PATH ?? "",
      HOME: root,
      HC_SESSION: "diff",
      HC_SOCKET: join(root, "core.sock"),
      XDG_RUNTIME_DIR: root,
      XDG_CONFIG_HOME: root,
      XDG_STATE_HOME: root,
      XDG_DATA_HOME: root,
      XDG_CACHE_HOME: root,
    };
    writeFileSync(join(root, "history.py"), HISTORY_PROGRAM);
    writeFileSync(join(root, "sync.py"), SYNC_PROGRAM);
    writeFileSync(join(root, "flood.py"), FLOOD_PROGRAM);
    run("server", "start");
    coreId = (JSON.parse(run("server", "status", "--json")) as { core: { id: string } }).core.id;
  });

  afterAll(() => {
    try {
      run("server", "stop");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function start(...command: string[]): string {
    const started = JSON.parse(run("run", "--bg", "--no-parent", "--no-notify", ...command)) as {
      address: string;
    };
    return started.address;
  }

  /** core 读出的屏幕加上方 `lines` 行历史，逐行去行尾空白、去末尾空行。 */
  function coreText(address: string, lines = 0): string[] {
    const { text } = JSON.parse(run("read", address, "--json", "--lines", String(lines))) as {
      text: string;
    };
    const rows = text.split("\n").map((line) => line.trimEnd());
    while (rows.length && !rows.at(-1)) rows.pop();
    return rows;
  }

  async function until(check: () => boolean, timeout = 10_000) {
    const deadline = Date.now() + timeout;
    while (!check() && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    return check();
  }

  /** 订阅一个终端：帧应用到镜像（镜像缺历史时向这条订阅拉取），记下帧与结束原因。 */
  function subscribe(address: string, options: { paced?: boolean } = {}) {
    if (host.kind !== "loaded") throw new Error(host.reason);
    const frames: HostFrame[] = [];
    const texts: string[] = [];
    const state: { ended?: TerminalEndReason } = {};
    let observation: NativeObservation | undefined;
    const mirror = new ScreenMirror(1, 1, {
      requestHistory: (first, count) => observation?.requestHistory(first, count),
    });
    observation = host.native.observeTerminal(
      [env.HC_SOCKET ?? ""],
      coreId,
      address,
      (event) => {
        if (event.kind === "end") {
          state.ended = event.reason;
          return;
        }
        if (event.kind !== "frame") return;
        const frame = decodeHostFrame(new Uint8Array(event.frame).buffer);
        frames.push(frame);
        mirror.apply(frame);
        if (frame.kind !== "history") texts.push(mirror.text());
      },
      options,
    );
    return { mirror, frames, texts, state, observation };
  }

  /**
   * 镜像最后 `count` 行（历史接屏幕，去末尾空行）。core 的 `terminal.read` 在光标停在空的末行时会多带一行历史、
   * 少带那行空行，所以屏幕的对照按「历史接屏幕」的连续文字从底部对齐比，不按屏幕分界比。
   */
  function mirrorTail(mirror: ScreenMirror, count: number): (string | undefined)[] {
    const length = mirror.getScrollbackLength();
    const rows = [
      ...Array.from({ length: Math.min(length, count) }, (_, index) =>
        mirror.scrollbackText(length - Math.min(length, count) + index),
      ),
      ...mirror.text().split("\n"),
    ];
    while (rows.length && !rows.at(-1)) rows.pop();
    return rows.slice(-count);
  }

  /** 等镜像与 core 读出的最后一屏（加一行余量）一致；不一致时以文字差异失败。 */
  async function expectSameScreen(mirror: ScreenMirror, address: string, timeout = 10_000) {
    const count = mirror.getDimensions().rows + 1;
    const core = () => coreText(address, count).slice(-count);
    await until(
      () => JSON.stringify(mirrorTail(mirror, count)) === JSON.stringify(core()),
      timeout,
    );
    expect(mirrorTail(mirror, count)).toEqual(core());
  }

  /**
   * 镜像的全部历史接屏幕与 core 的历史接屏幕从底部对齐后，两边都有的部分逐行一致（屏幕分界见 {@link mirrorTail}）。
   * 两边保留的历史长度各按自己的上限（Host 按行数、core 按字节），所以只比重叠部分；返回镜像那一份。
   */
  async function expectSameHistory(mirror: ScreenMirror, address: string) {
    const ours = (await mirrorText(mirror)) ?? [];
    const core = coreText(address, mirror.getScrollbackLength() + 1);
    const overlap = Math.min(ours.length, core.length);
    expect(overlap).toBeGreaterThan(0);
    expect(core.slice(-overlap)).toEqual(ours.slice(-overlap));
    return { ours, core };
  }

  /** 等 core 屏幕上出现 `text`（`hc wait --output` 只认等待开始之后的输出，发完输入再等会错过）。 */
  async function coreShows(address: string, text: string) {
    expect(await until(() => coreText(address).join("\n").includes(text), 20_000)).toBe(true);
  }

  /** 镜像的全部历史行加屏幕（历史缺的行先拉，等到齐）。 */
  async function mirrorText(mirror: ScreenMirror): Promise<string[] | undefined> {
    const length = mirror.getScrollbackLength();
    const read = () => Array.from({ length }, (_, offset) => mirror.scrollbackText(offset));
    if (!(await until(() => read().every((line) => line !== undefined), 15_000))) return undefined;
    const rows = [...read().map((line) => line ?? ""), ...mirror.text().split("\n")];
    while (rows.length && !rows.at(-1)) rows.pop();
    return rows;
  }

  it("长输出后滚动到任意历史位置，内容与 hc read 的历史一致（attach 带来的与之后追加的都算）", async () => {
    const address = start("python3", join(root, "history.py"), "1500");
    await coreShows(address, "burst-done 1500");
    const { mirror, observation } = subscribe(address);
    try {
      // attach 时 core 带来的历史：订阅开始就有，超过单帧上限的部分按需拉取。
      expect(await until(() => mirror.text().includes("burst-done 1500"))).toBe(true);
      expect(mirror.getScrollbackLength()).toBeGreaterThan(1300);
      // 再印两批：一次滚过的行远超单帧上限，追加帧只带最新一段，其余也按需拉取。
      run("send", address, "more");
      await coreShows(address, "burst-done 3000");
      run("send", address, "more");
      await coreShows(address, "burst-done 4500");
      expect(await until(() => mirror.text().includes("burst-done 4500"))).toBe(true);
      const length = mirror.getScrollbackLength();
      expect(length).toBeGreaterThan(4300);
      // 最旧的一行就是程序印的第一行：attach 带来的历史是全的。
      expect(await until(() => mirror.scrollbackText(0) !== undefined)).toBe(true);
      expect(mirror.scrollbackText(0)).toBe("L00000 history line");
      // 抽查任意位置（attach 带来的、两批追加中间、最近）后整体比对。
      const { ours, core } = await expectSameHistory(mirror, address);
      console.log(
        `SIGO-181 历史对照：镜像 ${ours.length} 行，core ${core.length} 行（各自上限内）`,
      );
      for (const index of [777, 1499, 2222, 3600, length - 1])
        expect(ours[index]).toMatch(/^(L\d{5} history line|burst-done \d+)$/);
    } finally {
      observation.close();
    }
  }, 120_000);

  it("同步输出（DEC 2026）中途不出现不完整的屏幕", async () => {
    const address = start("python3", join(root, "sync.py"));
    const { mirror, texts, observation } = subscribe(address);
    try {
      expect(await until(() => mirror.text().includes("finished"), 15_000)).toBe(true);
      const torn = texts.filter((text) => {
        const started = /start (\d)/.exec(text);
        return started && !text.includes(`end ${started[1]}`);
      });
      expect(torn).toEqual([]);
      // 确实看到了各帧（不是因为一帧都没出才没有半帧）。
      expect(texts.filter((text) => /end \d/.test(text)).length).toBeGreaterThanOrEqual(3);
      await expectSameScreen(mirror, address);
    } finally {
      observation.close();
    }
  }, 60_000);

  it("尺寸变化后镜像网格与屏幕与 core 一致，历史重来", async () => {
    const address = start("python3", join(root, "history.py"), "300");
    await coreShows(address, "burst-done 300");
    const { mirror, frames, observation } = subscribe(address);
    const viewer = await activeViewer(env.HC_SOCKET ?? "", address, 100, 30);
    try {
      expect(await until(() => mirror.getDimensions().cols === 100)).toBe(true);
      expect(mirror.getDimensions()).toEqual({ cols: 100, rows: 30 });
      await expectSameScreen(mirror, address);

      const before = frames.length;
      viewer.resize(60, 20);
      expect(await until(() => mirror.getDimensions().cols === 60)).toBe(true);
      expect(mirror.getDimensions()).toEqual({ cols: 60, rows: 20 });
      // 尺寸帧之后紧跟整屏快照（不是先出一张没重画的屏）。
      const after = frames.slice(before).filter((frame) => frame.kind !== "history");
      expect(after.slice(0, 2).map((frame) => frame.kind)).toEqual(["size", "snapshot"]);
      await expectSameScreen(mirror, address);
      // 换行重排后的历史由 Host 本地重排（core 的重画只带屏幕），按协议发「重来」；与 core 自己重排的结果
      // 不保证逐行相同（实测 core 在原屏幕分界处多一行空行，记在证据偏差里），这里核对重来与最旧一行。
      const reset = frames.slice(before).find((frame) => frame.kind === "history");
      expect(reset?.kind === "history" && reset.reset).toBe(true);
      expect(await until(() => mirror.scrollbackText(0) !== undefined)).toBe(true);
      expect(mirror.scrollbackText(0)).toBe("L00000 history line");
    } finally {
      viewer.close();
      observation.close();
    }
  }, 60_000);

  it("暂停期间不收帧，恢复后先拿整屏快照，镜像与 core 一致", async () => {
    const address = start("python3", join(root, "history.py"), "20");
    await coreShows(address, "burst-done 20");
    const { mirror, frames, observation } = subscribe(address);
    try {
      expect(await until(() => mirror.text().includes("burst-done 20"))).toBe(true);
      observation.pause();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const paused = frames.length;
      run("send", address, "more");
      await coreShows(address, "burst-done 40");
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(frames.length).toBe(paused);
      expect(mirror.text()).not.toContain("burst-done 40");

      observation.resume(7);
      expect(await until(() => mirror.text().includes("burst-done 40"))).toBe(true);
      const resumed = frames.slice(paused);
      expect(resumed[0]).toMatchObject({ kind: "snapshot", resumeId: 7 });
      expect(
        await until(() =>
          frames.slice(paused + 1).some((frame) => frame.kind === "history" && frame.reset),
        ),
      ).toBe(true);
      await expectSameScreen(mirror, address);
      await expectSameHistory(mirror, address);
    } finally {
      observation.close();
    }
  }, 60_000);

  it("刷屏时渲染端收到的批次不超过显示刷新率（60Hz 节拍），单批负载有上界", async () => {
    const seconds = 4;
    const address = start("python3", join(root, "flood.py"), String(seconds));
    const { mirror, observation } = subscribe(address, { paced: true });
    // 渲染端节拍：60Hz 显示器每帧调一次 ready。
    const ticker = setInterval(() => observation.ready(), 1000 / 60);
    try {
      expect(await until(() => observation.stats().bytesIn > 0, 10_000)).toBe(true);
      const from = observation.stats();
      const startedAt = performance.now();
      await new Promise((resolve) => setTimeout(resolve, (seconds - 1) * 1000));
      const to = observation.stats();
      const elapsed = (performance.now() - startedAt) / 1000;
      const report = flood(from, to, elapsed, mirror.getDimensions());
      console.log(`SIGO-181 刷屏实测（真实 core）：${JSON.stringify(report)}`);
      saveEvidence("flood-core.json", report);
      expect(report.batchesPerSecond).toBeLessThanOrEqual(62);
      expect(report.batchesPerSecond).toBeGreaterThan(20);
      expect(to.maxBatch).toBeLessThan(1024 * 1024);
      expect(await until(() => mirror.text().includes("flood-done"), 30_000)).toBe(true);
      await expectSameScreen(mirror, address);
    } finally {
      clearInterval(ticker);
      observation.close();
    }
  }, 90_000);

  it("离线差分器：1 秒 100MB 的输出按 60 次出帧切开，单批负载有上界（实测 Host 解析吞吐）", () => {
    if (host.kind !== "loaded") throw new Error(host.reason);
    const differ = host.native.createScreenDiffer(200, 50);
    differ.frames();
    const line = "\x1b[32m" + "0123456789".repeat(19) + "\x1b[0m\r\n";
    const chunk = new TextEncoder().encode(
      line.repeat(Math.ceil((100 * 1024 * 1024) / 60 / line.length)),
    );
    let maxBatch = 0;
    let maxFrame = 0;
    let total = 0;
    const startedAt = performance.now();
    for (let frame = 0; frame < 60; frame++) {
      differ.write(chunk);
      total += chunk.length;
      const batch = differ.frames();
      maxBatch = Math.max(
        maxBatch,
        batch.reduce((sum, bytes) => sum + bytes.length, 0),
      );
      for (const bytes of batch) maxFrame = Math.max(maxFrame, bytes.length);
    }
    const seconds = (performance.now() - startedAt) / 1000;
    const report = {
      grid: "200x50",
      inputMiB: +(total / 1024 / 1024).toFixed(1),
      batches: 60,
      parseSeconds: +seconds.toFixed(2),
      parseMiBPerSecond: +(total / 1024 / 1024 / seconds).toFixed(1),
      maxBatchKiB: +(maxBatch / 1024).toFixed(1),
      maxFrameKiB: +(maxFrame / 1024).toFixed(1),
    };
    console.log(`SIGO-181 刷屏实测（离线差分器）：${JSON.stringify(report)}`);
    saveEvidence("flood-offline.json", report);
    expect(maxBatch).toBeLessThan(512 * 1024);
  }, 120_000);
});

function flood(
  from: NativeObservationStats,
  to: NativeObservationStats,
  seconds: number,
  grid: { cols: number; rows: number },
) {
  const batches = to.batches - from.batches;
  return {
    grid: `${grid.cols}x${grid.rows}`,
    seconds: +seconds.toFixed(2),
    inputMiBPerSecond: +((to.bytesIn - from.bytesIn) / 1024 / 1024 / seconds).toFixed(1),
    batchesPerSecond: +(batches / seconds).toFixed(1),
    averageBatchKiB: +((to.bytesOut - from.bytesOut) / Math.max(1, batches) / 1024).toFixed(1),
    maxBatchKiB: +(to.maxBatch / 1024).toFixed(1),
    maxFrameKiB: +(to.maxFrame / 1024).toFixed(1),
  };
}

function saveEvidence(name: string, report: unknown) {
  const dir = process.env.SIGO_EVIDENCE_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `${JSON.stringify(report, null, 2)}\n`);
}

/**
 * 一个最小的活动 viewer（非 observe）：按 core 公开协议 hello(framed) → terminal.attach 带网格，之后可发 RESIZE。
 * 只用来改终端尺寸，读到的流丢弃（仍按协议归还 credit）。
 */
async function activeViewer(socketPath: string, address: string, cols: number, rows: number) {
  const socket: Socket = connect(socketPath);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  const frame = (channel: number, kind: number, payload: Uint8Array) => {
    const header = Buffer.alloc(9);
    header.writeUInt32LE(channel, 0);
    header.writeUInt8(kind, 4);
    header.writeUInt32LE(payload.length, 5);
    socket.write(Buffer.concat([header, payload]));
  };
  let buffer = Buffer.alloc(0);
  let framed = false;
  let channel = 0;
  let attached: (() => void) | undefined;
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!framed) {
      const end = buffer.indexOf(10);
      if (end < 0) return;
      buffer = buffer.subarray(end + 1);
      framed = true;
      const attach = {
        jsonrpc: "2.0",
        id: 2,
        method: "terminal.attach",
        params: { terminal: address, cols, rows },
      };
      frame(0, 0, Buffer.from(JSON.stringify(attach)));
    }
    while (buffer.length >= 9) {
      const length = buffer.readUInt32LE(5);
      if (buffer.length < 9 + length) return;
      const from = buffer.readUInt32LE(0);
      const kind = buffer.readUInt8(4);
      const payload = buffer.subarray(9, 9 + length);
      buffer = buffer.subarray(9 + length);
      if (from === 0 && kind === 0) {
        const reply = JSON.parse(payload.toString()) as { result?: { channel: number } };
        if (reply.result) {
          channel = reply.result.channel;
          attached?.();
        }
      } else if (kind === 0 && length > 0) {
        const credit = Buffer.alloc(4);
        credit.writeUInt32LE(length, 0);
        frame(from, 1, credit);
      }
    }
  });
  const ready = new Promise<void>((resolve) => (attached = resolve));
  socket.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { generation: 1, framed: true } })}\n`,
  );
  await ready;
  return {
    resize(nextCols: number, nextRows: number) {
      const payload = Buffer.alloc(4);
      payload.writeUInt16LE(nextCols, 0);
      payload.writeUInt16LE(nextRows, 2);
      frame(channel, 3, payload);
    },
    close() {
      socket.destroy();
    },
  };
}
