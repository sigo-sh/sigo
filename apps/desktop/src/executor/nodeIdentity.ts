import { CLIENT_APP_VERSION_HEADER, formatAppVersion } from "@sigla/client-version";
import { claimDesktopNodeEndpoint } from "@sigla/execution-target/contract";

import type { NodeCredentials } from "../shared/executorChannel";
import { fromBase64Url, toBase64Url } from "./base64url";
import type { NodeSigner } from "./nodeConnection";

/**
 * 节点密钥（ADR-0262 §1，规格 §2）：执行器本机生成 Ed25519 密钥对，私钥（PKCS#8）只存执行器自己的 Keychain 条目，
 * DO 只存公钥。main 只拿到 `nodeId` / `nodeRef` / 名字，碰不到私钥。
 */

/** Keychain 条目（执行器自己的，`native/keychain`）：值是 PKCS#8 的 base64url。 */
export interface NodeKeyStore {
  get(): string | null;
  set(value: string): void;
  delete(): void;
}

export type ClaimResult =
  | { readonly ok: true; readonly credentials: NodeCredentials }
  | { readonly ok: false; readonly status: number };

/** 接入第 4 步：生成密钥 → 带接入码认领 → 认领成功才把私钥写进 Keychain（失败不留垃圾条目）。 */
export async function claimNode(input: {
  readonly code: string;
  readonly botOrigin: string;
  /** 桌面 App 版本：最低客户端版本闸（ADR-0319 §6）的 `X-Sigla-App-Version: desktop/<版本>`。 */
  readonly appVersion: string;
  readonly store: NodeKeyStore;
  readonly fetch?: typeof fetch;
}): Promise<ClaimResult> {
  const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const publicKey = toBase64Url(
    new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)),
  );
  // 线上形状按契约 `claimDesktopNodeEndpoint`（SIG-228）：请求体按它的入参 schema 组装，回执按它的响应 schema 解析
  const request = claimDesktopNodeEndpoint.request.parse({ code: input.code, publicKey });
  const response = await (input.fetch ?? fetch)(
    new URL(claimDesktopNodeEndpoint.path, input.botOrigin),
    {
      method: claimDesktopNodeEndpoint.method,
      headers: {
        "Content-Type": "application/json",
        [CLIENT_APP_VERSION_HEADER]: formatAppVersion({
          platform: "desktop",
          version: input.appVersion,
        }),
      },
      body: JSON.stringify(request),
    },
  );
  if (response.status !== claimDesktopNodeEndpoint.status)
    return { ok: false, status: response.status };
  const parsed = claimDesktopNodeEndpoint.response.safeParse(await response.json());
  if (!parsed.success) return { ok: false, status: 502 };
  const body = parsed.data;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  input.store.set(toBase64Url(pkcs8));
  return {
    ok: true,
    credentials: {
      nodeId: body.nodeId,
      nodeRef: body.nodeRef,
      name: body.name,
      botOrigin: input.botOrigin,
    },
  };
}

/** 节点公钥（raw 32 字节 base64url，二维码里给手机看的 `nodePubKey`）；条目没了 ⇒ null。 */
export async function nodePublicKeyFrom(store: NodeKeyStore): Promise<string | null> {
  const stored = store.get();
  if (stored === null) return null;
  const key = await crypto.subtle.importKey("pkcs8", fromBase64Url(stored), "Ed25519", true, [
    "sign",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", key);
  return typeof jwk.x === "string" ? jwk.x : null;
}

/** 从 Keychain 取私钥做签名器；条目没了 ⇒ null（这台电脑要重新接入）。 */
export async function nodeSignerFrom(store: NodeKeyStore): Promise<NodeSigner | null> {
  const stored = store.get();
  if (stored === null) return null;
  const key = await crypto.subtle.importKey("pkcs8", fromBase64Url(stored), "Ed25519", false, [
    "sign",
  ]);
  return {
    sign: async (message) => new Uint8Array(await crypto.subtle.sign("Ed25519", key, message)),
  };
}
