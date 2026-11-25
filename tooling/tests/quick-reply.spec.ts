import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  inboxPreviewSchema,
  inboxReplyResultSchema,
  terminalInboxSchema,
  terminalObserveEventSchema,
  type InboxRequest,
  type TerminalControlEvent,
} from "../../contexts/terminals/src/contract.ts";
import {
  createDevice,
  environmentRequest,
  environmentStream,
  proveDevice,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// SIGO-78 快速回复对照真实隔离 core：探针把终端设成 raw 模式，原样记下收到的每个字节；
// 状态由测试经 FIFO 指挥（不占用终端输入）。断言探针字节与快速回复发出的逐字节一致，
// 过期请求一个字节都不送达，白名单以外的输入被拒绝，过期说明里的处理者只认 Sigo 自己看到的接管。

const PROBE = String.raw`
import base64, os, sys, threading, tty
ctl, log = sys.argv[1], sys.argv[2]
b = lambda text: base64.b64encode(text.encode()).decode()
def write(text):
    sys.stdout.write(text)
    sys.stdout.flush()
def control():
    while True:
        with open(ctl) as commands:
            for line in commands:
                command = line.strip()
                if command == 'b':
                    write('\r\n? 要继续推送吗？\r\n  1 推送\r\n  2 先等等\r\n')
                    write('\x1b]7501;state=blocked:kind=question:msg=' + b('要继续推送吗？') + '\x1b\\')
                elif command == 'i':
                    write('\x1b]7501;state=idle\x1b\\')
threading.Thread(target=control, daemon=True).start()
tty.setraw(0)
with open(log, 'ab', buffering=0) as out:
    while True:
        data = os.read(0, 1024)
        if not data: break
        out.write(data)
`;

test("快速回复逐字节送达当前请求；过期请求不送达并说明处理者；白名单外的输入被拒绝", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hc = process.env.SIGO_TEST_HC;
  test.skip(!hc, "需要隔离的真实 hc");
  const root = mkdtempSync("/tmp/sigo-quick-reply-");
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
  const core = (...args: string[]) =>
    execFileSync(hc!, args, { env: environment, cwd: root, encoding: "utf8", timeout: 15_000 });
  const ctl = join(root, "ctl");
  const log = join(root, "bytes.log");
  writeFileSync(join(root, "probe.py"), PROBE);
  writeFileSync(log, "");
  execFileSync("mkfifo", [ctl]);
  /** 探针至今收到的全部字节（十六进制）。 */
  const received = () => readFileSync(log).toString("hex");
  let linked: LinkedEnvironment | undefined;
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
        "probe",
        "python3",
        "-u",
        join(root, "probe.py"),
        ctl,
        log,
      ),
    ) as { address: string };
    const state = () =>
      (JSON.parse(core("get", address, "--json")) as { status: { state: string } | null }).status
        ?.state;
    linked = await startLinkedEnvironment({ browser, root, coreSocket: environment.HC_SOCKET });
    const target = linked.target;
    const [phone, laptop] = await Promise.all([createDevice(), createDevice()]);
    const phoneSession = await linked.trust(phone, { name: "Ada 的 iPhone", kind: "phone" });
    const laptopSession = await linked.trust(laptop, { name: "MacBook Pro", kind: "computer" });

    async function call(device: TestDevice, session: string, path: string, body: object) {
      const proof = await proveDevice(target, device, "inbox", session);
      return environmentRequest(target, path, { ...body, ...proof }, session);
    }
    /** 指挥探针进入 blocked，等它出现在 Inbox 里，返回这次请求的身份。 */
    async function block(previous?: InboxRequest): Promise<InboxRequest> {
      writeFileSync(ctl, "b\n");
      let request: InboxRequest | null | undefined;
      await expect(async () => {
        const reply = await call(phone, phoneSession, "/api/inbox", {});
        expect(reply.status).toBe(200);
        const entry = terminalInboxSchema
          .parse(reply.body)
          .entries.find(({ reference }) => reference.address === address);
        request = entry?.state === "blocked" ? entry.request : undefined;
        expect(request).toBeTruthy();
        // 投影可能还停在上一次 blocked：等到新请求的身份出现。
        expect(request!.blockedAt).not.toBe(previous?.blockedAt);
      }).toPass({ timeout: 20_000 });
      return request!;
    }
    async function settle(next: string) {
      writeFileSync(ctl, next === "idle" ? "i\n" : "b\n");
      await expect.poll(state, { timeout: 15_000 }).toBe(next);
    }
    const reply = async (request: InboxRequest, input: unknown) => {
      const result = await call(phone, phoneSession, "/api/inbox/reply", { request, input });
      return { status: result.status, body: result.body };
    };

    const first = await block();
    const coreId = first.reference.coreId;

    // 另一台设备经中继查看同一终端：快速回复接管后它看到「Ada 的 iPhone」在操作。
    const proof = await proveDevice(target, laptop, "observe", laptopSession);
    const stream = await environmentStream(
      target,
      "/api/observe",
      { reference: first.reference, ...proof },
      laptopSession,
    );
    expect(stream.status).toBe(200);
    const watched: { control?: TerminalControlEvent } = {};
    void (async () => {
      try {
        for await (const line of stream.lines) {
          const event = terminalObserveEventSchema.parse(line);
          if (event.kind === "control") watched.control = event;
        }
      } catch {
        // 测试结束时关闭。
      }
    })();
    await expect.poll(() => watched.control?.owner).toBe("none");

    // preview：请求仍有效，带回终端末尾几行与 agent 状态。
    const preview = await call(phone, phoneSession, "/api/inbox/preview", { request: first });
    expect(preview.status).toBe(200);
    const shown = inboxPreviewSchema.parse(preview.body);
    expect(shown).toMatchObject({ status: "current", agent: { state: "blocked" } });
    expect(shown.status === "current" && shown.tail).toEqual(
      expect.arrayContaining(["? 要继续推送吗？", "  1 推送", "  2 先等等"]),
    );

    // 白名单以外的输入：一律 400，探针一个字节都没收到。
    for (const input of [
      { kind: "key", key: "x" },
      { kind: "key", key: "0" },
      { kind: "key", key: "ctrl+c" },
      { kind: "key", key: "tab" },
      { kind: "text", text: "rm -rf /\u001b[A" },
      { kind: "text", text: "第一行\n第二行" },
      { kind: "text", text: "\u0003" },
      { kind: "text", text: "   " },
      { kind: "text", text: "a".repeat(1001) },
      { kind: "data", data: Buffer.from("1").toString("base64") },
      { kind: "key", key: "1", extra: true },
    ]) {
      expect((await reply(first, input)).status, JSON.stringify(input)).toBe(400);
    }
    expect(received()).toBe("");

    // 当前请求：每次发送逐字节送达，按键次数一致；回执带最新状态。
    const sends: [unknown, string][] = [
      [{ kind: "key", key: "2" }, "32"],
      [{ kind: "key", key: "enter" }, "0d"],
      [{ kind: "key", key: "esc" }, "1b"],
      [{ kind: "key", key: "9" }, "39"],
      [
        { kind: "text", text: "先等我在 Android 上测完" },
        Buffer.from("先等我在 Android 上测完\r").toString("hex"),
      ],
    ];
    let expected = "";
    for (const [input, bytes] of sends) {
      const result = await reply(first, input);
      expect(result.status).toBe(200);
      expect(inboxReplyResultSchema.parse(result.body)).toEqual({
        status: "sent",
        agent: { state: "blocked", title: "probe", since: first.blockedAt },
      });
      expected += bytes;
      await expect.poll(received).toBe(expected);
    }
    await expect
      .poll(() => watched.control)
      .toMatchObject({ owner: "other", holder: { kind: "device", name: "Ada 的 iPhone" } });

    // 另一台设备先答复：MacBook Pro 经中继接管并输入，agent 随后空闲。手机再用同一请求回复：
    // handled，探针一个字节都没多收；过期说明对得上处理者（设备名与时间）和 agent 现在的状态。
    const control = watched.control!;
    const take = await environmentRequest(
      target,
      "/api/terminal/control",
      { streamId: control.streamId, generation: control.generation, grid: { cols: 80, rows: 24 } },
      laptopSession,
    );
    expect(take.status).toBe(200);
    const receipt = take.body as { generation: string; receipt: string };
    const before = Date.now();
    const typed = await environmentRequest(
      target,
      "/api/terminal/input",
      {
        streamId: control.streamId,
        ...receipt,
        command: { kind: "data", data: Buffer.from("1").toString("base64") },
      },
      laptopSession,
    );
    expect(typed.status).toBe(200);
    expected += "31";
    await expect.poll(received).toBe(expected);
    await settle("idle");
    const handled = await reply(first, { kind: "key", key: "1" });
    expect(handled.status).toBe(200);
    const stale = inboxReplyResultSchema.parse(handled.body);
    expect(stale).toMatchObject({
      status: "handled",
      agent: { state: "idle", title: "probe" },
      handler: { holder: { kind: "device", name: "MacBook Pro" }, input: null },
    });
    expect(stale.status === "handled" && stale.handler!.at).toBeGreaterThanOrEqual(before - 1000);
    // preview 给同一份过期说明。
    const previewHandled = inboxPreviewSchema.parse(
      (await call(phone, phoneSession, "/api/inbox/preview", { request: first })).body,
    );
    expect(previewHandled).toEqual(stale);

    // 新请求替代旧请求：旧请求的回复返回 superseded，探针不收字节。
    const second = await block(first);
    expect(second.blockedAt).not.toBe(first.blockedAt);
    const superseded = await reply(first, { kind: "key", key: "1" });
    expect(superseded.status).toBe(200);
    expect(inboxReplyResultSchema.parse(superseded.body)).toMatchObject({
      status: "superseded",
      agent: { state: "blocked" },
    });

    // Sigo 之外答复（hc keys 直接输入）：对不上处理者，handler 为 null（「已在别处处理」）。
    core("keys", address, "1");
    expected += "31";
    await expect.poll(received).toBe(expected);
    await settle("idle");
    const elsewhere = await reply(second, { kind: "text", text: "推送" });
    expect(elsewhere.status).toBe(200);
    expect(inboxReplyResultSchema.parse(elsewhere.body)).toEqual({
      status: "handled",
      agent: { state: "idle", title: "probe", since: expect.any(Number) },
      handler: null,
    });

    // 快速回复后的过期说明带上那次发了什么。
    const third = await block(second);
    expect((await reply(third, { kind: "key", key: "3" })).status).toBe(200);
    expected += "33";
    await expect.poll(received).toBe(expected);
    await settle("idle");
    expect(
      inboxReplyResultSchema.parse((await reply(third, { kind: "key", key: "1" })).body),
    ).toMatchObject({
      status: "handled",
      handler: {
        holder: { kind: "device", name: "Ada 的 iPhone" },
        input: { kind: "key", key: "3" },
      },
    });

    // 终端结束：terminal_unavailable，不送达。
    const fourth = await block(third);
    core("kill", address);
    await expect.poll(() => JSON.parse(core("get", address, "--json")).state).toBe("finished");
    const gone = await reply(fourth, { kind: "key", key: "1" });
    expect(gone.status).toBe(200);
    expect(inboxReplyResultSchema.parse(gone.body)).toMatchObject({
      status: "terminal_unavailable",
      agent: null,
    });
    expect(received()).toBe(expected);
    expect(coreId).toBeTruthy();
    stream.close();
  } finally {
    try {
      await linked?.dispose();
    } finally {
      try {
        if (coreStarted) core("server", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
