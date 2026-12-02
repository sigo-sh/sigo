import assert from "node:assert/strict";

import { encodeEnvironmentKey, openBrowserChannel, openCompanionChannel } from "@sigo/relay-tunnel";
import {
  MAX_RELAY_IMAGE_COMMAND_BYTES,
  readRelayJsonLines,
  RELAY_IMAGE_STREAM_PATH,
  tunnelFollowUpSchema,
} from "@sigo/relay/contract";
import { test } from "vitest";

// 隧道里的后续请求（SIGO-189）：浏览器在同一条端到端加密隧道上继续向 Companion 发请求（远程 Host 通道的上行），
// 不再为每次确认重新握手。上行与响应各用 HPKE exporter 派生的独立密钥和计数器。

const decoder = new TextDecoder();
const bytes = (text: string) => new Uint8Array(new TextEncoder().encode(text));

async function handshake() {
  const identity = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  if (!("publicKey" in identity)) throw new Error("Expected a key pair.");
  const raw = await crypto.subtle.exportKey("raw", identity.publicKey);
  if (!(raw instanceof ArrayBuffer)) throw new Error("Expected raw key bytes.");
  const pin = encodeEnvironmentKey(raw);
  const companion = await openCompanionChannel("env-1", identity.privateKey);
  const browser = await openBrowserChannel("env-1", pin, companion.greeting, bytes("first"));
  const accepted = await companion.accept(browser.encrypted);
  return { browser, accepted };
}

test("后续请求按序解密；响应方向的密钥解不开上行帧", async () => {
  const { browser, accepted } = await handshake();
  assert.equal(decoder.decode(accepted.request), "first");
  const one = await browser.seal(bytes("ready 1"));
  const two = await browser.seal(bytes("ready 2"));
  assert.equal(decoder.decode(await accepted.open(one)), "ready 1");
  assert.equal(decoder.decode(await accepted.open(two)), "ready 2");
  // 方向隔离：上行帧不能当响应解（不同密钥）。
  const three = await browser.seal(bytes("ready 3"));
  await assert.rejects(browser.decrypt(three));
});

test("上行帧被重放或乱序时解密失败", async () => {
  const { browser, accepted } = await handshake();
  // 第一段没送到：第二段先到，计数器对不上。
  await browser.seal(bytes("a"));
  const two = await browser.seal(bytes("b"));
  await assert.rejects(accepted.open(two));
  const again = await handshake();
  const first = await again.browser.seal(bytes("a"));
  assert.equal(decoder.decode(await again.accepted.open(first)), "a");
  await assert.rejects(again.accepted.open(first));
});

test("后续请求的形状按 relay 契约校验：只认允许列表里的路径与不超过上限的字符串请求体", () => {
  const body = JSON.stringify({ channel: "c", messages: [] });
  assert.deepEqual(tunnelFollowUpSchema.parse({ path: "/api/terminal/screen/update", body }), {
    path: "/api/terminal/screen/update",
    body,
  });
  for (const bad of [
    { path: "/api/terminal/input", body },
    { path: "/api/terminal/screen/update", body: 1 },
    { path: "/api/terminal/screen/update" },
    // 按 UTF-8 字节算上限：1366 个三字节汉字超过 4096 字节。
    { path: "/api/terminal/screen/update", body: "终".repeat(1366) },
    null,
  ])
    assert.equal(tunnelFollowUpSchema.safeParse(bad).success, false);
  assert.equal(
    tunnelFollowUpSchema.safeParse({
      path: "/api/terminal/screen/update",
      body: "终".repeat(1365),
    }).success,
    true,
  );
});

test("图片后续请求有独立的逐帧预算，屏幕请求仍限 4 KiB", () => {
  const path = RELAY_IMAGE_STREAM_PATH;
  const body = "a".repeat(MAX_RELAY_IMAGE_COMMAND_BYTES);
  assert.equal(tunnelFollowUpSchema.safeParse({ path, body }).success, true);
  assert.equal(tunnelFollowUpSchema.safeParse({ path, body: body + "a" }).success, false);
  assert.equal(tunnelFollowUpSchema.safeParse({ path, body: "{}\n{}" }).success, false);
  assert.equal(
    tunnelFollowUpSchema.safeParse({ path: "/api/terminal/screen/update", body }).success,
    false,
  );
});

test("图片桥接只接收完整、有界的 UTF-8 JSON 行", async () => {
  const record = bytes('{"path":"图"}\n{}\n');
  async function collect(...chunks: Uint8Array[]) {
    const stream = (async function* () {
      yield* chunks;
    })();
    const records: unknown[] = [];
    for await (const record of readRelayJsonLines(stream, 14)) records.push(record);
    return records;
  }
  assert.deepEqual(await collect(record.subarray(0, 10), record.subarray(10)), [
    { path: "图" },
    {},
  ]);
  await assert.rejects(collect(bytes('{"path":"图"}')), /Incomplete/u);
  await assert.rejects(collect(bytes('{"path":"图图"}\n')), /exceeds limit/u);
});
