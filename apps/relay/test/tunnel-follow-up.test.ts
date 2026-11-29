import assert from "node:assert/strict";

import { encodeEnvironmentKey, openBrowserChannel, openCompanionChannel } from "@sigo/relay-tunnel";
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
