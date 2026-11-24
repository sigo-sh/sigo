import { execFileSync } from "node:child_process";
import {
  createDecipheriv,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { runCompanion } from "./companion-fixture.js";

function deviceAt(request: APIRequestContext, currentOrigin: () => string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  async function post(path: string, data: object) {
    const origin = currentOrigin();
    return request.post(origin + path, { headers: { origin }, data });
  }
  return async function proved(
    path: string,
    purpose: string,
    data: object = {},
  ) {
    const response = await post("/api/challenge", { purpose });
    expect(response.ok()).toBeTruthy();
    const { challenge } = await response.json();
    return post(path, {
      ...data,
      challenge,
      key: publicKey.export({ format: "jwk" }),
      signature: sign(
        "sha256",
        Buffer.from(`Herdbeat device proof v1\n${purpose}\n${challenge}`),
        {
          key: privateKey,
          dsaEncoding: "ieee-p1363",
        },
      ).toString("base64url"),
    });
  };
}

test("请求缺少身份时提示核对，并提供仍有效的真实终端", async ({ request }) => {
  const root = mkdtempSync("/tmp/herd-inbox-");
  const socketPath = join(root, "hc.sock");
  const terminal = {
    address: "t1",
    state: "live",
    reported: true,
    foreground: {},
    status: { state: "blocked" },
  };
  const fixture = createSocketServer((socket) => {
    createInterface({ input: socket }).on("line", (line) => {
      const { id, method } = JSON.parse(line);
      const result =
        method === "hello"
          ? { core: { id: "fixture-core" }, generation: 1 }
          : { terminals: [terminal] };
      socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
    });
  });
  fixture.listen(socketPath);
  await once(fixture, "listening");
  const companion = runCompanion({
    PATH: process.env.PATH,
    HERDBEAT_PORT: "0",
    HERDBEAT_STATE_DIR: join(root, "companion"),
    HC_SOCKET: socketPath,
  });
  try {
    const origin = await companion.origin;
    const proved = deviceAt(request, () => origin);
    expect(
      (
        await proved("/api/pair", "pair", { invitation: companion.invite() })
      ).ok(),
    ).toBeTruthy();
    const response = await proved("/api/inbox", "inbox");
    expect(response.ok()).toBeTruthy();
    const { entries } = await response.json();
    expect(entries).toEqual([
      {
        title: "t1",
        terminal: {
          address: "t1",
          coreId: "fixture-core",
          environmentId: expect.any(String),
        },
      },
    ]);
    const target = { terminal: entries[0].terminal };
    const open = await proved("/api/inbox/open", "inbox", target);
    expect(await open.json()).toEqual({
      status: "current",
      reference: target.terminal,
    });
    terminal.status.state = "working";
    const cleared = await proved("/api/inbox/open", "inbox", target);
    expect(await cleared.json()).toEqual({ status: "handled" });
  } finally {
    try {
      await companion.stop();
    } finally {
      fixture.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("加密提醒可重复打开，且每次以真实 core 核实当前事项", async ({
  request,
}) => {
  const hc = process.env.HERDBEAT_TEST_HC;
  test.skip(!hc, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/herd-inbox-");
  const environment = {
    PATH: process.env.PATH,
    HOME: root,
    HC_SOCKET: join(root, "hc.sock"),
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  function core(...args: string[]) {
    return execFileSync(hc!, args, {
      env: environment,
      cwd: root,
      encoding: "utf8",
      timeout: 5000,
    });
  }

  const messages: string[] = [];
  const provider = createServer(async (incoming, outgoing) => {
    let body = "";
    for await (const chunk of incoming.setEncoding("utf8")) body += chunk;
    outgoing.setHeader("Content-Type", "application/json");
    if (incoming.url?.endsWith("/send")) {
      messages.push(body);
      outgoing.end(JSON.stringify({ data: { status: "ok", id: "ticket" } }));
    } else {
      outgoing.end(JSON.stringify({ data: { ticket: { status: "ok" } } }));
    }
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const binding = provider.address();
  if (!binding || typeof binding === "string")
    throw new Error("Missing provider");
  const companionEnvironment = {
    ...environment,
    HERDBEAT_PORT: "0",
    HERDBEAT_STATE_DIR: join(root, "companion"),
    HERDBEAT_EXPO_PUSH_ORIGIN: `http://127.0.0.1:${binding.port}`,
  };
  let companion: ReturnType<typeof runCompanion> | undefined;
  let coreStarted = false;
  try {
    core("server", "start");
    coreStarted = true;
    const { address } = JSON.parse(
      core(
        "run",
        "--bg",
        "--no-parent",
        "--no-notify",
        "--name",
        "private-agent",
        "python3",
        "-u",
        "-c",
        [
          "import sys",
          "def report(state): print(f'\\x1b]7501;state={state}\\x1b\\\\', end='', flush=True)",
          "report('blocked')",
          "for line in sys.stdin:",
          " if line.strip() == 'x': break",
          " report({'w': 'working', 'b': 'blocked'}[line.strip()])",
        ].join("\n"),
      ),
    );
    companion = runCompanion(companionEnvironment);
    let origin = await companion.origin;
    const proved = deviceAt(request, () => origin);

    expect(
      (
        await proved("/api/pair", "pair", { invitation: companion.invite() })
      ).ok(),
    ).toBeTruthy();
    async function list() {
      const response = await proved("/api/inbox", "inbox");
      expect(response.ok()).toBeTruthy();
      return (await response.json()).entries;
    }
    await expect.poll(async () => (await list()).length).toBe(1);
    const entries = await list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      request: { reference: { address } },
      title: "private-agent",
    });
    const key = randomBytes(32);
    const registration = randomUUID();
    expect(
      (
        await proved("/api/push/register", "push-register", {
          registration,
          encryptionKey: key.toString("base64"),
          token: "ExpoPushToken[test-token]",
        })
      ).ok(),
    ).toBeTruthy();
    await expect.poll(() => messages.length, { timeout: 10_000 }).toBe(1);
    expect(messages[0]).not.toContain("private-agent");
    const { data } = JSON.parse(messages[0]!);
    expect(data).toEqual({ registration, sealed: expect.any(String) });
    const packet = Buffer.from(data.sealed, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      packet.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(`Herdbeat push v1\n${registration}`));
    decipher.setAuthTag(packet.subarray(-16));
    const notification = JSON.parse(
      Buffer.concat([
        decipher.update(packet.subarray(12, -16)),
        decipher.final(),
      ]).toString(),
    );
    async function open(target: object) {
      const response = await proved("/api/inbox/open", "inbox", target);
      expect(response.ok()).toBeTruthy();
      return response.json();
    }
    expect(await open({ request: entries[0].request })).toMatchObject({
      status: "current",
      reference: { address },
    });
    await expect
      .poll(async () => (await open(notification)).delivery?.state, {
        timeout: 10_000,
      })
      .toBe("provider_accepted");
    const first = await open(notification);
    expect(first).toMatchObject({
      status: "current",
      delivery: { readAt: expect.any(Number), handledAt: null },
    });
    expect(await open(notification)).toEqual(first);

    await companion.stop();
    companion = runCompanion(companionEnvironment);
    origin = await companion.origin;
    expect((await proved("/api/connect", "connect")).ok()).toBeTruthy();
    expect((await open(notification)).delivery).toEqual(first.delivery);
    core("keys", address, "w", "enter");
    await expect
      .poll(async () => (await open(notification)).status)
      .toBe("handled");
    expect((await open(notification)).delivery.handledAt).toEqual(
      expect.any(Number),
    );
    core("keys", address, "b", "enter");
    await expect.poll(() => messages.length, { timeout: 10_000 }).toBe(2);
    expect((await open(notification)).status).toBe("superseded");
    const latest = await list();
    expect(latest).toHaveLength(1);
    core("keys", address, "x", "enter");
    await expect
      .poll(async () => (await open({ request: latest[0].request })).status)
      .toBe("terminal_unavailable");
  } finally {
    try {
      await companion?.stop();
    } finally {
      provider.closeAllConnections();
      provider.close();
      try {
        if (coreStarted) core("server", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
