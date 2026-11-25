import { createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  MAX_SEALED_PUSH_LENGTH,
  pushAlertText,
  pushContentSchema,
  type PushContent,
} from "@sigo/notifications/contract";
import { fitPushContent, Notifications, type InboxSource } from "@sigo/notifications/server";
import type {
  InboxEntry,
  InboxRequest,
  InboxResolution,
  TerminalInbox,
  TerminalReference,
} from "@sigo/terminals/contract";
import { afterEach, expect, test } from "vitest";

// 推送分级、去重、前台查看时不推送与密封内容上限：Notifications 读一份可控的投影，
// 发往本地 Expo Push 假服务；断言假服务收到的明文和设备解密后的内容。

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).toReversed()) await step();
});

interface ExpoMessage {
  to: string;
  title?: string;
  body?: string;
  data: { registration: string; sealed: string };
  priority: string;
  interruptionLevel?: string;
  mutableContent?: boolean;
  badge?: number;
}

async function fakeExpo() {
  const raw: string[] = [];
  const server: Server = createServer(async (incoming, outgoing) => {
    let body = "";
    for await (const chunk of incoming.setEncoding("utf8")) body += chunk;
    outgoing.setHeader("Content-Type", "application/json");
    if (incoming.url?.endsWith("/send")) {
      raw.push(body);
      outgoing.end(JSON.stringify({ data: { status: "ok", id: randomUUID() } }));
    } else outgoing.end(JSON.stringify({ data: {} }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing provider address.");
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    origin: `http://127.0.0.1:${address.port}`,
    raw,
    messages: () => raw.map((body) => JSON.parse(body) as ExpoMessage),
  };
}

function open(key: Buffer, { registration, sealed }: ExpoMessage["data"]): PushContent {
  const packet = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12));
  decipher.setAAD(Buffer.from(`Sigo push v1\n${registration}`));
  decipher.setAuthTag(packet.subarray(-16));
  return pushContentSchema.parse(
    JSON.parse(
      Buffer.concat([decipher.update(packet.subarray(12, -16)), decipher.final()]).toString(),
    ),
  );
}

const reference = (address: string): TerminalReference => ({
  environmentId: "environment",
  coreId: "core",
  address,
});

function entry(address: string, patch: Partial<InboxEntry>): InboxEntry {
  return {
    reference: reference(address),
    group: "idle",
    state: "idle",
    title: `agent-${address}`,
    kind: null,
    message: null,
    progress: null,
    since: Date.now() + 1000,
    turn: 1,
    parent: null,
    cwd: null,
    request: null,
    ...patch,
  };
}

function blocked(address: string, message: string, createdAt = 1, turn = 1): InboxEntry {
  const since = Date.now() + 1000;
  const request: InboxRequest = {
    reference: reference(address),
    createdAt,
    turn,
    blockedAt: since,
  };
  return entry(address, {
    group: "attention",
    state: "blocked",
    kind: "question",
    message,
    since,
    turn,
    request,
  });
}

/** 可控的 Agent 投影：改条目后通知推送循环。 */
function projection() {
  let inbox: TerminalInbox = { entries: [], fallback: null };
  const listeners = new Set<() => void>();
  const source: InboxSource = {
    current: () => ({
      inbox,
      resolve: (): InboxResolution => ({ status: "current", reference: reference("t1") }),
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(entries: InboxEntry[]) {
      inbox = { entries, fallback: null };
      for (const listener of listeners) listener();
    },
  };
}

async function startPush(options: { tail?: string[]; platform?: "ios" | "android" } = {}) {
  const expo = await fakeExpo();
  const directory = mkdtempSync(join(tmpdir(), "sigo-push-"));
  const notifications = new Notifications(directory, expo.origin);
  const key = randomBytes(32);
  const registration = randomUUID();
  notifications.register("phone", {
    registration,
    encryptionKey: key.toString("base64"),
    token: "ExpoPushToken[phone]",
    platform: options.platform ?? "ios",
  });
  const viewing = new Set<string>();
  const { source, set } = projection();
  const shutdown = new AbortController();
  const running = notifications.run(
    source,
    () => ["phone"],
    {
      viewing: ({ address }) => viewing.has(address),
      tail: async () => options.tail ?? [],
    },
    shutdown.signal,
  );
  cleanup.push(async () => {
    shutdown.abort();
    await running;
    notifications.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { expo, key, set, viewing, notifications };
}

test("假服务收到的明文只有占位文案，密封内容可解出标题、问题和末尾几行", async () => {
  const secret = "要把 secret-branch 推到 origin 吗？";
  const { expo, key, set } = await startPush({ tail: ["$ git push", "remote: private-repo"] });
  set([blocked("t1", secret)]);
  await expect.poll(() => expo.raw.length).toBe(1);
  const [raw] = expo.raw;
  for (const text of [secret, "agent-t1", "git push", "private-repo", "t1"])
    expect(raw).not.toContain(text);
  const [message] = expo.messages();
  expect(message).toMatchObject({
    title: "Sigo",
    body: "有新提醒，打开应用查看。",
    mutableContent: true,
    interruptionLevel: "time-sensitive",
    priority: "high",
    badge: 1,
  });
  expect(Buffer.byteLength(raw!)).toBeLessThanOrEqual(4096);
  const content = open(key, message!.data);
  expect(content).toMatchObject({
    state: "blocked",
    title: "agent-t1",
    message: secret,
    tail: ["$ git push", "remote: private-repo"],
  });
  expect(pushAlertText(content)).toEqual({
    title: "agent-t1",
    body: `${secret}\n$ git push\nremote: private-repo`,
  });
});

test("error 用 active、done 用 passive，同一 turn 只推一次，同一终端共用 thread", async () => {
  const { expo, key, set } = await startPush();
  set([entry("t2", { group: "attention", state: "error", message: "构建失败" })]);
  await expect.poll(() => expo.raw.length).toBe(1);
  set([entry("t2", { group: "attention", state: "error", message: "构建失败" })]);
  set([entry("t2", { group: "done", state: "done", message: "审查 MR 769 完成" })]);
  await expect.poll(() => expo.raw.length).toBe(2);
  // 同一 turn 再次进入 done / error 不重复。
  set([entry("t2", { group: "attention", state: "error" })]);
  set([entry("t2", { group: "done", state: "done" })]);
  set([entry("t2", { group: "done", state: "done", turn: 2 })]);
  await expect.poll(() => expo.raw.length).toBe(3);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(expo.raw).toHaveLength(3);
  const messages = expo.messages();
  expect(messages.map(({ interruptionLevel, priority }) => [interruptionLevel, priority])).toEqual([
    ["active", "high"],
    ["passive", "normal"],
    ["passive", "normal"],
  ]);
  // 没有未读的等你处理：角标为 0。
  expect(messages.map(({ badge }) => badge)).toEqual([0, 0, 0]);
  const contents = messages.map(({ data }) => open(key, data));
  expect(contents.map(({ state }) => state)).toEqual(["error", "done", "done"]);
  expect(new Set(contents.map(({ thread }) => thread)).size).toBe(1);
  expect(pushAlertText(contents[0]!).body).toBe("构建失败");
  expect(pushAlertText(contents[2]!).body).toBe("已完成");
});

test("有设备在前台查看该终端时不推送；查看结束后新请求照常推送", async () => {
  const { expo, key, set, viewing, notifications } = await startPush();
  viewing.add("t3");
  set([blocked("t3", "第一次请求", 1, 1)]);
  set([blocked("t3", "第一次请求", 1, 1), entry("t4", { state: "done", group: "done" })]);
  // t4 没人在看，照常推送；t3 被压下。
  await expect.poll(() => expo.raw.length).toBe(1);
  expect(open(key, expo.messages()[0]!.data).state).toBe("done");
  viewing.delete("t3");
  // 同一请求在查看期间已被看到，结束查看后不补推。
  set([blocked("t3", "第一次请求", 1, 1)]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(expo.raw).toHaveLength(1);
  set([blocked("t3", "第二次请求", 1, 2)]);
  await expect.poll(() => expo.raw.length).toBe(2);
  const second = expo.messages()[1]!;
  expect(open(key, second.data)).toMatchObject({ state: "blocked", message: "第二次请求" });
  // 被压下的那条不计入未读角标。
  expect(second.badge).toBe(1);
  expect(notifications.open("phone", open(key, second.data).deliveryId)).toMatchObject({ turn: 2 });
});

test("角标等于未读的等你处理数，读过的不再计入", async () => {
  const { expo, key, set, notifications } = await startPush();
  set([blocked("t5", "一")]);
  await expect.poll(() => expo.raw.length).toBe(1);
  set([blocked("t5", "一"), blocked("t6", "二")]);
  await expect.poll(() => expo.raw.length).toBe(2);
  expect(expo.messages().map(({ badge }) => badge)).toEqual([1, 2]);
  const first = open(key, expo.messages()[0]!.data);
  notifications.recordRead("phone", first.deliveryId, {
    status: "current",
    reference: reference("t5"),
  });
  set([blocked("t5", "一"), blocked("t6", "二"), blocked("t7", "三")]);
  await expect.poll(() => expo.raw.length).toBe(3);
  expect(expo.messages()[2]!.badge).toBe(2);
});

test("Android 只发 data 消息，没有可见文案", async () => {
  const { expo, key, set } = await startPush({ platform: "android" });
  set([blocked("t8", "安卓上的问题")]);
  await expect.poll(() => expo.raw.length).toBe(1);
  const [message] = expo.messages();
  expect(Object.keys(message!).sort()).toEqual(["data", "priority", "to", "ttl"]);
  expect(open(key, message!.data).message).toBe("安卓上的问题");
});

test("超长内容先截掉末尾几行，再截问题文本，密封后不超过上限", async () => {
  const longLine = "行".repeat(300);
  const { expo, key, set } = await startPush({
    tail: Array.from({ length: 6 }, (_, index) => `${index}:${longLine}`),
  });
  set([blocked("t9", "问".repeat(2000))]);
  await expect.poll(() => expo.raw.length).toBe(1);
  const [message] = expo.messages();
  expect(message!.data.sealed.length).toBeLessThanOrEqual(MAX_SEALED_PUSH_LENGTH);
  expect(Buffer.byteLength(expo.raw[0]!)).toBeLessThanOrEqual(4096);
  const content = open(key, message!.data);
  expect(content.tail).toEqual([]);
  expect(content.message).toMatch(/^问+…$/);

  const kept = fitPushContent({
    deliveryId: randomUUID(),
    state: "blocked",
    title: "agent",
    message: "短问题",
    tail: Array.from({ length: 6 }, (_, index) => `${index}:${longLine}`),
    thread: "thread",
  });
  // 只丢最早的几行，保留离问题最近的末尾行。
  expect(kept.message).toBe("短问题");
  expect(kept.tail.length).toBeGreaterThan(0);
  expect(kept.tail.at(-1)).toBe(`5:${longLine}`);
  expect(kept.tail.length).toBeLessThan(6);
});
