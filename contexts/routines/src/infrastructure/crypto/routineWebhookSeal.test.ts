import { describe, expect, it } from "vitest";

import {
  importRoutineWebhookKeyRing,
  issueRoutineWebhookToken,
  openRoutineWebhookPath,
  routineWebhookTokenHash,
  sha256Hex,
} from "./routineWebhookSeal";

const USER = "9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b";
const KEY_1 = Buffer.alloc(32, 1).toString("base64url");
const KEY_2 = Buffer.alloc(32, 2).toString("base64url");

describe("routineWebhookSeal（SIGLA-2439，ADR-0305 §2 / §3）", () => {
  it("签在最高版本上，路径 `/v<n>/<user_id>.<raw>.<mac>` 验得回同一 user / raw", async () => {
    const ring = await importRoutineWebhookKeyRing(JSON.stringify({ 1: KEY_1, 2: KEY_2 }));
    const token = await issueRoutineWebhookToken(ring!, USER);
    expect(token.path).toMatch(/^\/v2\/[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    expect(await openRoutineWebhookPath(ring, token.path)).toEqual({
      userId: USER,
      raw: token.raw,
    });
  });

  it("旧版本签的地址在加了新 key 之后照常可用；退役该版本即失效", async () => {
    const old = await importRoutineWebhookKeyRing(JSON.stringify({ 1: KEY_1 }));
    const token = await issueRoutineWebhookToken(old!, USER);
    const rotated = await importRoutineWebhookKeyRing(JSON.stringify({ 1: KEY_1, 2: KEY_2 }));
    expect(await openRoutineWebhookPath(rotated, token.path)).not.toBeNull();
    const retired = await importRoutineWebhookKeyRing(JSON.stringify({ 2: KEY_2 }));
    expect(await openRoutineWebhookPath(retired, token.path)).toBeNull();
  });

  it("双版本 key 环下 `/v1/` 与 `/v2/` 令牌都能验过；退役 v1 后 `/v1/` 不过、`/v2/` 照过（SIGLA-2442）", async () => {
    const v1 = await issueRoutineWebhookToken(
      (await importRoutineWebhookKeyRing(JSON.stringify({ 1: KEY_1 })))!,
      USER,
    );
    const both = await importRoutineWebhookKeyRing(JSON.stringify({ 1: KEY_1, 2: KEY_2 }));
    const v2 = await issueRoutineWebhookToken(both!, USER);
    expect(v1.path.startsWith("/v1/")).toBe(true);
    expect(v2.path.startsWith("/v2/")).toBe(true);
    expect(await openRoutineWebhookPath(both, v1.path)).toEqual({ userId: USER, raw: v1.raw });
    expect(await openRoutineWebhookPath(both, v2.path)).toEqual({ userId: USER, raw: v2.raw });

    const retired = await importRoutineWebhookKeyRing(JSON.stringify({ 2: KEY_2 }));
    expect(await openRoutineWebhookPath(retired, v1.path)).toBeNull();
    expect(await openRoutineWebhookPath(retired, v2.path)).toEqual({ userId: USER, raw: v2.raw });
    // v1 的路径改写成 /v2/ 也不过：MAC 绑在签它的那把 key 上
    expect(await openRoutineWebhookPath(retired, v1.path.replace("/v1/", "/v2/"))).toBeNull();
  });

  it("MAC 错 / 换了 user_id / 形状不对 / 没有 key 环 → null", async () => {
    const ring = await importRoutineWebhookKeyRing(JSON.stringify({ 1: KEY_1 }));
    const { path } = await issueRoutineWebhookToken(ring!, USER);
    const flipped = path.slice(0, -1) + (path.endsWith("A") ? "B" : "A");
    expect(await openRoutineWebhookPath(ring, flipped)).toBeNull();
    expect(
      await openRoutineWebhookPath(
        ring,
        path.replace(USER, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
      ),
    ).toBeNull();
    expect(await openRoutineWebhookPath(ring, `${path}/extra`)).toBeNull();
    expect(await openRoutineWebhookPath(null, path)).toBeNull();
  });

  it("只认规范 base64url：末字符只改填充位的变体也拒", async () => {
    const ring = await importRoutineWebhookKeyRing(JSON.stringify({ 1: KEY_1 }));
    const { path } = await issueRoutineWebhookToken(ring!, USER);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const last = alphabet.indexOf(path.at(-1)!);
    const twin = path.slice(0, -1) + alphabet[last ^ 1]!;
    expect(await openRoutineWebhookPath(ring, twin)).toBeNull();
  });

  it("key 环坏形状 → null（不是 JSON / 版本非正整数 / key 不是 32 字节）", async () => {
    expect(await importRoutineWebhookKeyRing(undefined)).toBeNull();
    expect(await importRoutineWebhookKeyRing("nope")).toBeNull();
    expect(await importRoutineWebhookKeyRing(JSON.stringify({ 0: KEY_1 }))).toBeNull();
    expect(await importRoutineWebhookKeyRing(JSON.stringify({ 1: "short" }))).toBeNull();
    expect(await importRoutineWebhookKeyRing("{}")).toBeNull();
  });

  it("令牌哈希 = SHA-256(raw) 十六进制，64 字符，不含原文", async () => {
    const hash = await routineWebhookTokenHash("abc");
    expect(hash).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("sha256Hex（入件体 / 令牌哈希共用）", () => {
  it("字节的 SHA-256 十六进制，与 node:crypto 一致", async () => {
    const bytes = new TextEncoder().encode("hello webhook");
    const { createHash } = await import("node:crypto");
    expect(await sha256Hex(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
  });
});
