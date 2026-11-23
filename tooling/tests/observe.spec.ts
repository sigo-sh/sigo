import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

import { runCompanion } from "./companion-fixture.js";

const probe = fileURLToPath(
  new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url),
);
const hc = process.env.HERDBEAT_TEST_HC;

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
        update: (value: string) => run("keys", "t7", value),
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
  const viewers = new Set<Socket>();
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
          expect(kind).toBe(1);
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
        } else {
          expect(method).toBe("terminal.attach");
          expect(params).toMatchObject({
            terminal: "t7",
            observe: true,
            resize_notifications: true,
          });
          reply({
            channel: 1,
            resize_notifications: true,
            terminal: { address: "t7" },
          });
          const grid = Buffer.alloc(4);
          grid.writeUInt16LE(80);
          grid.writeUInt16LE(24, 2);
          socket.write(fixtureFrame(1, 3, grid));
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
  return () =>
    page
      .locator("canvas")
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
