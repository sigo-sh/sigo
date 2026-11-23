import { describe, expect, it } from "vitest";

import { openWsTicket, sealWsTicket } from "@sigla/bot/server";
import { openDesktopNodeToken, sealDesktopNodeToken } from "@sigla/execution-target/server";

import type { Env } from "../bindings";
import {
  readDesktopNodeKey,
  readDesktopNodeRefKeys,
  readKekRing,
  readWsTicketKey,
} from "./modelCredential";

// bot 的两根密钥分立（SIG-82，ADR-0320 §9）：凭证信封只认 `CREDENTIAL_KEK`、token MAC 只认 `TOKEN_MAC_ROOT`（委托根随交易执行
// 环境搬到 apps/execution，SIG-88）。每根各取一条用例：另一根换值不影响这一根（证明装配点读的是自己那根）；这一根换成另一根的值，
// 用它加密 / 签出的东西就解不开 / MAC 不过（两根互换后彼此解不开）。

const root = (fill: number) => `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)))}`;
const ROOTS = {
  CREDENTIAL_KEK: root(0x42),
  TOKEN_MAC_ROOT: root(0x44),
} as const;
type RootName = keyof typeof ROOTS;

/** 只带两根 secret 的 Env 替身，按名覆盖其中几根的值。 */
function envWith(overrides: Partial<Record<RootName, string>> = {}): Env {
  const values = { ...ROOTS, ...overrides };
  const secret = (value: string) => ({ get: async () => value });
  return {
    CREDENTIAL_KEK: secret(values.CREDENTIAL_KEK),
    TOKEN_MAC_ROOT: secret(values.TOKEN_MAC_ROOT),
  } as unknown as Env;
}

const IV = new Uint8Array(12).fill(7);
const PLAIN = new TextEncoder().encode("owner-dek");

async function encryptWith(key: CryptoKey): Promise<ArrayBuffer> {
  return crypto.subtle.encrypt({ name: "AES-GCM", iv: IV }, key, PLAIN);
}

async function decryptWith(key: CryptoKey, sealed: ArrayBuffer): Promise<string> {
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: IV }, key, sealed),
  );
}

describe("两根密钥互不相通", () => {
  it("凭证 KEK 只认 CREDENTIAL_KEK：换成 token MAC 根的值，凭证信封解不开", async () => {
    const sealed = await encryptWith((await readKekRing(envWith())).current.key);

    const othersChanged = envWith({ TOKEN_MAC_ROOT: root(2) });
    expect(await decryptWith((await readKekRing(othersChanged)).current.key, sealed)).toBe(
      "owner-dek",
    );

    const swapped = envWith({ CREDENTIAL_KEK: ROOTS.TOKEN_MAC_ROOT });
    await expect(decryptWith((await readKekRing(swapped)).current.key, sealed)).rejects.toThrow();
  });

  it("token MAC 只认 TOKEN_MAC_ROOT：换成委托根的值，WS ticket MAC 不过", async () => {
    const userId = "00000000-0000-4000-8000-000000000001";
    const raw = "a".repeat(43);
    const ticket = await sealWsTicket(await readWsTicketKey(envWith()), userId, raw);

    const othersChanged = envWith({ CREDENTIAL_KEK: root(1) });
    expect(await openWsTicket(await readWsTicketKey(othersChanged), ticket)).toEqual({
      userId,
      raw,
    });

    const swapped = envWith({ TOKEN_MAC_ROOT: ROOTS.CREDENTIAL_KEK });
    expect(await openWsTicket(await readWsTicketKey(swapped), ticket)).toBeNull();
  });
});

describe("token MAC 根的轮换窗口（SIG-82）", () => {
  it("不过期的节点引用：换根后只要旧根挂在 TOKEN_MAC_ROOT_PREVIOUS 上仍能验过；没挂就验不过", async () => {
    const userId = "00000000-0000-4000-8000-000000000001";
    const nodeRef = await sealDesktopNodeToken(
      await readDesktopNodeKey(envWith()),
      userId,
      "b".repeat(36),
    );
    const rotated = envWith({ TOKEN_MAC_ROOT: root(0x45) });
    const opens = async (env: Env) => {
      for (const key of await readDesktopNodeRefKeys(env)) {
        if ((await openDesktopNodeToken(key, nodeRef)) !== null) return true;
      }
      return false;
    };

    expect(await opens(envWith())).toBe(true);
    expect(await opens(rotated)).toBe(false);
    const withPrevious = {
      ...rotated,
      TOKEN_MAC_ROOT_PREVIOUS: { get: async () => ROOTS.TOKEN_MAC_ROOT },
    } as Env;
    expect(await opens(withPrevious)).toBe(true);
  });
});
