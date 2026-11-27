import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  AccessRefused,
  ApprovalPending,
  EnvironmentError,
  joinEnvironment,
  proveDevice,
  readJson,
  type AccessRefusal,
  type DeviceSigner,
  type EnvironmentReply,
  type WaitingApproval,
} from "@sigo/access/client";
import {
  approvalStatusSchema,
  type DeviceLabel,
  type DeviceProof,
  type ProofPurpose,
} from "@sigo/access/contract";
import { AccountSessionExpired, GrantRefused } from "@sigo/accounts/client";
import { DESKTOP_APP_ORIGIN } from "@sigo/accounts/contract";
import { requestThroughRelay, type RelayTunnelTarget } from "@sigo/relay/client";
import type { DeviceKey } from "@sigo/relay/contract";
import { z } from "zod";

import {
  Refusals,
  RelayTargets,
  type RelayTarget,
  type RelayTargetSource,
} from "./remote-access-cache.ts";
import { WORKBENCH_HEADERS } from "./workbench-headers.ts";

// 桌面汇总账号下其他电脑（SIGO-112）：主进程是那台电脑眼里的一台受信设备。每台电脑一把 P-256 设备钥，
// 私钥只在主进程（落盘时用系统钥匙串加密），渲染进程拿不到；AccessSession 只留在内存。
// 渲染进程发 `/api/computers/<环境 id>/*`，主进程按路径补上持钥证明，经中继端到端加密隧道转给那台电脑的 Companion，
// 信任判断（受信设备、批准、撤销）仍由那台电脑的 Access 做。

/** 主进程替渲染进程转发的环境接口，以及各自要补的持钥证明用途；`null` 是凭会话、不另带证明的接口。 */
const FORWARDED: Readonly<Record<string, ProofPurpose | null>> = {
  "/api/terminals": "directory",
  "/api/layout": "layout-read",
  "/api/layout/edit": "layout-edit",
  "/api/terminal/rerun": "layout-edit",
  "/api/observe": "observe",
  "/api/inbox/stream": "inbox",
  "/api/inbox/mark": "inbox",
  "/api/terminal/control": null,
  "/api/terminal/input": null,
};

/** 渲染进程看到的失败原因（JSON `{ error }`）；不含任何凭据或内部路径。 */
export type RemoteComputerFailure =
  | AccessRefusal
  | "approval_pending"
  | "approval_denied"
  | "computer_unreachable"
  | "not_found";

/** 隧道回复另带环境给的内容类型，流式接口（NDJSON）原样转给渲染进程。 */
interface RemoteReply extends EnvironmentReply {
  contentType: string;
}

const privateKeySchema = z.object({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: z.string(),
  y: z.string(),
  d: z.string(),
});
const storedKeysSchema = z.object({
  service: z.string(),
  keys: z.record(z.string(), privateKeySchema),
});
type StoredKeys = z.infer<typeof storedKeysSchema>;

/** 本机保存设备钥用的加密：Electron 的 safeStorage，测试里可替换。 */
export interface KeyVault {
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
}

/** 经中继请求另一台电脑要的账号材料，由桌面账号提供。 */
export interface RemoteAccount extends RelayTargetSource {
  issueGrant(environmentId: string, key: DeviceKey, signal: AbortSignal): Promise<string>;
}

export interface RemoteComputersOptions {
  account: RemoteAccount;
  /** 设备钥文件所在目录（桌面的 userData）。 */
  directory: string;
  vault: KeyVault;
  /** 兑换 grant 时自报的名称与类型（这台电脑的主机名、「电脑」）。 */
  label: DeviceLabel;
  /** 测试替换中继 WebSocket。 */
  openSocket?: RelayTunnelTarget["openSocket"];
}

interface ComputerAccess {
  session: string | null;
  waiting: WaitingApproval | undefined;
  joining: Promise<void> | undefined;
}

function json(status: number, body: object) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...WORKBENCH_HEADERS,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function failure(status: number, error: RemoteComputerFailure, waiting?: WaitingApproval) {
  return json(status, {
    error,
    ...(waiting && { code: waiting.code, expiresAt: waiting.expiresAt }),
  });
}

function sha256(bytes: Uint8Array) {
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}

/** Node 的 WebSocket（undici）可带请求头：以桌面自己的来源开中继隧道。 */
function openDesktopSocket(url: URL, protocols: string[]): WebSocket {
  return new WebSocket(url, { protocols, headers: { Origin: DESKTOP_APP_ORIGIN } });
}

/** 渲染进程发来的请求体：空或一个 JSON 对象。 */
function readBody(bytes: Uint8Array): object | undefined {
  if (bytes.byteLength === 0) return {};
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export class RemoteComputers {
  readonly #options: RemoteComputersOptions;
  readonly #file: string;
  readonly #computers = new Map<string, ComputerAccess>();
  readonly #signers = new Map<string, Promise<DeviceSigner>>();
  readonly #targets: RelayTargets;
  readonly #refusals = new Refusals();
  #stored: StoredKeys | undefined;

  constructor(options: RemoteComputersOptions) {
    this.#options = options;
    this.#file = join(options.directory, "remote-devices.bin");
    this.#targets = new RelayTargets(options.account);
  }

  /** 退出账号或换账号：丢掉各电脑的 AccessSession、等待中的批准、被拒记录和缓存的中继材料；设备钥保留，再登录仍是同一台受信设备。 */
  reset(): void {
    this.#computers.clear();
    this.#refusals.clear();
    this.#targets.forget();
  }

  /** 用户在组头手动重试：忘掉这台电脑的被拒记录和中继材料，下一个请求重新接入。 */
  retry(environmentId: string): void {
    this.#refusals.clear(environmentId);
    this.#targets.forget(environmentId);
  }

  /** 转发一个环境接口；失败时回稳定错误码（不抛错）。 */
  async request(
    environmentId: string,
    path: string,
    bytes: Uint8Array,
    signal: AbortSignal,
  ): Promise<Response> {
    if (!(path in FORWARDED)) return failure(404, "not_found");
    const purpose = FORWARDED[path] ?? null;
    const body = readBody(bytes);
    if (!body) return json(400, { error: "invalid_request" });
    try {
      const target = await this.#targets.target(environmentId);
      signal.throwIfAborted();
      if (!target) return failure(403, "not_in_account");
      const access = this.#access(environmentId);
      for (let attempt = 0; attempt < 2; attempt++) {
        const ready = await this.#ensureAccess(environmentId, target, access, signal);
        if (ready) return ready;
        const post = this.#post(environmentId, target, access);
        let proof: Partial<DeviceProof> = {};
        try {
          if (purpose)
            proof = await proveDevice(post, await this.#signer(environmentId), purpose, signal);
        } catch (error) {
          // 取证明挑战时会话已失效（被那台电脑撤销或过期）：和转发回 401 一样，重新接入一次。
          if (error instanceof EnvironmentError && error.status === 401 && attempt === 0) {
            access.session = null;
            continue;
          }
          throw error;
        }
        const reply = await post(path, { ...body, ...proof }, signal);
        // AccessSession 过期或被那台电脑清掉：重新接入一次再发。
        if (reply.status === 401 && attempt === 0) {
          await reply.discard();
          access.session = null;
          continue;
        }
        return this.#response(reply);
      }
      return failure(503, "computer_unreachable");
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof AccessRefused) return failure(403, error.reason);
      console.error(error);
      // 可能是那台电脑换了公钥或 JWT 已失效：下次重读账号服务。
      this.#targets.forget(environmentId);
      return failure(503, "computer_unreachable");
    }
  }

  #access(environmentId: string): ComputerAccess {
    let access = this.#computers.get(environmentId);
    if (!access) {
      access = { session: null, waiting: undefined, joining: undefined };
      this.#computers.set(environmentId, access);
    }
    return access;
  }

  #post(environmentId: string, target: RelayTarget, access: ComputerAccess) {
    const openSocket = this.#options.openSocket ?? openDesktopSocket;
    return async (path: string, body: object, signal: AbortSignal): Promise<RemoteReply> => {
      const response = await requestThroughRelay(
        { ...target, environmentId, openSocket },
        { path, body: JSON.stringify(body), session: access.session },
        signal,
      );
      if (response.head.session !== undefined) access.session = response.head.session;
      return {
        status: response.head.status,
        contentType: response.head.contentType,
        chunks: () => response.body,
        discard: async () => response.close(),
      };
    };
  }

  /**
   * 确保持有那台电脑的 AccessSession：没有就接入（已受信设备直接连接，新设备经账号代签 grant）；
   * 那台电脑要求批准时轮询批准状态。能继续发请求时返回 undefined，否则返回要交给渲染进程的失败回复。
   */
  async #ensureAccess(
    environmentId: string,
    target: RelayTarget,
    access: ComputerAccess,
    signal: AbortSignal,
  ): Promise<Response | undefined> {
    const refused = this.#refusals.current(environmentId);
    if (refused) return failure(403, refused);
    const post = this.#post(environmentId, target, access);
    if (access.waiting) {
      const status = approvalStatusSchema.parse(
        await readJson(await post("/api/approval", {}, signal)),
      );
      if (status.state === "pending")
        return failure(403, "approval_pending", { ...access.waiting, expiresAt: status.expiresAt });
      if (status.state === "denied") {
        access.waiting = undefined;
        access.session = null;
        this.#refusals.refuse(environmentId, "approval_denied");
        return failure(403, "approval_denied");
      }
      access.waiting = undefined;
      if (status.state === "approved") return;
      access.session = null;
    }
    if (access.session) return;
    // 同一台电脑的并发请求共用一次接入，避免一次登录换出多个 grant 和多个批准请求。
    access.joining ??= this.#join(environmentId, target, access, signal).finally(() => {
      access.joining = undefined;
    });
    try {
      await access.joining;
    } catch (error) {
      if (error instanceof ApprovalPending) {
        access.waiting = error.waiting;
        return failure(403, "approval_pending", error.waiting);
      }
      if (error instanceof AccessRefused) {
        this.#refusals.refuse(environmentId, error.reason);
        access.session = null;
      }
      throw error;
    }
    return;
  }

  async #join(
    environmentId: string,
    target: RelayTarget,
    access: ComputerAccess,
    signal: AbortSignal,
  ) {
    await joinEnvironment(
      this.#post(environmentId, target, access),
      await this.#signer(environmentId),
      signal,
      {
        sha256,
        issueGrant: (key, grantSignal) =>
          this.#options.account.issueGrant(environmentId, key, grantSignal),
        refusesGrant: (error) =>
          error instanceof GrantRefused || error instanceof AccountSessionExpired,
        label: this.#options.label,
        pin: async () => target.pin,
      },
    );
  }

  #response(reply: RemoteReply) {
    const chunks = reply.chunks();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await chunks.next();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        } catch (error) {
          controller.error(error);
        }
      },
      async cancel() {
        await reply.discard();
      },
    });
    return new Response(stream, {
      status: reply.status,
      headers: {
        ...WORKBENCH_HEADERS,
        "Content-Type": reply.contentType,
        "Cache-Control": "no-store",
      },
    });
  }

  /** 这台电脑上的设备钥：读本机保存的那把，没有就生成并保存。 */
  #signer(environmentId: string): Promise<DeviceSigner> {
    let signer = this.#signers.get(environmentId);
    if (!signer) {
      signer = this.#loadOrCreate(environmentId);
      signer.catch(() => this.#signers.delete(environmentId));
      this.#signers.set(environmentId, signer);
    }
    return signer;
  }

  async #loadOrCreate(environmentId: string): Promise<DeviceSigner> {
    const stored = this.#readKeys();
    let jwk = stored.keys[environmentId];
    if (!jwk) {
      const generated = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign", "verify"],
      );
      jwk = privateKeySchema.parse(await crypto.subtle.exportKey("jwk", generated.privateKey));
      stored.keys[environmentId] = jwk;
      this.#writeKeys(stored);
    }
    const privateKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    return {
      key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
      async sign(message) {
        return new Uint8Array(
          await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, message),
        );
      },
    };
  }

  /** 设备钥按服务分开：换了服务就是另一组电脑。系统不支持加密时只留在内存里（重启后重新接入）。 */
  #readKeys(): StoredKeys {
    const service = this.#options.account.service?.origin ?? "";
    if (this.#stored?.service === service) return this.#stored;
    this.#stored = { service, keys: {} };
    if (!this.#options.vault.available()) return this.#stored;
    try {
      const parsed = storedKeysSchema.safeParse(
        JSON.parse(this.#options.vault.decrypt(readFileSync(this.#file))),
      );
      if (parsed.success && parsed.data.service === service) this.#stored = parsed.data;
    } catch {
      // 没有保存过、文件损坏或钥匙串变了：重新生成，那台电脑上按新设备接入。
    }
    return this.#stored;
  }

  #writeKeys(stored: StoredKeys) {
    if (!this.#options.vault.available()) return;
    try {
      writeFileSync(this.#file, this.#options.vault.encrypt(JSON.stringify(stored)), {
        mode: 0o600,
      });
    } catch (error: unknown) {
      console.error(error);
      rmSync(this.#file, { force: true });
    }
  }
}
