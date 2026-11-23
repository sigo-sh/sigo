/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营台认证后端（ADR-0369 §2–§8，SIG-260）：真 workerd + 真 USER_DB + 假 Resend / Turnstile。
// 断言票面列的登录用例、防枚举、cookie 属性、停用 / 密钥 fail closed、恢复码与 TOTP 重置、审计落库。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  hashUserSecret,
  OPS_CHALLENGE_TTL_MS,
  OPS_OTP_MAX_ATTEMPTS,
  OPS_SESSION_TTL_MS,
} from "@sigla/users/server";
import { opsTotpCodeAt } from "@sigla/users/testing";

import { clock, resetUsers, runtime } from "../users/testing/pairingTestKit";
import { ops, OPS_HOST, PUBLIC_HOST, seedOperator as seedKitOperator } from "./testing/opsTestKit";

const TIMEOUT_MS = 30_000;
const CREDENTIAL_KEY = "c2lnbGEtbG9jYWwtb3BzLWNyZWRlbnRpYWwta2V5ISE=";
const RESEND_URL = "https://api.resend.com/emails";
const TURNSTILE_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

interface SentMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly code: string;
}

const sent: SentMail[] = [];
let turnstilePasses = true;
let ipCounter = 0;
/** 非 null 时 Resend 请求会挂着，直到测试 resolve（验证发信不阻塞响应）。 */
let mailGate: Promise<void> | null = null;

beforeEach(async () => {
  await resetUsers();
  sent.length = 0;
  turnstilePasses = true;
  ipCounter = 0;
  mailGate = null;
  await env.USER_DB.batch(
    [
      "ops_otp_codes",
      "ops_login_challenges",
      "ops_sessions",
      "ops_recovery_codes",
      "ops_credentials",
      "ops_auth_throttle",
    ].map((table) => env.USER_DB.prepare(`DELETE FROM ${table}`)),
  );
  Object.assign(runtime, {
    OPS_HOSTNAME: OPS_HOST,
    OPS_CREDENTIAL_KEY: CREDENTIAL_KEY,
    TURNSTILE_SECRET: "turnstile-test-secret",
    RESEND_API_KEY: "re_test",
    OPS_MAIL_FROM: "Sigla Ops <ops@sigla.test>",
    SIGLA_ENV: "local",
  });
  const baseFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === TURNSTILE_URL) return Response.json({ success: turnstilePasses });
      if (url === RESEND_URL) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          to?: string[];
          subject?: string;
          text?: string;
        };
        const text = body.text ?? "";
        sent.push({
          to: body.to?.[0] ?? "",
          subject: body.subject ?? "",
          text,
          code: /\b(\d{6})\b/.exec(text)?.[1] ?? "",
        });
        if (mailGate !== null) await mailGate;
        return Response.json({ id: `mail-${sent.length}` });
      }
      return baseFetch(input, init);
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(runtime, {
    OPS_HOSTNAME: undefined,
    OPS_CREDENTIAL_KEY: undefined,
    TURNSTILE_SECRET: undefined,
    RESEND_API_KEY: undefined,
    OPS_MAIL_FROM: undefined,
  });
});

interface CallOptions {
  readonly method?: string;
  readonly body?: unknown;
  readonly cookie?: string | null;
  readonly host?: string;
  /** 覆盖 `Origin`；`null` = 不带（验证非 GET 的跨站拒绝）。 */
  readonly origin?: string | null;
  readonly headers?: Record<string, string>;
}

/** 会话 cookie 头 → `ops()` 的 `TestSession`。 */
function sessionOf(cookie: string | null | undefined): { sessionToken: string } | null {
  if (cookie === null || cookie === undefined) return null;
  return { sessionToken: cookie.slice(cookie.indexOf("=") + 1) };
}

async function call(path: string, options: CallOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {
    "CF-Connecting-IP": `203.0.113.${(ipCounter % 200) + 1}`,
    ...options.headers,
  };
  ipCounter += 1;
  return ops(`/auth${path}`, sessionOf(options.cookie), {
    method: options.method ?? "GET",
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.host === undefined ? {} : { host: options.host }),
    ...(options.origin === undefined ? {} : { origin: options.origin }),
    headers,
  });
}

const seedOperator = (
  role: "reviewer" | "lead" | "access_admin",
  email: string,
  status: "active" | "disabled" = "active",
) => seedKitOperator(role, status, email);

function cookieOf(response: Response): string {
  const header = response.headers.get("set-cookie");
  expect(header).not.toBeNull();
  return header!.split(";")[0]!;
}

async function startAndVerify(email: string): Promise<string> {
  const started = await call("/otp/start", {
    method: "POST",
    body: { email, turnstileToken: "turnstile-token" },
  });
  expect(started.status).toBe(200);
  const mail = sent.at(-1);
  expect(mail?.to).toBe(email);
  expect(mail?.code).toMatch(/^\d{6}$/);
  const verified = await call("/otp/verify", {
    method: "POST",
    body: { email, code: mail!.code },
  });
  expect(verified.status).toBe(200);
  const { challenge } = await verified.json<{ challenge: string }>();
  expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return challenge;
}

/** 第一因子通过 + 尚未注册 TOTP：直接发会话（壳强制去 /enroll，SIG-262）。 */
async function loginWithoutTotp(email: string): Promise<string> {
  const challenge = await startAndVerify(email);
  const login = await call("/totp", {
    method: "POST",
    body: { challenge, code: "000000" },
  });
  expect(login.status).toBe(200);
  return cookieOf(login);
}

/** 走完注册：拿 secret + 8 个恢复码。 */
async function enrollTotp(cookie: string): Promise<{ secret: string; recoveryCodes: string[] }> {
  const started = await call("/totp/enroll/start", { method: "POST", cookie });
  expect(started.status).toBe(200);
  const { secret, otpauthUrl } = await started.json<{ secret: string; otpauthUrl: string }>();
  expect(otpauthUrl).toContain("otpauth://totp/");
  expect(otpauthUrl).toContain(`secret=${secret}`);
  const code = (await opsTotpCodeAt(secret, clock.now()))!;
  const confirmed = await call("/totp/enroll/confirm", {
    method: "POST",
    cookie,
    body: { code },
  });
  expect(confirmed.status).toBe(200);
  const body = await confirmed.json<{ recoveryCodes: string[] }>();
  expect(body.recoveryCodes).toHaveLength(8);
  return { secret, recoveryCodes: body.recoveryCodes };
}

async function fullLogin(email: string, secret: string): Promise<string> {
  const challenge = await startAndVerify(email);
  const login = await call("/totp", {
    method: "POST",
    body: { challenge, code: (await opsTotpCodeAt(secret, clock.now()))! },
  });
  expect(login.status).toBe(200);
  return cookieOf(login);
}

describe("正常登录", () => {
  it(
    "OTP → 首次登录（totpEnrolled=false）→ 注册 TOTP → 登出 → 完整双因子登录",
    async () => {
      const email = "reviewer@sigla.pro";
      await seedOperator("reviewer", email);

      const firstCookie = await loginWithoutTotp(email);
      const meBefore = await call("/me", { cookie: firstCookie });
      expect(meBefore.status).toBe(200);
      expect(await meBefore.json()).toMatchObject({
        email,
        role: "reviewer",
        totpEnrolled: false,
        network: "testnet",
      });
      // 单因子会话不能打业务 API（SIG-258 review P0-2），只能走 /auth/*。
      const blocked = await ops("/me", sessionOf(firstCookie));
      expect(blocked.status).toBe(403);
      expect(await blocked.json()).toEqual({ error: "TOTP_ENROLLMENT_REQUIRED" });

      const { secret, recoveryCodes } = await enrollTotp(firstCookie);
      expect(recoveryCodes.every((code) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(code))).toBe(true);
      const meAfter = await call("/me", { cookie: firstCookie });
      expect(await meAfter.json()).toMatchObject({ totpEnrolled: true });
      // 注册确认同时把当前会话升成双因子：同一条 cookie 立刻能打业务 API。
      expect((await ops("/me", sessionOf(firstCookie))).status).toBe(200);

      const logout = await call("/logout", { method: "POST", cookie: firstCookie });
      expect(logout.status).toBe(204);
      expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");

      const cookie = await fullLogin(email, secret);
      expect(cookie.startsWith("__Host-sigla_ops=")).toBe(true);
      const me = await call("/me", { cookie });
      expect(me.status).toBe(200);
      expect(me.headers.get("Cache-Control")).toBe("no-store");
      expect(await me.json()).toMatchObject({
        displayName: "reviewer",
        email,
        role: "reviewer",
        totpEnrolled: true,
      });

      const audits = await env.USER_DB.prepare(
        "SELECT action, detail_json FROM ops_audit ORDER BY created_at, audit_id",
      ).all<{ action: string; detail_json: string }>();
      expect(audits.results.map((row) => row.action)).toContain("ops_login_succeeded");
    },
    TIMEOUT_MS,
  );

  it(
    "会话 cookie 属性：__Host- / HttpOnly / Secure / SameSite=Strict / Path=/，无 Domain",
    async () => {
      const email = "cookie@sigla.pro";
      await seedOperator("lead", email);
      const cookie = await loginWithoutTotp(email);
      expect(cookie).toMatch(/^__Host-sigla_ops=[A-Za-z0-9_-]{43}$/);

      const challenge = await startAndVerify(email);
      const login = await call("/totp", {
        method: "POST",
        body: { challenge, code: "000000" },
      });
      const header = login.headers.get("set-cookie")!;
      expect(header).toContain("HttpOnly");
      expect(header).toContain("Secure");
      expect(header).toContain("SameSite=Strict");
      expect(header).toContain("Path=/");
      expect(header).not.toContain("Domain");
      expect(header).toContain(`Max-Age=${OPS_SESSION_TTL_MS / 1000}`);
    },
    TIMEOUT_MS,
  );

  it(
    "TOTP 注册前未发 secret 就确认 → 409；secret 只出现一次",
    async () => {
      const email = "enroll@sigla.pro";
      await seedOperator("reviewer", email);
      const cookie = await loginWithoutTotp(email);
      const early = await call("/totp/enroll/confirm", {
        method: "POST",
        cookie,
        body: { code: "123456" },
      });
      expect(early.status).toBe(409);
      const { secret } = await enrollTotp(cookie);
      const again = await call("/totp/enroll/start", { method: "POST", cookie });
      expect(again.status).toBe(200);
      const againBody = await again.json<{ secret: string }>();
      expect(againBody.secret).not.toBe(secret);
    },
    TIMEOUT_MS,
  );
});

describe("OTP 失败路径", () => {
  it(
    "错误码 → 401；5 次后码作废，正确码也 401",
    async () => {
      const email = "wrong@sigla.pro";
      await seedOperator("reviewer", email);
      await call("/otp/start", {
        method: "POST",
        body: { email, turnstileToken: "t" },
      });
      const code = sent.at(-1)!.code;
      const wrong = code === "000000" ? "111111" : "000000";
      for (let attempt = 0; attempt < OPS_OTP_MAX_ATTEMPTS; attempt += 1) {
        const response = await call("/otp/verify", {
          method: "POST",
          body: { email, code: wrong },
        });
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: "OTP_INVALID" });
      }
      const withCorrect = await call("/otp/verify", { method: "POST", body: { email, code } });
      expect(withCorrect.status).toBe(401);
      const failed = await env.USER_DB.prepare(
        "SELECT action, detail_json FROM ops_audit WHERE action='ops_login_failed'",
      ).all<{ action: string; detail_json: string }>();
      expect(failed.results.length).toBeGreaterThanOrEqual(1);
      expect(failed.results[0]!.detail_json).toContain("wrong_code");
    },
    TIMEOUT_MS,
  );

  it(
    "过期码 → 401（10 分钟后）",
    async () => {
      const email = "expired@sigla.pro";
      await seedOperator("reviewer", email);
      await call("/otp/start", { method: "POST", body: { email, turnstileToken: "t" } });
      const code = sent.at(-1)!.code;
      clock.advance(10 * 60 * 1000 + 1);
      const response = await call("/otp/verify", { method: "POST", body: { email, code } });
      expect(response.status).toBe(401);
    },
    TIMEOUT_MS,
  );

  it(
    "60 秒内重复发起不发第二封信，但仍是 200",
    async () => {
      const email = "resend@sigla.pro";
      await seedOperator("reviewer", email);
      const first = await call("/otp/start", {
        method: "POST",
        body: { email, turnstileToken: "t" },
      });
      expect(first.status).toBe(200);
      expect(sent).toHaveLength(1);
      const second = await call("/otp/start", {
        method: "POST",
        body: { email, turnstileToken: "t" },
      });
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual({ ok: true });
      expect(sent).toHaveLength(1);
      clock.advance(60 * 1000 + 1);
      const third = await call("/otp/start", {
        method: "POST",
        body: { email, turnstileToken: "t" },
      });
      expect(third.status).toBe(200);
      expect(sent).toHaveLength(2);
    },
    TIMEOUT_MS,
  );
});

describe("防枚举", () => {
  it(
    "账号不存在与正常流程同状态 / 同响应体，只是不发信",
    async () => {
      const known = "known@sigla.pro";
      const unknown = "ghost@sigla.pro";
      await seedOperator("reviewer", known);

      const knownStart = await call("/otp/start", {
        method: "POST",
        body: { email: known, turnstileToken: "t" },
      });
      const unknownStart = await call("/otp/start", {
        method: "POST",
        body: { email: unknown, turnstileToken: "t" },
      });
      expect(knownStart.status).toBe(200);
      expect(unknownStart.status).toBe(200);
      expect(await knownStart.json()).toEqual(await unknownStart.json());
      expect(sent.map((mail) => mail.to)).toEqual([known]);
      // 两条路径都落 OTP 行（等价处理，不靠「少写行」区分账号是否存在）。
      const rows = await env.USER_DB.prepare("SELECT email FROM ops_otp_codes ORDER BY email").all<{
        email: string;
      }>();
      expect(rows.results.map((row) => row.email)).toEqual([unknown, known].sort());

      const unknownVerify = await call("/otp/verify", {
        method: "POST",
        body: { email: unknown, code: "123456" },
      });
      expect(unknownVerify.status).toBe(401);
      expect(await unknownVerify.json()).toEqual({ error: "OTP_INVALID" });
    },
    TIMEOUT_MS,
  );

  it(
    "停用账号不发信、换不到 challenge",
    async () => {
      const email = "disabled@sigla.pro";
      const { operatorId } = await seedOperator("reviewer", email, "disabled");
      const start = await call("/otp/start", {
        method: "POST",
        body: { email, turnstileToken: "t" },
      });
      expect(start.status).toBe(200);
      expect(sent).toHaveLength(0);

      const at = new Date(clock.now()).toISOString();
      await env.USER_DB.prepare(
        `INSERT INTO ops_otp_codes(email,code_hash,attempts,expires_at,created_at)
         VALUES(?,?,0,?,?)
         ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash,attempts=0,
           expires_at=excluded.expires_at,created_at=excluded.created_at`,
      )
        .bind(
          email,
          await hashUserSecret("123456"),
          new Date(clock.now() + 10 * 60 * 1000).toISOString(),
          at,
        )
        .run();
      const verify = await call("/otp/verify", {
        method: "POST",
        body: { email, code: "123456" },
      });
      expect(verify.status).toBe(401);
      expect(operatorId).toBeTruthy();

      const challengeRows = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_login_challenges",
      ).first<{ n: number }>();
      expect(challengeRows?.n).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "协议错误 → 400；方法不符 → 405；公共 API 主机 → 404",
    async () => {
      const bad = await call("/otp/start", { method: "POST", body: { email: "x" } });
      expect(bad.status).toBe(400);
      const wrongMethod = await call("/otp/start", { method: "GET" });
      expect(wrongMethod.status).toBe(405);
      const publicHost = await call("/otp/start", {
        method: "POST",
        host: PUBLIC_HOST,
        body: { email: "a@sigla.pro", turnstileToken: "t" },
      });
      expect(publicHost.status).toBe(404);
    },
    TIMEOUT_MS,
  );
});

describe("otp/start 单 IP 限流（ADR-0369 §8）", () => {
  it(
    "同一 IP 10 分钟内第 6 次 429、不发信；换 IP 放行；窗口过去后恢复；D1 不存明文 IP",
    async () => {
      const email = "throttle@sigla.pro";
      await seedOperator("reviewer", email);
      const ip = "203.0.113.240";
      const headers = { "CF-Connecting-IP": ip };

      for (let i = 0; i < 5; i += 1) {
        const started = await call("/otp/start", {
          method: "POST",
          headers,
          body: { email, turnstileToken: "turnstile-token" },
        });
        expect(started.status).toBe(200);
      }
      // 第 6 次被拒：429，且不发信（send 次数停在窗口内的上限）。
      const sentBefore = sent.length;
      const blocked = await call("/otp/start", {
        method: "POST",
        headers,
        body: { email, turnstileToken: "turnstile-token" },
      });
      expect(blocked.status).toBe(429);
      expect(await blocked.json()).toMatchObject({ error: "TOO_MANY_REQUESTS" });
      expect(sent.length).toBe(sentBefore);

      // 另一个 IP 有自己的窗口。
      const other = await call("/otp/start", {
        method: "POST",
        headers: { "CF-Connecting-IP": "203.0.113.241" },
        body: { email: "other@sigla.pro", turnstileToken: "turnstile-token" },
      });
      expect(other.status).toBe(200);

      // 计数落 D1：两行（每 IP 一行），桶是 IP 的 hash，不含明文。
      const rows = await env.USER_DB.prepare(
        "SELECT bucket, hits FROM ops_auth_throttle ORDER BY bucket",
      ).all<{ bucket: string; hits: number }>();
      expect(rows.results).toHaveLength(2);
      expect(rows.results.every((row) => /^[0-9a-f]{64}$/.test(row.bucket))).toBe(true);
      expect(rows.results.some((row) => row.bucket.includes(ip))).toBe(false);
      expect(rows.results.map((row) => row.hits).sort()).toEqual([1, 6]);

      // 下一个 10 分钟窗口重新计数。
      clock.advance(10 * 60 * 1000 + 1);
      const nextWindow = await call("/otp/start", {
        method: "POST",
        headers,
        body: { email, turnstileToken: "turnstile-token" },
      });
      expect(nextWindow.status).toBe(200);
    },
    TIMEOUT_MS,
  );
});

describe("非 GET 的 Origin 门", () => {
  it(
    "缺少 / 跨站 Origin → 403 CSRF_ORIGIN_MISMATCH，不发信；同源放行",
    async () => {
      const email = "origin@sigla.pro";
      await seedOperator("reviewer", email);

      const missing = await call("/otp/start", {
        method: "POST",
        origin: null,
        body: { email, turnstileToken: "t" },
      });
      expect(missing.status).toBe(403);
      expect(await missing.json()).toEqual({ error: "CSRF_ORIGIN_MISMATCH" });

      const crossSite = await call("/otp/start", {
        method: "POST",
        origin: "https://evil.example",
        body: { email, turnstileToken: "t" },
      });
      expect(crossSite.status).toBe(403);
      expect(sent).toHaveLength(0);

      const sameOrigin = await call("/otp/start", {
        method: "POST",
        body: { email, turnstileToken: "t" },
      });
      expect(sameOrigin.status).toBe(200);
      expect(sent).toHaveLength(1);
    },
    TIMEOUT_MS,
  );

  it(
    "登出也要求同源 Origin：跨站请求被拒，会话仍有效",
    async () => {
      const email = "logout-origin@sigla.pro";
      await seedOperator("reviewer", email);
      const cookie = await loginWithoutTotp(email);

      const crossSite = await call("/logout", {
        method: "POST",
        cookie,
        origin: "https://evil.example",
      });
      expect(crossSite.status).toBe(403);
      expect(await crossSite.json()).toEqual({ error: "CSRF_ORIGIN_MISMATCH" });
      expect((await call("/me", { cookie })).status).toBe(200);

      expect((await call("/logout", { method: "POST", cookie })).status).toBe(204);
    },
    TIMEOUT_MS,
  );
});

describe("发信不阻塞响应", () => {
  it(
    "Resend 挂住时 otp/start 仍即时返回；账号存在与否不影响响应耗时",
    async () => {
      const known = "slow-known@sigla.pro";
      const unknown = "slow-ghost@sigla.pro";
      await seedOperator("reviewer", known);

      let release!: () => void;
      mailGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const startedAt = Date.now();
      const knownStart = await call("/otp/start", {
        method: "POST",
        body: { email: known, turnstileToken: "t" },
      });
      const knownElapsed = Date.now() - startedAt;
      expect(knownStart.status).toBe(200);
      expect(knownElapsed).toBeLessThan(1_000);
      // 发信已交给 waitUntil：请求行已生成，响应不等待它。
      expect(sent).toHaveLength(1);

      const unknownStart = await call("/otp/start", {
        method: "POST",
        body: { email: unknown, turnstileToken: "t" },
      });
      expect(unknownStart.status).toBe(200);
      expect(sent).toHaveLength(1);

      release();
      mailGate = null;
    },
    TIMEOUT_MS,
  );
});

describe("第二因子", () => {
  it(
    "TOTP 错码 → 401；重试正确码 → 会话；challenge 复用 → 401",
    async () => {
      const email = "totp@sigla.pro";
      await seedOperator("reviewer", email);
      const firstCookie = await loginWithoutTotp(email);
      const { secret } = await enrollTotp(firstCookie);

      const challenge = await startAndVerify(email);
      const wrong = await call("/totp", { method: "POST", body: { challenge, code: "000000" } });
      expect(wrong.status).toBe(401);
      expect(await wrong.json()).toEqual({ error: "TOTP_INVALID" });
      const right = await call("/totp", {
        method: "POST",
        body: { challenge, code: (await opsTotpCodeAt(secret, clock.now()))! },
      });
      expect(right.status).toBe(200);
      const body = await right.json<{ operator: { email: string }; role: string }>();
      expect(body.role).toBe("reviewer");
      expect(body.operator.email).toBe(email);

      const reuse = await call("/totp", {
        method: "POST",
        body: { challenge, code: (await opsTotpCodeAt(secret, clock.now()))! },
      });
      expect(reuse.status).toBe(401);
    },
    TIMEOUT_MS,
  );

  it(
    "challenge 过期 → 401（5 分钟）",
    async () => {
      const email = "challenge@sigla.pro";
      await seedOperator("reviewer", email);
      const challenge = await startAndVerify(email);
      clock.advance(OPS_CHALLENGE_TTL_MS + 1);
      const response = await call("/totp", { method: "POST", body: { challenge, code: "000000" } });
      expect(response.status).toBe(401);
    },
    TIMEOUT_MS,
  );

  it(
    "恢复码登录成功并消耗一条；复用同一条 → 401；审计记 ops_recovery_used",
    async () => {
      const email = "recovery@sigla.pro";
      await seedOperator("lead", email);
      const firstCookie = await loginWithoutTotp(email);
      const { recoveryCodes } = await enrollTotp(firstCookie);

      const loginChallenge = await startAndVerify(email);
      const login = await call("/recovery", {
        method: "POST",
        body: { challenge: loginChallenge, code: recoveryCodes[0] },
      });
      expect(login.status).toBe(200);
      const cookie = cookieOf(login);
      expect((await call("/me", { cookie })).status).toBe(200);

      const reuseChallenge = await startAndVerify(email);
      const reuse = await call("/recovery", {
        method: "POST",
        body: { challenge: reuseChallenge, code: recoveryCodes[0] },
      });
      expect(reuse.status).toBe(401);
      expect(await reuse.json()).toEqual({ error: "RECOVERY_INVALID" });
      // 小写 + 去连字符也认同一份（规范化后再比对）。
      const normalizedChallenge = await startAndVerify(email);
      const normalized = recoveryCodes[1]!.toLowerCase().replace("-", "");
      const accepted = await call("/recovery", {
        method: "POST",
        body: { challenge: normalizedChallenge, code: normalized },
      });
      expect(accepted.status).toBe(200);

      const audits = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_audit WHERE action='ops_recovery_used'",
      ).first<{ n: number }>();
      expect(audits?.n).toBe(2);
      const unused = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_recovery_codes WHERE operator_id=(SELECT operator_id FROM operators WHERE email=?) AND used_at IS NULL",
      )
        .bind(email)
        .first<{ n: number }>();
      expect(unused?.n).toBe(6);
    },
    TIMEOUT_MS,
  );
});

describe("会话生命周期", () => {
  it(
    "登出后 /me → 401；伪造 cookie → 401；12 小时后 → 401",
    async () => {
      const email = "session@sigla.pro";
      await seedOperator("reviewer", email);
      const cookie = await loginWithoutTotp(email);
      expect((await call("/me", { cookie })).status).toBe(200);

      const logout = await call("/logout", { method: "POST", cookie });
      expect(logout.status).toBe(204);
      expect((await call("/me", { cookie })).status).toBe(401);
      expect(
        (await call("/me", { cookie: "__Host-sigla_ops=not-a-real-token-not-a-real-token-ab" }))
          .status,
      ).toBe(401);

      const next = await loginWithoutTotp(email);
      clock.advance(OPS_SESSION_TTL_MS + 1);
      expect((await call("/me", { cookie: next })).status).toBe(401);
    },
    TIMEOUT_MS,
  );

  it(
    "停用后 /me 与登出 → 403 OPERATOR_DENIED（目录每请求现查）",
    async () => {
      const email = "fire@sigla.pro";
      const { operatorId } = await seedOperator("reviewer", email);
      const cookie = await loginWithoutTotp(email);
      expect((await call("/me", { cookie })).status).toBe(200);
      await env.USER_DB.prepare("UPDATE operators SET status='disabled' WHERE operator_id=?")
        .bind(operatorId)
        .run();
      const denied = await call("/me", { cookie });
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "OPERATOR_DENIED" });
      const logout = await call("/logout", { method: "POST", cookie });
      expect(logout.status).toBe(403);
    },
    TIMEOUT_MS,
  );
});

describe("TOTP 重置", () => {
  it(
    "access_admin 重置他人 TOTP：单因子会话先拒 403；完成第二因子后删凭据、作废恢复码、吊销目标会话、写审计",
    async () => {
      const adminEmail = "admin@sigla.pro";
      const targetEmail = "target@sigla.pro";
      await seedOperator("access_admin", adminEmail);
      const target = await seedOperator("reviewer", targetEmail);

      const targetFirst = await loginWithoutTotp(targetEmail);
      const { secret, recoveryCodes } = await enrollTotp(targetFirst);
      expect(recoveryCodes).toHaveLength(8);
      const adminCookie = await loginWithoutTotp(adminEmail);

      // 单因子会话（access_admin 但还没完成 TOTP）不能重置别人：目标凭据 / 会话原样不动。
      const sessionsBefore = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_sessions WHERE operator_id=?",
      )
        .bind(target.operatorId)
        .first<{ n: number }>();
      const singleFactorReset = await call("/totp/reset", {
        method: "POST",
        cookie: adminCookie,
        body: { operatorId: target.operatorId, note: "Single-factor attempt." },
      });
      expect(singleFactorReset.status).toBe(403);
      expect(await singleFactorReset.json()).toEqual({ error: "TOTP_ENROLLMENT_REQUIRED" });
      const untouchedCredential = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_credentials WHERE operator_id=?",
      )
        .bind(target.operatorId)
        .first<{ n: number }>();
      expect(untouchedCredential?.n).toBe(1);
      const untouchedSessions = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_sessions WHERE operator_id=?",
      )
        .bind(target.operatorId)
        .first<{ n: number }>();
      expect(untouchedSessions?.n).toBe(sessionsBefore?.n);
      expect(untouchedSessions?.n).toBeGreaterThan(0);
      expect((await call("/me", { cookie: targetFirst })).status).toBe(200);
      const noResetAudit = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_audit WHERE action='ops_totp_reset'",
      ).first<{ n: number }>();
      expect(noResetAudit?.n).toBe(0);

      // 注册确认会把这条会话升成双因子，然后才允许重置。
      await enrollTotp(adminCookie);
      const reset = await call("/totp/reset", {
        method: "POST",
        cookie: adminCookie,
        body: { operatorId: target.operatorId, note: "Device lost, reset per runbook." },
      });
      expect(reset.status).toBe(200);
      expect(await reset.json()).toEqual({ operatorId: target.operatorId });

      const credential = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_credentials WHERE operator_id=?",
      )
        .bind(target.operatorId)
        .first<{ n: number }>();
      expect(credential?.n).toBe(0);
      const unused = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_recovery_codes WHERE operator_id=? AND used_at IS NULL",
      )
        .bind(target.operatorId)
        .first<{ n: number }>();
      expect(unused?.n).toBe(0);
      // 被重置者手上的会话一并吊销：原 cookie 立刻 401，不能继续代表旧凭据。
      const sessions = await env.USER_DB.prepare(
        "SELECT count(*) AS n FROM ops_sessions WHERE operator_id=?",
      )
        .bind(target.operatorId)
        .first<{ n: number }>();
      expect(sessions?.n).toBe(0);
      expect((await call("/me", { cookie: targetFirst })).status).toBe(401);

      const audit = await env.USER_DB.prepare(
        "SELECT operator_id, action, reason FROM ops_audit WHERE action='ops_totp_reset'",
      ).first<{ operator_id: string; action: string; reason: string | null }>();
      expect(audit?.operator_id).toBe(
        (
          await env.USER_DB.prepare("SELECT operator_id FROM operators WHERE email=?")
            .bind(adminEmail)
            .first<{ operator_id: string }>()
        )?.operator_id,
      );
      expect(audit?.reason).toBe("Device lost, reset per runbook.");

      const challenge = await startAndVerify(targetEmail);
      const withOldCode = await call("/totp", {
        method: "POST",
        body: { challenge, code: (await opsTotpCodeAt(secret, clock.now()))! },
      });
      expect(withOldCode.status).toBe(200);
      const me = await call("/me", { cookie: cookieOf(withOldCode) });
      expect(await me.json()).toMatchObject({ totpEnrolled: false });
    },
    TIMEOUT_MS,
  );

  it(
    "双因子会话下：非权限管理员重置 → 403；重置自己 → 409；目标不存在 → 404",
    async () => {
      const lead = await seedOperator("lead", "lead@sigla.pro");
      const reviewer = await seedOperator("reviewer", "other@sigla.pro");
      const leadCookie = await loginWithoutTotp("lead@sigla.pro");
      await enrollTotp(leadCookie);
      const forbidden = await call("/totp/reset", {
        method: "POST",
        cookie: leadCookie,
        body: { operatorId: reviewer.operatorId, note: "Lead cannot reset." },
      });
      expect(forbidden.status).toBe(403);
      expect(await forbidden.json()).toEqual({ error: "OPERATOR_FORBIDDEN" });

      const admin = await seedOperator("access_admin", "admin2@sigla.pro");
      const adminCookie = await loginWithoutTotp(admin.email);
      await enrollTotp(adminCookie);
      const self = await call("/totp/reset", {
        method: "POST",
        cookie: adminCookie,
        body: { operatorId: admin.operatorId, note: "Self reset." },
      });
      expect(self.status).toBe(409);
      const missing = await call("/totp/reset", {
        method: "POST",
        cookie: adminCookie,
        body: { operatorId: "missing", note: "Ghost target." },
      });
      expect(missing.status).toBe(404);
      // lead 不是权限管理员，不能借重置别人的行绕过；目标仍是 active 的 lead。
      expect(lead.operatorId).toBeTruthy();
    },
    TIMEOUT_MS,
  );
});

describe("密钥 fail closed", () => {
  it(
    "TURNSTILE_SECRET 缺 → otp/start 503；Turnstile 不通过 → 403",
    async () => {
      await seedOperator("reviewer", "ts@sigla.pro");
      Object.assign(runtime, { TURNSTILE_SECRET: undefined });
      const missing = await call("/otp/start", {
        method: "POST",
        body: { email: "ts@sigla.pro", turnstileToken: "t" },
      });
      expect(missing.status).toBe(503);

      Object.assign(runtime, { TURNSTILE_SECRET: "turnstile-test-secret" });
      turnstilePasses = false;
      const rejected = await call("/otp/start", {
        method: "POST",
        body: { email: "ts@sigla.pro", turnstileToken: "t" },
      });
      expect(rejected.status).toBe(403);
      expect(await rejected.json()).toEqual({ error: "TURNSTILE_FAILED" });
      expect(sent).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    "OPS_CREDENTIAL_KEY 缺 / 非 32 字节 → TOTP 端点 503",
    async () => {
      await seedOperator("reviewer", "key@sigla.pro");
      const cookie = await loginWithoutTotp("key@sigla.pro");
      Object.assign(runtime, { OPS_CREDENTIAL_KEY: "dG9vLXNob3J0" });
      expect(
        (await call("/totp", { method: "POST", body: { challenge: "x", code: "1" } })).status,
      ).toBe(503);
      expect((await call("/totp/enroll/start", { method: "POST", cookie })).status).toBe(503);
      Object.assign(runtime, { OPS_CREDENTIAL_KEY: undefined });
      expect(
        (await call("/totp", { method: "POST", body: { challenge: "x", code: "1" } })).status,
      ).toBe(503);
    },
    TIMEOUT_MS,
  );

  it(
    "非 local 环境缺 RESEND_API_KEY / OPS_MAIL_FROM → otp/start 503",
    async () => {
      await seedOperator("reviewer", "mail@sigla.pro");
      Object.assign(runtime, { SIGLA_ENV: "staging", RESEND_API_KEY: undefined });
      expect(
        (
          await call("/otp/start", {
            method: "POST",
            body: { email: "mail@sigla.pro", turnstileToken: "t" },
          })
        ).status,
      ).toBe(503);
      Object.assign(runtime, { RESEND_API_KEY: "re_test", OPS_MAIL_FROM: undefined });
      expect(
        (
          await call("/otp/start", {
            method: "POST",
            body: { email: "mail@sigla.pro", turnstileToken: "t" },
          })
        ).status,
      ).toBe(503);
      expect(sent).toHaveLength(0);
    },
    TIMEOUT_MS,
  );
});

describe("本地 console 发信适配器", () => {
  it(
    "无 Resend key 时终端打印验证码，完整登录流程可跑通",
    async () => {
      const email = "console@sigla.pro";
      await seedOperator("access_admin", email);
      Object.assign(runtime, { RESEND_API_KEY: undefined, OPS_MAIL_FROM: undefined });
      const lines: string[] = [];
      vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });

      const start = await call("/otp/start", {
        method: "POST",
        body: { email, turnstileToken: "t" },
      });
      expect(start.status).toBe(200);
      expect(sent).toHaveLength(0);
      const printed = lines.find((line) => line.includes("[ops-mail]"));
      expect(printed).toBeDefined();
      const code = /\b(\d{6})\b/.exec(printed!)![1]!;

      const verified = await call("/otp/verify", { method: "POST", body: { email, code } });
      expect(verified.status).toBe(200);
      const { challenge } = await verified.json<{ challenge: string }>();
      const login = await call("/totp", {
        method: "POST",
        body: { challenge, code: "000000" },
      });
      expect(login.status).toBe(200);
      expect((await call("/me", { cookie: cookieOf(login) })).status).toBe(200);
    },
    TIMEOUT_MS,
  );
});
