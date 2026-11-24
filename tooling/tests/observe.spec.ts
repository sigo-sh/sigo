import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { expect, test, type Page } from "@playwright/test";

import { runCompanion } from "./companion-fixture.js";
import { applyMigrations } from "../../apps/relay/test/d1.js";

const probe = fileURLToPath(
  new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url),
);
const hc = process.env.HERDBEAT_TEST_HC;
const directViewer = fileURLToPath(
  new URL("./direct-viewer.py", import.meta.url),
);

function fixtureFrame(channel: number, kind: number, data: Buffer) {
  const header = Buffer.alloc(9);
  header.writeUInt32LE(channel);
  header[4] = kind;
  header.writeUInt32LE(data.length, 5);
  return Buffer.concat([header, data]);
}

async function startCore(root: string, name: string) {
  mkdirSync(root, { mode: 0o700 });
  const socketPath = join(root, "core.sock");
  const monitor = join(root, "probe.sock");
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    HC_SESSION: basename(root),
    HC_SOCKET: socketPath,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  const run = (...args: string[]) =>
    execFileSync(hc ?? "hc", args, {
      env,
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
    });

  if (hc) {
    run("server", "start");
    try {
      for (let index = 1; index < 7; index++) {
        run("run", "--bg", "--no-parent", "--no-notify", "/usr/bin/true");
      }
      const { address } = JSON.parse(
        run(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          name,
          "python3",
          probe,
          monitor,
        ),
      );
      expect(address).toBe("t7");
      return {
        socketPath,
        monitor,
        writeOutput: undefined,
        update: (value: string) => run("keys", "t7", value),
        direct: (cols: number, rows: number) =>
          spawn(
            "python3",
            [directViewer, hc, "t7", String(cols), String(rows)],
            { env, cwd: root, stdio: ["pipe", "pipe", "inherit"] },
          ),
        stop: async () => {
          run("server", "stop");
        },
      };
    } catch (error) {
      run("server", "stop");
      throw error;
    }
  }

  let keys = "";
  let document = { version: 0, value: null as unknown };
  let size = { cols: 80, rows: 24 };
  const viewers = new Set<Socket>();
  function resizeViewers(grid: typeof size) {
    size = grid;
    const payload = Buffer.alloc(4);
    payload.writeUInt16LE(grid.cols);
    payload.writeUInt16LE(grid.rows, 2);
    for (const viewer of viewers) {
      viewer.write(fixtureFrame(1, 3, payload));
      paint(viewer);
    }
  }
  const sockets = new Set<Socket>();
  function paint(socket: Socket) {
    socket.write(
      fixtureFrame(
        1,
        0,
        Buffer.from(
          "\x1b[2J\x1b[HKEYS[" + Buffer.from(keys).toString("hex") + "]",
        ),
      ),
    );
  }
  const fixture = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
      viewers.delete(socket);
    });
    let framed = false;
    let observing = true;
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length) {
        const newline = framed ? -1 : pending.indexOf(10);
        if (framed && pending.length < 9) return;
        const length = framed ? pending.readUInt32LE(5) : newline;
        if (length < 0 || pending.length < length + (framed ? 9 : 1)) return;
        const payload = pending.subarray(
          framed ? 9 : 0,
          framed ? 9 + length : length,
        );
        const channel = framed ? pending.readUInt32LE() : 0;
        const kind = framed ? pending[4] : 0;
        pending = pending.subarray(length + (framed ? 9 : 1));
        if (channel !== 0) {
          if (!observing && kind === 0) {
            keys += payload.toString();
            viewers.forEach(paint);
          } else if (!observing && kind === 3) {
            resizeViewers({
              cols: payload.readUInt16LE(),
              rows: payload.readUInt16LE(2),
            });
          } else {
            expect(kind).toBe(1);
          }
          continue;
        }
        const { id, method, params } = JSON.parse(payload.toString());
        const reply = (result: object) => {
          const json = JSON.stringify({ jsonrpc: "2.0", id, result });
          socket.write(
            framed ? fixtureFrame(0, 0, Buffer.from(json)) : json + "\n",
          );
        };
        if (method === "hello") {
          reply({
            core: { id: name },
            generation: 1,
            framed: params.framed === true,
          });
          framed = params.framed === true;
        } else if (method === "terminal.list") {
          reply({ terminals: [{ address: "t7", name, state: "live" }] });
        } else if (method === "doc.get") {
          expect(params.name).toBe("herdr-app");
          reply(document);
        } else if (method === "doc.set") {
          expect(params.name).toBe("herdr-app");
          if (params.version !== document.version) {
            socket.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id,
                error: { code: -32000, data: { kind: "conflict" } },
              }) + "\n",
            );
          } else {
            document = { version: document.version + 1, value: params.value };
            reply({ version: document.version });
          }
        } else {
          expect(method).toBe("terminal.attach");
          expect(params).toMatchObject({
            terminal: "t7",
            resize_notifications: params.observe,
          });
          reply({
            channel: 1,
            resize_notifications: params.observe,
            terminal: { address: "t7" },
          });
          const grid = Buffer.alloc(4);
          observing = params.observe;
          if (!observing)
            resizeViewers({ cols: params.cols, rows: params.rows });
          grid.writeUInt16LE(size.cols);
          grid.writeUInt16LE(size.rows, 2);
          if (observing) socket.write(fixtureFrame(1, 3, grid));
          viewers.add(socket);
          paint(socket);
        }
      }
    });
  });
  fixture.listen(socketPath);
  await once(fixture, "listening");
  return {
    socketPath,
    monitor: undefined,
    direct: undefined,
    writeOutput(value: string) {
      for (const viewer of viewers)
        viewer.write(fixtureFrame(1, 0, Buffer.from(value)));
    },
    update(value: string) {
      keys += value;
      viewers.forEach(paint);
    },
    async stop() {
      for (const socket of sockets) socket.destroy();
      const closed = once(fixture, "close");
      fixture.close();
      await closed;
    },
  };
}

async function readProbe(path: string) {
  const socket = createConnection(path).setEncoding("utf8");
  let json = "";
  for await (const chunk of socket) json += chunk;
  return JSON.parse(json) as {
    pid: number;
    grid: [number, number];
    keys: string;
  };
}

async function captureScreen(page: Page) {
  await page.addInitScript(() => {
    const paints = new WeakMap<HTMLCanvasElement, Map<string, string>>();
    const queued = new WeakSet<HTMLCanvasElement>();
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (
      text,
      x,
      y,
      maxWidth,
    ) {
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
      const canvas = this.canvas;
      let cells = paints.get(canvas);
      if (!cells) {
        cells = new Map();
        paints.set(canvas, cells);
      }
      cells.set(`${y},${x}`, text);
      if (!queued.has(canvas)) {
        queued.add(canvas);
        queueMicrotask(() => {
          queued.delete(canvas);
          canvas.dataset.painted = JSON.stringify([...cells.entries()]);
        });
      }
    };
  });
  return (canvas = page.locator("canvas")) =>
    canvas
      .evaluate(
        (canvas) => {
          const cells: [string, string][] = JSON.parse(
            canvas.dataset.painted ?? "[]",
          );
          return cells
            .sort(([a], [b]) =>
              a.localeCompare(b, undefined, { numeric: true }),
            )
            .map(([, text]) => text)
            .join("");
        },
        undefined,
        { timeout: 1000 },
      )
      .catch(() => "");
}

test("撤销设备关闭已打开的终端流，其他设备和 core 继续工作", async ({
  page,
  browser,
  request,
}) => {
  const root = mkdtempSync("/tmp/hb-rv-");
  const other = await browser.newContext();
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let companion: ReturnType<typeof runCompanion> | undefined;
  try {
    core = await startCore(join(root, "core"), "revocation-probe");
    companion = runCompanion({
      ...process.env,
      HERDBEAT_STATE_DIR: join(root, "state"),
      HERDBEAT_PORT: "0",
      HERDBEAT_ORIGIN: "",
      HC_SOCKET: core.socketPath,
      HERDBEAT_CORE_SOCKETS: "[]",
    });
    const origin = await companion.origin;
    const revoked = await other.newPage();
    const revokedScreen = await captureScreen(revoked);
    for (const device of [page, revoked]) {
      await device.goto(origin);
      await device.getByLabel("Invitation code").fill(companion.invite());
      await device.getByRole("button", { name: "Pair browser" }).click();
    }
    const link = revoked.getByRole("link", { name: "revocation-probe" });
    await link.click();
    await expect.poll(revokedScreen).toContain("KEYS[]");
    const terminalUrl = revoked.url();
    const retained = await page.context().newPage();
    const retainedScreen = await captureScreen(retained);
    await retained.goto(terminalUrl);
    await expect.poll(retainedScreen).toContain("KEYS[]");
    const cookie = (await other.cookies(origin))
      .map(({ name, value }) => `${name}=${value}`)
      .join("; ");
    const before = core.monitor && (await readProbe(core.monitor));

    await page.getByRole("link", { name: "Trusted devices" }).click();
    await expect(page.getByText("This browser", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Revoke access" }).click();
    await expect(
      page.getByRole("button", { name: "Revoke access" }),
    ).toHaveCount(0);
    await expect(
      revoked.getByRole("heading", { name: "Pair this browser" }),
    ).toBeVisible();
    await expect(revoked.locator("canvas")).toHaveCount(0);
    expect(
      (
        await request.post(origin + "/api/observe", {
          headers: { origin, cookie },
          data: {},
        })
      ).status(),
    ).toBe(401);
    await revoked.reload();
    await revoked
      .getByRole("button", { name: "Reconnect this browser" })
      .click();
    await expect(revoked.getByRole("alert")).toContainText(
      "This browser is not paired.",
    );

    await page.getByRole("link", { name: "All terminals" }).click();
    await expect(
      page.getByRole("link", { name: "revocation-probe" }),
    ).toBeVisible();
    core.update("r");
    await expect.poll(retainedScreen).toContain("KEYS[72]");
    if (core.monitor && before) {
      const monitor = core.monitor;
      await expect
        .poll(() => readProbe(monitor))
        .toEqual({
          ...before,
          keys: "72",
        });
    }
    await expect(retained.getByRole("status")).toHaveText("Read only");
    await expect(retained.getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(
      retained.getByRole("heading", { name: "Pair this browser" }),
    ).toBeVisible();
  } finally {
    await other.close();
    await companion?.stop();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("深链接打开正确的 t7，窄屏查看和刷新都保留同一程序", async ({
  page,
  browser,
  request,
}) => {
  const root = mkdtempSync("/tmp/hb-ob-");
  const cores: Awaited<ReturnType<typeof startCore>>[] = [];
  let companion: ReturnType<typeof runCompanion> | undefined;
  try {
    const a = await startCore(join(root, basename(root) + "-a"), "probe-a");
    cores.push(a);
    const b = await startCore(join(root, basename(root) + "-b"), "probe-b");
    cores.push(b);
    let before: Awaited<ReturnType<typeof readProbe>> | undefined;
    const monitor = b.monitor;
    if (monitor) {
      await expect
        .poll(async () =>
          readProbe(monitor).then(
            () => true,
            () => false,
          ),
        )
        .toBe(true);
      before = await readProbe(monitor);
    }
    a.update("a");
    b.update("b");

    const env = {
      ...process.env,
      HERDBEAT_STATE_DIR: join(root, "state"),
      HERDBEAT_PORT: "0",
      HERDBEAT_ORIGIN: "",
      HC_SOCKET: a.socketPath,
      HERDBEAT_CORE_SOCKETS: JSON.stringify([b.socketPath]),
    };
    companion = runCompanion(env);
    const origin = await companion.origin;
    const invitation = companion.invite();
    const screen = await captureScreen(page);
    await page.goto(origin);
    await page.getByLabel("Invitation code").fill(invitation);
    await page.getByRole("button", { name: "Pair browser" }).click();
    const linkA = page.getByRole("link", { name: "probe-a" });
    const linkB = page.getByRole("link", { name: "probe-b" });
    await expect(linkA).toBeVisible();
    await expect(linkB).toBeVisible();

    const pathA = new URL((await linkA.getAttribute("href")) ?? "", origin);
    const pathB = new URL((await linkB.getAttribute("href")) ?? "", origin);
    expect(pathA.searchParams.get("environment")).toBeTruthy();
    expect(pathA.searchParams.get("environment")).toBe(
      pathB.searchParams.get("environment"),
    );
    expect(pathA.searchParams.get("core")).not.toBe(
      pathB.searchParams.get("core"),
    );
    expect(pathA.searchParams.get("terminal")).toBe("t7");
    expect(pathB.searchParams.get("terminal")).toBe("t7");

    const unpaired = await browser.newPage();
    try {
      await unpaired.goto(pathB.href);
      await expect(
        unpaired.getByRole("heading", { name: "Pair this browser" }),
      ).toBeVisible();
      await expect(unpaired.locator("canvas")).toHaveCount(0);
      expect(
        (
          await request.post(origin + "/api/observe", {
            headers: { origin },
            data: {},
          })
        ).status(),
      ).toBe(401);
    } finally {
      await unpaired.close();
    }

    const cookie = (await page.context().cookies(origin))
      .map(({ name, value }) => `${name}=${value}`)
      .join("; ");
    const headers = { origin, cookie };
    const challenge = await request.post(origin + "/api/challenge", {
      headers,
      data: { purpose: "observe" },
    });
    expect(challenge.ok()).toBe(true);
    const { challenge: token } = await challenge.json();
    const forgery = await request.post(origin + "/api/observe", {
      headers,
      data: {
        challenge: token,
        key: { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "A".repeat(43) },
        signature: "A".repeat(86),
        reference: {
          environmentId: pathB.searchParams.get("environment"),
          coreId: pathB.searchParams.get("core"),
          address: "t7",
        },
      },
    });
    expect(forgery.status()).toBe(403);

    await linkA.click();
    await expect(page.getByRole("status")).toHaveText("Read only");
    await expect.poll(screen).toContain("KEYS[61]");
    await page.goto(pathB.href);
    await expect.poll(screen).toContain("KEYS[62]");
    await page.setViewportSize({ width: 360, height: 720 });
    if (monitor && before)
      expect(await readProbe(monitor)).toEqual({ ...before, keys: "62" });
    const output = page.getByRole("region", { name: "Terminal output" });
    expect(
      await output.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
    ).toBe(true);
    await output.focus();
    await page.keyboard.type("z");
    b.update("c");
    await expect.poll(screen).toContain("KEYS[6263]");
    if (monitor && before)
      expect(await readProbe(monitor)).toEqual({ ...before, keys: "6263" });
    await page.reload();
    await expect.poll(screen).toContain("KEYS[6263]");
    if (monitor && before) {
      const after = await readProbe(monitor);
      expect(after).toEqual({ ...before, keys: "6263" });
      console.log(
        "真实探针刷新前后 PID 与 PTY 尺寸",
        before.pid,
        before.grid,
        after.grid,
      );
    }

    for (const [field, value] of [
      ["environment", "missing-environment"],
      ["core", "missing-core"],
      ["terminal", "t99"],
    ] as const) {
      const stale = new URL(pathB);
      stale.searchParams.set(field, value);
      await page.goto(stale.href);
      await expect(page.getByRole("alert")).toContainText(
        "This terminal link is unavailable",
      );
      await expect(page.locator("canvas")).toHaveCount(0);
    }
    await page.goto(pathB.href);
    await expect.poll(screen).toContain("KEYS[6263]");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(
      page.getByRole("button", { name: "Reconnect this browser" }),
    ).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
  } finally {
    await companion?.stop();
    try {
      await Promise.all(cores.map((core) => core.stop()));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

interface CapturedInput {
  streamId: string;
  generation: string;
  receipt: string;
  command:
    | { kind: "data"; data: string }
    | { kind: "resize"; cols: number; rows: number };
}

async function captureInput(page: Page, loseFirstReply = false) {
  await page.addInitScript((loseReply) => {
    const originalFetch = window.fetch.bind(window);
    const observed: CapturedInput[] = [];
    Object.defineProperty(window, "terminalInputs", { value: observed });
    window.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname !== "/api/terminal/input")
        return originalFetch(request);
      const sent: CapturedInput = await request.clone().json();
      observed.push(sent);
      const response = await originalFetch(request);
      if (loseReply && sent.command.kind === "data") {
        loseReply = false;
        if (response.ok) throw new TypeError("模拟丢失输入回执");
      }
      return response;
    };
  }, loseFirstReply);
  return () =>
    page.evaluate(
      () =>
        (window as Window & { terminalInputs?: CapturedInput[] })
          .terminalInputs ?? [],
    );
}

test("两台浏览器争抢同一代次，过期流无法发送输入或尺寸", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-tc-");
  const other = await browser.newPage({
    viewport: { width: 420, height: 700 },
  });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let companion: ReturnType<typeof runCompanion> | undefined;
  try {
    core = await startCore(join(root, "core"), "control-probe");
    companion = runCompanion({
      ...process.env,
      HERDBEAT_STATE_DIR: join(root, "state"),
      HERDBEAT_PORT: "0",
      HERDBEAT_ORIGIN: "",
      HC_SOCKET: core.socketPath,
      HERDBEAT_CORE_SOCKETS: "[]",
    });
    const origin = await companion.origin;
    const [firstScreen, secondScreen, firstInput, secondInput] =
      await Promise.all([
        captureScreen(page),
        captureScreen(other),
        captureInput(page),
        captureInput(other),
      ]);
    for (const device of [page, other]) {
      await device.goto(origin);
      await device.getByLabel("Invitation code").fill(companion.invite());
      await device.getByRole("button", { name: "Pair browser" }).click();
      await device.getByRole("link", { name: "control-probe" }).click();
      await expect(device.getByRole("status")).toHaveText("Read only");
    }
    const original = core.monitor ? await readProbe(core.monitor) : undefined;
    const controlPath = "**/api/terminal/control";
    const take = (device: Page) =>
      device.getByRole("button", { name: "Take control" });
    const draft = (device: Page) =>
      device.getByRole("textbox", { name: "Reply draft" });
    let arrived = 0;
    let release!: () => void;
    const bothArrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    for (const device of [page, other]) {
      await device.route(controlPath, async (route) => {
        if (++arrived === 2) release();
        await bothArrived;
        await route.continue();
      });
    }
    const results = Promise.all(
      [page, other].map((device) =>
        device.waitForResponse((response) =>
          response.url().endsWith("/api/terminal/control"),
        ),
      ),
    );
    await Promise.all([take(page).click(), take(other).click()]);
    const responses = await results;
    expect(responses.map((response) => response.status()).sort()).toEqual([
      200, 409,
    ]);
    const firstWon = responses[0]?.ok() === true;
    const winner = firstWon ? page : other;
    const loser = firstWon ? other : page;
    await expect(winner.getByRole("status")).toHaveText("You have control");
    await expect(loser.getByRole("status")).toHaveText(
      "Another device has control",
    );
    for (const device of [page, other]) {
      await device.unroute(controlPath);
      await expect(
        device.getByText(/Direct CLI clients can still send input and resize/),
      ).toBeVisible();
    }

    const winnerInputs = firstWon ? firstInput : secondInput;
    const loserInputs = firstWon ? secondInput : firstInput;
    await draft(winner).fill("A");
    await draft(winner).press("Enter");
    await expect.poll(firstScreen).toContain("KEYS[410d]");
    const oldInput = (await winnerInputs()).find(
      ({ command }) => command.kind === "data",
    );
    if (!oldInput) throw new Error("未捕获终端输入。");
    const beforeHandoff = core.monitor
      ? await readProbe(core.monitor)
      : undefined;
    if (beforeHandoff && original) {
      expect(beforeHandoff.pid).toBe(original.pid);
      expect(beforeHandoff.grid).not.toEqual(original.grid);
    }

    await take(loser).click();
    await expect(loser.getByRole("status")).toHaveText("You have control");
    await expect(winner.getByRole("status")).toHaveText(
      "Another device has control",
    );
    const stale = await winner.evaluate(async (body) => {
      return Promise.all(
        [body.command, { kind: "resize", cols: 17, rows: 9 }].map(
          async (command) => {
            const reply = await fetch("/api/terminal/input", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...body, command }),
            });
            return reply.status;
          },
        ),
      );
    }, oldInput);
    expect(stale).toEqual([409, 409]);
    await draft(loser).fill("B");
    await draft(loser).press("Enter");
    await expect.poll(firstScreen).toContain("KEYS[410d420d]");
    if (core.monitor && beforeHandoff && core.direct) {
      const monitor = core.monitor;
      const after = await readProbe(monitor);
      expect(after.pid).toBe(beforeHandoff.pid);
      expect(after.grid[0]).not.toBe(beforeHandoff.grid[0]);
      expect(after.grid).not.toEqual([17, 9]);
      expect(after.keys).toBe("410d420d");

      await loser.setViewportSize({ width: 600, height: 540 });
      const lastResize = async () =>
        (await loserInputs()).findLast(
          ({ command }) => command.kind === "resize",
        )?.command;
      await expect.poll(lastResize).toBeDefined();
      const resize = await lastResize();
      if (resize?.kind !== "resize") throw new Error("未捕获终端尺寸。");
      const { cols, rows } = resize;
      await expect
        .poll(() => readProbe(monitor))
        .toEqual({
          ...after,
          grid: [cols, rows],
        });

      const cli = core.direct(57, 19);
      const closed = once(cli, "exit");
      try {
        const [message] = await Promise.race([
          once(cli.stdout, "data"),
          closed.then(() => {
            throw new Error("直连 CLI 提前关闭。");
          }),
        ]);
        expect(message.toString().trim()).toBe("ready");
        await expect.poll(secondScreen).toContain("KEYS[410d420d43]");
        const direct = await readProbe(monitor);
        expect(direct).toEqual({
          ...after,
          grid: [57, 19],
          keys: "410d420d43",
        });
        await expect(loser.getByRole("status")).toHaveText("You have control");
        console.log(
          "真实接管探针",
          original,
          beforeHandoff,
          after,
          [cols, rows],
          direct,
        );
      } finally {
        cli.stdin.end();
        expect((await closed)[0]).toBe(0);
      }
    } else {
      core.update("C");
      await expect.poll(secondScreen).toContain("KEYS[410d420d43]");
    }
  } finally {
    await other.close();
    await companion?.stop();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("中文候选回车不提交，断线保留草稿并以只读恢复", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-rr-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let companion: ReturnType<typeof runCompanion> | undefined;
  try {
    core = await startCore(join(root, "core"), "reconnect-probe");
    const env = {
      ...process.env,
      HERDBEAT_STATE_DIR: join(root, "state"),
      HERDBEAT_PORT: "0",
      HERDBEAT_ORIGIN: "",
      HC_SOCKET: core.socketPath,
      HERDBEAT_CORE_SOCKETS: "[]",
    };
    companion = runCompanion(env);
    const origin = await companion.origin;
    const [screen, inputs] = await Promise.all([
      captureScreen(page),
      captureInput(page, true),
    ]);
    const typed = async () =>
      (await inputs()).flatMap(({ command }) =>
        command.kind === "data"
          ? [Buffer.from(command.data, "base64").toString()]
          : [],
      );
    await page.goto(origin);
    await page.getByLabel("Invitation code").fill(companion.invite());
    await page.getByRole("button", { name: "Pair browser" }).click();
    await page.getByRole("link", { name: "reconnect-probe" }).click();
    await expect.poll(screen).toContain("KEYS[]");
    const take = page.getByRole("button", { name: "Take control" });
    const draft = page.getByRole("textbox", { name: "Reply draft" });
    const send = page.getByRole("button", { name: "Send reply" });
    await take.click();
    await expect(page.getByRole("status")).toHaveText("You have control");
    await draft.focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", {
      text: "nihao",
      selectionStart: 5,
      selectionEnd: 5,
    });
    const candidateEnter = {
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 229,
    };
    await cdp.send("Input.dispatchKeyEvent", {
      ...candidateEnter,
      type: "rawKeyDown",
    });
    await cdp.send("Input.insertText", { text: "你好" });
    await cdp.send("Input.dispatchKeyEvent", {
      ...candidateEnter,
      type: "keyUp",
    });
    await expect(draft).toHaveValue("你好");
    expect(await typed()).toEqual([]);
    await expect.poll(screen).toContain("KEYS[]");

    await draft.press("Enter");
    await expect(page.getByText(/Input delivery is unknown/)).toBeVisible();
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d]");
    await draft.fill("保留草稿");
    await companion.stop();
    await expect(
      page.getByRole("button", { name: "Reconnect viewer" }),
    ).toBeVisible();
    await expect(draft).toHaveValue("保留草稿");
    await expect(send).toBeDisabled();

    companion = runCompanion({ ...env, HERDBEAT_PORT: new URL(origin).port });
    expect(await companion.origin).toBe(origin);
    core.update("d");
    await page.getByRole("button", { name: "Reconnect viewer" }).click();
    await expect(page.getByRole("status")).toHaveText("Read only");
    await expect.poll(screen).toContain("KEYS[e4bda0e5a5bd0d64]");
    await expect(draft).toHaveValue("保留草稿");
    await expect(send).toBeDisabled();
    expect(await typed()).toEqual(["你好\r"]);
    if (core.monitor) {
      const after = await readProbe(core.monitor);
      expect(after.keys).toBe("e4bda0e5a5bd0d64");
      console.log("真实断线探针", after);
    }

    await take.click();
    await expect(send).toBeEnabled();
    await send.click();
    await expect(draft).toHaveValue("");
    await expect
      .poll(screen)
      .toContain("KEYS[e4bda0e5a5bd0d64e4bf9de79599e88d89e7a8bf0d]");
    const output = page.getByRole("region", { name: "Terminal output" });
    await output.press("Enter");
    await page.keyboard.press("Control+c");
    await expect
      .poll(screen)
      .toContain("KEYS[e4bda0e5a5bd0d64e4bf9de79599e88d89e7a8bf0d03]");
    await page.keyboard.press("Shift+Escape");
    await expect(output).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(draft).toBeFocused();

    await draft.fill("会话恢复草稿");
    // 从页面之外结束访问会话，触发浏览器重新认证。
    expect(
      (
        await page.request.post(origin + "/api/logout", { headers: { origin } })
      ).ok(),
    ).toBe(true);
    await page.getByRole("button", { name: "Reconnect this browser" }).click();
    await expect(page.getByRole("status")).toHaveText("Read only");
    await expect(draft).toHaveValue("会话恢复草稿");
    await expect(send).toBeDisabled();
  } finally {
    await companion?.stop();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("两个浏览器共享空间，关闭窗格后可从目录找回同一程序", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-layout-");
  const phone = await browser.newPage({
    viewport: { width: 360, height: 800 },
  });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let companion: ReturnType<typeof runCompanion> | undefined;
  try {
    core = await startCore(join(root, basename(root)), "layout-probe");
    companion = runCompanion({
      ...process.env,
      HERDBEAT_STATE_DIR: join(root, "state"),
      HERDBEAT_PORT: "0",
      HERDBEAT_ORIGIN: "",
      HC_SOCKET: core.socketPath,
      HERDBEAT_CORE_SOCKETS: "[]",
    });
    const origin = await companion.origin;
    for (const client of [page, phone]) {
      await client.goto(origin);
      await client.getByLabel("Invitation code").fill(companion.invite());
      await client.getByRole("button", { name: "Pair browser" }).click();
    }

    await page.getByLabel("Layout name").fill("Engineering");
    await page.getByRole("button", { name: "New space" }).click();
    await expect(
      phone.getByRole("button", { name: "Engineering", exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      page.getByRole("region", { name: "Terminal output" }),
    ).toBeVisible();
    const before = core.monitor ? await readProbe(core.monitor) : undefined;

    await phone.getByRole("button", { name: "Close pane" }).click();
    await expect(
      page.getByRole("button", { name: "Engineering", exact: true }),
    ).toHaveCount(0, { timeout: 10_000 });
    await page.getByRole("link", { name: "layout-probe" }).click();
    await expect(
      page.getByRole("region", { name: "Terminal output" }),
    ).toBeVisible();
    if (core.monitor) expect(await readProbe(core.monitor)).toEqual(before);
  } finally {
    await phone.close();
    await companion?.stop();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

async function layoutRpc(
  socketPath: string,
  method: "doc.get" | "doc.set",
  params: object = {},
) {
  const socket = createConnection(socketPath).setEncoding("utf8");
  try {
    socket.write(
      [
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "hello",
          params: { generation: 1 },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method,
          params: { name: "herdr-app", ...params },
        }),
        "",
      ].join("\n"),
    );
    let pending = "";
    for await (const chunk of socket) {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const reply = JSON.parse(line);
        if (reply.id === 2) return reply;
      }
    }
    throw new Error("Core did not reply.");
  } finally {
    socket.destroy();
  }
}

test("布局冲突重放有效修改，手机独立展开并记住字号和滚动", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-layout-");
  const phone = await browser.newPage({
    viewport: { width: 360, height: 800 },
  });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let companion: ReturnType<typeof runCompanion> | undefined;
  try {
    core = await startCore(join(root, basename(root)), "layout-probe");
    const existingPane = {
      id: "p-first",
      type: "block",
      content: { terminal: "t7", futureContent: ["keep"] },
      size: { weight: 2, futureSize: true },
      futurePane: 42,
    };
    const stalePane = {
      id: "p-stale",
      type: "block",
      content: { terminal: "t99999" },
    };
    const futurePane = {
      id: "p-future",
      type: "future-pane",
      content: ["keep"],
    };
    const existingTab = {
      id: "tb-first",
      name: "Review",
      futureTab: ["keep"],
      root: {
        type: "row",
        id: "tb-first",
        children: [existingPane, stalePane, futurePane],
        futureRoot: true,
      },
    };
    const existingSpace = {
      id: "sp-first",
      name: "Engineering",
      folder: "",
      tabs: [existingTab],
      futureSpace: true,
    };
    const value = {
      spaces: [existingSpace],
      futureLayout: { version: 2 },
      ["__proto__"]: { keep: true },
    };
    expect(
      (await layoutRpc(core.socketPath, "doc.set", { version: 0, value }))
        .result,
    ).toEqual({ version: 1 });

    companion = runCompanion({
      ...process.env,
      HERDBEAT_STATE_DIR: join(root, "state"),
      HERDBEAT_PORT: "0",
      HERDBEAT_ORIGIN: "",
      HC_SOCKET: core.socketPath,
      HERDBEAT_CORE_SOCKETS: "[]",
    });
    const origin = await companion.origin;
    const desktopScreen = await captureScreen(page);
    const phoneScreen = await captureScreen(phone);
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const client of [page, phone]) {
      await client.goto(origin);
      await client.getByLabel("Invitation code").fill(companion.invite());
      await client.getByRole("button", { name: "Pair browser" }).click();
      await expect(
        client.getByText("Terminal unavailable (t99999)"),
      ).toBeVisible();
    }
    const before = core.monitor ? await readProbe(core.monitor) : undefined;

    await page
      .getByRole("textbox", { name: "Reply draft" })
      .fill("Keep this draft");

    // 固定两个设备提交同一版本的顺序，避免依赖请求碰巧重叠。
    const editPath = "**/api/layout/edit";
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await phone.route(
      editPath,
      async (route) => {
        await held;
        await route.continue();
      },
      { times: 1 },
    );
    await phone.getByLabel("Layout name").fill("Follow-up");
    const received = phone.waitForRequest(editPath);
    const conflictResponse = phone.waitForResponse(
      (response) =>
        response.url().endsWith("/api/layout/edit") &&
        response.status() === 409,
    );
    await phone.getByRole("button", { name: "New tab" }).click();
    try {
      expect((await received).postDataJSON().version).toBe(1);
      await page.getByRole("button", { name: "Split right" }).first().click();
      await expect(
        page.getByRole("region", { name: "Terminal output" }),
      ).toHaveCount(2);
    } finally {
      release();
    }
    const conflict = await conflictResponse;
    expect(await conflict.json()).toMatchObject({ version: 2 });
    await expect(
      phone.getByRole("button", { name: "Follow-up" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Follow-up" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByRole("textbox", { name: "Reply draft" }).first(),
    ).toHaveValue("Keep this draft");
    const afterConflict = (await layoutRpc(core.socketPath, "doc.get")).result;
    expect(Object.hasOwn(afterConflict.value, "__proto__")).toBe(true);
    expect(afterConflict.value["__proto__"]).toEqual({ keep: true });
    expect(afterConflict).toMatchObject({
      version: 3,
      value: {
        futureLayout: value.futureLayout,
        spaces: [
          {
            ...existingSpace,
            tabs: [
              {
                ...existingTab,
                root: {
                  ...existingTab.root,
                  children: [
                    {
                      type: "row",
                      children: [existingPane, { content: { terminal: "t7" } }],
                    },
                    stalePane,
                    futurePane,
                  ],
                },
              },
              { name: "Follow-up" },
            ],
          },
        ],
      },
    });

    const desktopPanes = page.getByRole("region", { name: "Terminal output" });
    const left = await desktopPanes.first().boundingBox();
    const right = await desktopPanes.last().boundingBox();
    if (!left || !right)
      throw new Error("Both desktop panes should be visible.");
    expect(right.x).toBeGreaterThan(left.x);

    await phone.getByRole("button", { name: "Review" }).click();
    await expect(
      phone.getByRole("region", { name: "Terminal output" }),
    ).toHaveCount(2);
    await phone.getByRole("button", { name: "Expand pane" }).first().click();
    const phoneOutput = phone.getByRole("region", { name: "Terminal output" });
    await expect(phoneOutput).toHaveCount(1);
    if (core.writeOutput) {
      const readPhone = () => phoneScreen(phoneOutput.locator("canvas"));
      const readDesktop = () =>
        desktopScreen(desktopPanes.first().locator("canvas"));
      const lines = Array.from(
        { length: 60 },
        (_, index) => `HISTORY-${index.toString().padStart(2, "0")}`,
      );
      core.writeOutput("\x1b[2J\x1b[H" + lines.join("\r\n"));
      await expect.poll(readPhone).toContain("HISTORY-59");
      await phoneOutput
        .locator("canvas")
        .dispatchEvent("wheel", { deltaY: -2000 });
      await expect.poll(readPhone).toContain("HISTORY-00");
      core.writeOutput("\r\nNEW-OUTPUT");
      await expect.poll(readDesktop).toContain("NEW-OUTPUT");
      expect(await readPhone()).toContain("HISTORY-00");
    }
    await phone
      .getByRole("combobox", { name: /^Font size/ })
      .selectOption("22");
    await phoneOutput.evaluate((element) => element.scrollTo(120, 80));
    await expect
      .poll(() => phoneOutput.evaluate((output) => output.scrollLeft))
      .toBe(120);
    await phone.getByRole("button", { name: "Show all panes" }).click();
    await expect(phone.getByLabel("Font size").last()).toHaveValue("14");
    await expect(phone.getByLabel("Font size").first()).toHaveValue("22");
    await expect(page.getByLabel("Font size").first()).toHaveValue("14");
    expect(await desktopPanes.first().boundingBox()).toEqual(left);
    expect(await desktopPanes.last().boundingBox()).toEqual(right);
    expect(
      await desktopPanes.first().evaluate((output) => output.scrollLeft),
    ).toBe(0);

    await phone.reload();
    await expect(phone.getByLabel("Font size").first()).toHaveValue("22");
    await expect
      .poll(() =>
        phone
          .getByRole("region", { name: "Terminal output" })
          .first()
          .evaluate((output) => output.scrollLeft),
      )
      .toBe(120);
    expect((await layoutRpc(core.socketPath, "doc.get")).result.version).toBe(
      3,
    );
    let releaseObsolete!: () => void;
    const heldObsolete = new Promise<void>((resolve) => {
      releaseObsolete = resolve;
    });
    await phone.route(
      editPath,
      async (route) => {
        await heldObsolete;
        await route.continue();
      },
      { times: 1 },
    );
    const obsoleteRequest = phone.waitForRequest(editPath);
    await phone.getByRole("button", { name: "Split down" }).last().click();
    try {
      expect((await obsoleteRequest).postDataJSON().version).toBe(3);
      await page.getByRole("button", { name: "Close pane" }).last().click();
      await expect(page.getByText("Terminal unavailable (t99999)")).toHaveCount(
        0,
      );
    } finally {
      releaseObsolete();
    }
    await expect(
      phone.getByText("The item changed on another device.", { exact: false }),
    ).toBeVisible();
    await expect(
      phone.getByRole("region", { name: "Terminal output" }),
    ).toHaveCount(2);
    expect((await layoutRpc(core.socketPath, "doc.get")).result.version).toBe(
      4,
    );
    if (core.monitor) expect(await readProbe(core.monitor)).toEqual(before);
  } finally {
    await phone.close();
    await companion?.stop();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("跨网浏览器经独立中继观察、恢复并失去被撤销的访问", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const root = mkdtempSync(
    join(process.env.TMPDIR ?? "/tmp", "herdbeat-relay-"),
  );
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let companion: ReturnType<typeof runCompanion> | undefined;
  let webHost: Miniflare | undefined;
  let relay: Miniflare | undefined;
  const accountKey = randomBytes(32).toString("base64url");
  const connectorKey = randomBytes(32).toString("base64url");
  const other = await browser.newContext();
  const unpaired = await browser.newContext();

  try {
    core = await startCore(join(root, "core"), "relay-probe");
    webHost = new Miniflare({
      modules: true,
      script:
        "export default { fetch(request, env) { return env.ASSETS.fetch(request); } };",
      assets: {
        directory: fileURLToPath(
          new URL("../../apps/web/dist", import.meta.url),
        ),
        binding: "ASSETS",
      },
      host: "127.0.0.1",
    });
    const webOrigin = (await webHost.ready).origin;
    function runRelay(port: number) {
      return new Miniflare({
        modules: true,
        scriptPath: fileURLToPath(
          new URL("../../apps/relay/dist/index.js", import.meta.url),
        ),
        compatibilityDate: "2026-02-01",
        durableObjects: {
          ACCOUNT_RELAY: { className: "AccountRelay", useSQLite: true },
        },
        durableObjectsPersist: join(root, "relay-storage"),
        d1Databases: { DB: "herdbeat" },
        d1Persist: join(root, "relay-d1"),
        bindings: {
          HERDBEAT_WEB_ORIGIN: webOrigin,
          HERDBEAT_ACCOUNTS: JSON.stringify({
            owner: { discovery: accountKey, connector: connectorKey },
          }),
        },
        host: "127.0.0.1",
        port,
      });
    }
    relay = runRelay(0);
    const relayOrigin = await relay.ready;
    await applyMigrations(await relay.getD1Database("DB"));
    companion = runCompanion({
      ...process.env,
      HC_SOCKET: core.socketPath,
      HERDBEAT_PORT: "0",
      HERDBEAT_STATE_DIR: join(root, "companion"),
      HERDBEAT_RELAY_ORIGIN: relayOrigin.origin,
      HERDBEAT_RELAY_CONNECTOR_KEY: connectorKey,
      HERDBEAT_WEB_ORIGIN: webOrigin,
    });
    const directOrigin = await companion.origin;
    const remoteLink = companion.relayLink();
    const remoteId = new URL(remoteLink).searchParams.get("remote");
    async function discover() {
      const response = await fetch(new URL("/v1/environments", relayOrigin), {
        headers: { Authorization: `Bearer ${accountKey}`, Origin: webOrigin },
      });
      return response.json() as Promise<unknown>;
    }
    await expect.poll(discover).toEqual([{ id: remoteId, online: true }]);
    const direct = await other.newPage();
    const untrusted = await unpaired.newPage();
    const directScreen = await captureScreen(direct);
    const remoteScreen = await captureScreen(page);

    const relayFrames: Buffer[] = [];
    const relayRequests: Buffer[] = [];
    const relaySocketOrigin = relayOrigin.origin.replace("http:", "ws:");
    page.on("websocket", (socket) => {
      if (!socket.url().startsWith(relaySocketOrigin + "/")) return;
      socket.on("framereceived", ({ payload }) =>
        relayFrames.push(Buffer.from(payload)),
      );
      socket.on("framesent", ({ payload }) =>
        relayRequests.push(Buffer.from(payload)),
      );
    });
    // 检查远程工作台没有回退到本地 HTTP API。
    await page.route(`${directOrigin}/**`, (request) => request.abort());

    await direct.goto(directOrigin);
    await direct.getByLabel("Invitation code").fill(companion.invite());
    await direct.getByRole("button", { name: "Pair browser" }).click();
    await direct.getByRole("link", { name: "relay-probe" }).click();
    await expect.poll(directScreen).toContain("KEYS[]");

    await page.goto(remoteLink);
    await page.getByLabel("Cloud account key").fill(accountKey);
    await page.getByRole("button", { name: "Find environments" }).click();
    await page.getByRole("link", { name: "Open environment" }).click();
    await expect(
      page.getByRole("heading", { name: "Pair this browser" }),
    ).toBeVisible();
    const wrongLink = new URL(remoteLink);
    const pin = new URLSearchParams(wrongLink.hash.slice(1)).get("pin");
    if (!pin) throw new Error("Missing environment pin.");
    wrongLink.hash = "pin=" + (pin[0] === "A" ? "B" : "A") + pin.slice(1);
    await untrusted.goto(wrongLink.href);
    await untrusted.goto(remoteLink);
    await expect(
      untrusted.getByRole("heading", { name: "Environment key changed" }),
    ).toBeVisible();
    await untrusted
      .getByRole("button", { name: "Use new environment key" })
      .click();
    await untrusted.getByLabel("Cloud account key").fill(accountKey);
    await untrusted.getByRole("button", { name: "Find environments" }).click();
    await untrusted.getByRole("link", { name: "Open environment" }).click();
    await expect(
      untrusted.getByRole("heading", { name: "Pair this browser" }),
    ).toBeVisible();
    await expect(untrusted.locator("canvas")).toHaveCount(0);

    const invitation = companion.invite();
    await untrusted.routeWebSocket(`${relaySocketOrigin}/**`, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        const forged = Buffer.from(message);
        const last = forged.length - 1;
        forged[last] = (forged[last] ?? 0) ^ 1;
        socket.send(forged);
      });
    });
    await untrusted.getByLabel("Invitation code").fill(invitation);
    await untrusted.getByRole("button", { name: "Pair browser" }).click();
    await expect(untrusted.getByRole("alert")).toContainText(
      "Could not connect",
    );

    await page.getByLabel("Invitation code").fill(invitation);
    await page.getByRole("button", { name: "Pair browser" }).click();
    await page.getByRole("link", { name: "relay-probe" }).click();
    await expect.poll(remoteScreen).toContain("KEYS[]");
    await page.getByRole("button", { name: "Take control" }).click();
    await expect(
      page.getByRole("button", { name: "Send reply" }),
    ).toBeDisabled();
    await page.getByRole("textbox", { name: "Reply draft" }).fill("a");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect.poll(remoteScreen).toContain("KEYS[610d]");
    await expect.poll(directScreen).toContain("KEYS[610d]");
    const running = core.monitor && (await readProbe(core.monitor));
    const draft = page.getByRole("textbox", { name: "Reply draft" });
    await draft.fill("保留跨网草稿");
    await relay.dispose();
    relay = undefined;
    await expect(
      page.getByRole("button", { name: "Reconnect viewer" }),
    ).toBeVisible();
    core.update("z");
    await expect.poll(directScreen).toContain("KEYS[610d7a]");
    const offline = core.monitor && (await readProbe(core.monitor));
    if (running && offline) {
      expect(offline.pid).toBe(running.pid);
      expect(offline.keys).toBe("610d7a");
    }
    relay = runRelay(Number(relayOrigin.port));
    await relay.ready;
    await expect.poll(discover).toEqual([{ id: remoteId, online: true }]);
    await page.getByRole("button", { name: "Reconnect viewer" }).click();
    await expect.poll(remoteScreen).toContain("KEYS[610d7a]");
    await expect(draft).toHaveValue("保留跨网草稿");
    await expect(
      page.getByRole("button", { name: "Take control" }),
    ).toBeVisible();
    if (core.monitor && offline) {
      expect(await readProbe(core.monitor)).toEqual(offline);
      console.log("跨网恢复探针", offline);
    }
    expect(relayFrames.length).toBeGreaterThan(0);
    expect(relayRequests.length).toBeGreaterThan(0);
    expect(Buffer.concat(relayFrames).includes("KEYS[")).toBe(false);
    expect(Buffer.concat(relayFrames).includes("S0VZU1s")).toBe(false);
    expect(Buffer.concat(relayRequests).includes(invitation)).toBe(false);

    // 在新握手上重放旧请求密文，环境应拒绝。
    const oldRequest = relayRequests[0];
    if (!oldRequest) throw new Error("Missing relay request capture.");
    const replayed = await browser.newContext();
    try {
      const device = await replayed.newPage();
      await device.goto(remoteLink);
      await device.getByLabel("Cloud account key").fill(accountKey);
      await device.getByRole("button", { name: "Find environments" }).click();
      await device.getByRole("link", { name: "Open environment" }).click();
      await device.routeWebSocket(`${relaySocketOrigin}/**`, (socket) => {
        const server = socket.connectToServer();
        socket.onMessage(() => server.send(oldRequest));
      });
      await device.getByLabel("Invitation code").fill(companion.invite());
      await device.getByRole("button", { name: "Pair browser" }).click();
      await expect(device.getByRole("alert")).toContainText(
        "Could not connect",
      );
    } finally {
      await replayed.close();
    }

    await direct.getByRole("link", { name: "Trusted devices" }).click();
    await direct.getByRole("button", { name: "Revoke access" }).click();
    await expect(
      page.getByRole("heading", { name: "Pair this browser" }),
    ).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.getByRole("button", { name: "Reconnect this browser" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "This browser is not paired",
    );
    await direct.getByRole("link", { name: "All terminals" }).click();
    await direct.getByRole("link", { name: "relay-probe" }).click();
    await expect.poll(directScreen).toContain("KEYS[610d7a]");
  } finally {
    await Promise.all([
      other.close(),
      unpaired.close(),
      companion?.stop(),
      relay?.dispose(),
      webHost?.dispose(),
      core?.stop(),
    ]);
    rmSync(root, { recursive: true, force: true });
  }
});
