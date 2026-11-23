import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const companion = fileURLToPath(
  new URL("../../apps/companion/dist/main.js", import.meta.url),
);

test("邀请只配对一次，设备凭密钥读取隔离 core 的目录", async ({
  page,
  browser,
  request,
}) => {
  const root = mkdtempSync("/tmp/hb-");
  const socketPath = join(root, "core.sock");
  const terminal = {
    address: "t1",
    name: "herdbeat-directory-probe",
    title: "",
    state: "live",
  };
  // CI 在 Unix socket 边界复现 hc 的线协议。本地可切换到真实隔离 core。
  const hc = process.env.HERDBEAT_TEST_HC;
  const fixture = createServer((socket) => {
    let pending = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      pending += chunk;
      const newline = pending.indexOf("\n");
      if (newline < 0) return;
      const { id, method } = JSON.parse(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
      const result =
        method === "hello"
          ? { core: { id: "fixture-core" }, generation: 1 }
          : { terminals: [terminal] };
      socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
    });
  });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: root,
    HC_SESSION: "herdbeat-test",
    HC_SOCKET: socketPath,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    HERDBEAT_STATE_DIR: join(root, "state"),
    HERDBEAT_PORT: "0",
    HERDBEAT_ORIGIN: "",
  };
  delete env.HC_TERMINAL_ID;
  const runCore = (...args: string[]) =>
    execFileSync(hc ?? "hc", args, {
      env,
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
    });
  const other = await browser.newContext();
  let processHandle: ReturnType<typeof spawn> | undefined;
  let coreStarted = false;
  try {
    if (hc) {
      runCore("server", "start");
      coreStarted = true;
      const { address } = JSON.parse(
        runCore(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          terminal.name,
          "/bin/sleep",
          "60",
        ),
      );
      terminal.address = address;
    } else {
      fixture.listen(socketPath);
      await once(fixture, "listening");
    }

    processHandle = spawn(process.execPath, [companion], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const { stdout } = processHandle;
    if (!stdout) throw new Error("Companion stdout unavailable");
    const origin = await new Promise<string>((resolve, reject) => {
      let output = "";
      processHandle?.once("error", reject);
      processHandle?.once("exit", (code) =>
        reject(new Error(`Companion exited: ${code}`)),
      );
      stdout.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
        const match = output.match(
          /Listening at (http:\/\/127\.0\.0\.1:\d+)\n/,
        );
        if (match?.[1]) resolve(match[1]);
      });
    });
    const invitation = execFileSync(process.execPath, [companion, "invite"], {
      env,
      encoding: "utf8",
    }).trim();

    expect(
      (
        await request.post(`${origin}/api/terminals`, {
          headers: { origin },
          data: {},
        })
      ).status(),
    ).toBe(401);
    await page.goto(origin);
    await expect(
      page.getByRole("heading", { name: "Pair this browser" }),
    ).toBeVisible();
    await page.getByLabel("Invitation code").fill(invitation);
    await page.getByRole("button", { name: "Pair browser" }).click();
    await expect(
      page.getByRole("row", { name: new RegExp(terminal.name) }),
    ).toContainText(terminal.address);
    await page.reload();
    await expect(
      page.getByRole("row", { name: new RegExp(terminal.name) }),
    ).toBeVisible();

    const unpaired = await other.newPage();
    await unpaired.goto(origin);
    await unpaired.getByLabel("Invitation code").fill(invitation);
    await unpaired.getByRole("button", { name: "Pair browser" }).click();
    await expect(unpaired.getByRole("alert")).toHaveText(
      "This invitation is invalid or has already been used.",
    );
    await expect(
      unpaired.getByRole("row", { name: new RegExp(terminal.name) }),
    ).toHaveCount(0);

    const cookies = await page.context().cookies(origin);
    expect(cookies).toHaveLength(1);
    const cookieHeader = cookies
      .map(({ name, value }) => `${name}=${value}`)
      .join("; ");
    await other.addCookies(cookies);
    await unpaired.reload();
    await expect(
      unpaired.getByRole("heading", { name: "Environment unavailable" }),
    ).toBeVisible();
    await expect(
      unpaired.getByRole("row", { name: new RegExp(terminal.name) }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Sign out" }).click();
    expect(
      (
        await request.post(`${origin}/api/challenge`, {
          headers: { origin, cookie: cookieHeader },
          data: { purpose: "directory" },
        })
      ).status(),
    ).toBe(401);
    await expect(
      page.getByRole("button", { name: "Reconnect this browser" }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Reconnect this browser" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Reconnect this browser" }).click();
    await expect(
      page.getByRole("row", { name: new RegExp(terminal.name) }),
    ).toBeVisible();
  } finally {
    await other.close();
    if (
      processHandle &&
      processHandle.exitCode === null &&
      processHandle.signalCode === null
    ) {
      const stopped = once(processHandle, "exit");
      processHandle.kill();
      await stopped;
    }
    if (fixture.listening) {
      fixture.close();
      await once(fixture, "close");
    }
    if (coreStarted) runCore("server", "stop");
    rmSync(root, { recursive: true, force: true });
  }
});
