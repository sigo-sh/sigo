// scripts/release 公共件（ADR-0318 / ADR-0334）：JSONC 解析、参数、summary、Cloudflare / GitHub / 飞书 HTTP。
// 零依赖：托管 runner 上的 release job 不装仓库依赖，只有 Node 与 npx wrangler。
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "../..");

export const NETWORKS = ["testnet", "mainnet"];

/** 剥掉 JSONC 的 `//` / `/* *\/` 注释与尾逗号（字符串里的不动），再 JSON.parse。 */
export function parseJsonc(text) {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  // 尾逗号：`,` 后面只隔空白就是 `}` / `]`。注释已剥，字符串里的 `,}` 极少见且不出现在 wrangler 配置里。
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

export function readJsonc(file) {
  return parseJsonc(fs.readFileSync(file, "utf8"));
}

export function argOf(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function requireNetwork(value) {
  if (!NETWORKS.includes(value))
    throw new UsageError(`--network 须为 testnet | mainnet，实际：${value}`);
  return value;
}

export class UsageError extends Error {}

/** 追加到 GitHub job summary（本地跑时打到 stdout）。 */
export function summary(lines) {
  const text = `${lines.join("\n")}\n`;
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) fs.appendFileSync(file, text);
  else process.stdout.write(text);
}

/** wrangler 版本号只许是精确 semver：它来自 artifact（被发布提交产出的数据），拼进 `npx wrangler@<v>`。 */
export function assertSemver(version) {
  if (!/^\d+\.\d+\.\d+$/.test(String(version)))
    throw new Error(`wrangler 版本不是精确 semver：${version}`);
  return version;
}

/** wrangler 的 env 参数：mainnet 用具名 env；testnet 显式选顶层（`--env ""`）。 */
export function envArgs(network) {
  return ["--env", network === "mainnet" ? "mainnet" : ""];
}

// ── HTTP ──────────────────────────────────────────────────────────────

async function requestJson(url, init, label) {
  const response = await fetch(url, init);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new Error(
      `${label} ${init?.method ?? "GET"} ${new URL(url).pathname} → ${response.status} ${text.slice(0, 300)}`,
    );
  }
  return body;
}

/** Cloudflare API（account 级）。只回 `result`；不打印响应体（deployments 里有 author_email）。 */
export async function cfApi(pathname, { method = "GET", body } = {}) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) throw new Error("缺 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID");
  const json = await requestJson(
    `https://api.cloudflare.com/client/v4/accounts/${account}${pathname}`,
    {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    "Cloudflare",
  );
  return json?.result;
}

/** GitHub REST（仓库级，GITHUB_REPOSITORY + GH_TOKEN / GITHUB_TOKEN）。 */
export async function ghApi(pathname, { method = "GET", body } = {}) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error("缺 GH_TOKEN / GITHUB_REPOSITORY");
  return requestJson(
    `https://api.github.com/repos/${repo}${pathname}`,
    {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    "GitHub",
  );
}

/**
 * 飞书自定义机器人签名（开了「签名校验」的机器人必须带，否则回 code 19021）：
 * sign = base64(HmacSHA256(key = `${timestamp}\n${secret}`, message = ""))，timestamp 为秒。
 * https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot
 */
export function feishuSign(secret, timestamp) {
  return createHmac("sha256", `${timestamp}\n${secret}`).update("").digest("base64");
}

/** 飞书自定义机器人告警；没配 webhook 只打日志（不让告警通道缺失掩盖原失败）。签名密钥 RELEASE_ALERT_FEISHU_SECRET 可选。 */
export async function feishu(text) {
  const url = process.env.RELEASE_ALERT_FEISHU_WEBHOOK;
  if (!url) {
    console.warn("⚠️ 未配 RELEASE_ALERT_FEISHU_WEBHOOK，告警只进日志：\n" + text);
    return false;
  }
  const secret = process.env.RELEASE_ALERT_FEISHU_SECRET;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signed = secret ? { timestamp, sign: feishuSign(secret, timestamp) } : {};
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...signed, msg_type: "text", content: { text } }),
  });
  const body = await response.json().catch(() => ({}));
  // 飞书 HTTP 200 也可能是业务失败（code ≠ 0；19021 = 签名不符 / 缺签名）
  const ok = response.ok && (body.code ?? body.StatusCode ?? 0) === 0;
  if (!ok)
    console.warn(`⚠️ 飞书告警发送失败：${response.status} code=${body.code ?? body.StatusCode}`);
  return ok;
}

export function runUrl() {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_RUN_ID
    ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
    : "local";
}

// ── self-test 小工具 ─────────────────────────────────────────────────

export function selfTester(name) {
  const failures = [];
  let checks = 0;
  return {
    expect(label, ok) {
      checks += 1;
      if (!ok) failures.push(label);
    },
    throws(label, fn) {
      checks += 1;
      try {
        fn();
        failures.push(`${label}（没抛）`);
      } catch {
        // 期望抛
      }
    },
    done() {
      if (failures.length > 0) {
        console.error(`✗ ${name} --self-test：${failures.length} 条不符`);
        for (const f of failures) console.error(`  - ${f}`);
        process.exit(1);
      }
      console.log(`✓ ${name} --self-test：${checks} 条全符`);
    },
  };
}

/** CLI 收口：UsageError → 2，其余 → 1。 */
export async function main(fn) {
  try {
    await fn(process.argv.slice(2));
  } catch (error) {
    console.error(`✗ ${error.message}`);
    process.exit(error instanceof UsageError ? 2 : 1);
  }
}
