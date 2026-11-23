#!/usr/bin/env node
// relay-log.mjs — 只读查看 OpenCode Go 中转（opencode-relay.sigla.pro，ADR-0312）的 nginx 访问日志（SIG-35）。
//
// 中转跑在腾讯云东京的共享服务器上，同机有别的项目的生产库（ADR-0334 §背景）。所以本脚本：
//   - 远端只执行对**写死的那一个日志文件**的 `tail` / `grep`，不接受任意远端命令；
//   - 用户给的正则做单引号转义后才拼进远端命令，且拒绝换行 / NUL；
//   - 输出前脱敏 Authorization / token / key 字段（ocr_ / oc_sk_ / Bearer 值）。
// 凭据读 `.env.local` 的 SERVER_HOST / SERVER_USERNAME / SERVER_PASSWORD，只读变量、不打印值；
// 密码经 SSH_ASKPASS 交给 ssh（有免密 key 时 ssh 不会去问）。
//
// 用法：node scripts/relay-log.mjs [--since <ISO 时间>] [--grep <ERE 正则>]
//       node scripts/relay-log.mjs --self-test     参数校验 / 命令拼装 / 脱敏的红绿环（不连网）
//   --since  只留时间戳 ≥ 该时刻的行（如 2026-11-18T09:00:00+08:00；不带时区按 UTC）
//   --grep   远端 `grep -E` 过滤（如 'ocr_testnet|" 5[0-9]{2} '）
// 远端最多取最后 MAX_LINES 行（grep 后再 tail），窗口被截断时 stderr 提示。
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";

export const LOG_FILE = "/www/wwwlogs/opencode-relay.sigla.pro.log";
export const MAX_LINES = 20000;
const MAX_GREP_LENGTH = 200;
const REPO_ROOT = resolve(import.meta.dirname, "..");

const ISO_INPUT =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const ISO_IN_LINE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?/;

/** 解析命令行；非法即抛（消息给人看）。 */
export function parseArgs(argv) {
  const out = { since: undefined, grep: undefined };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== "--since" && flag !== "--grep") throw new Error(`未知参数：${flag}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} 缺值`);
    const key = flag.slice(2);
    if (out[key] !== undefined) throw new Error(`${flag} 重复`);
    out[key] = value;
  }
  if (out.since !== undefined) {
    if (!ISO_INPUT.test(out.since)) throw new Error(`--since 须为 ISO 时间：${out.since}`);
    const ms = toMs(out.since);
    if (Number.isNaN(ms)) throw new Error(`--since 不是合法时间：${out.since}`);
    out.sinceMs = ms;
  }
  if (out.grep !== undefined) {
    if (out.grep.length === 0) throw new Error("--grep 不能为空");
    if (out.grep.length > MAX_GREP_LENGTH) throw new Error(`--grep 超过 ${MAX_GREP_LENGTH} 字符`);
    if (/[\n\r\0]/.test(out.grep)) throw new Error("--grep 不能含换行 / NUL");
  }
  return out;
}

/** 不带时区的 ISO 按 UTC 解释（Date.parse 对「日期+时间无时区」按本地时区，这里统一掉）。 */
function toMs(iso) {
  const normalized = iso.replace(" ", "T");
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalized) && normalized.includes("T");
  const withZone = hasZone ? normalized : normalized.includes("T") ? `${normalized}Z` : normalized;
  return Date.parse(withZone.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

/** POSIX sh 单引号转义：' → '\''。 */
export function shellQuote(value) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** 拼远端命令：只会是对 LOG_FILE 的 tail，或 grep | tail。 */
export function buildRemoteCommand({ grep }) {
  const file = shellQuote(LOG_FILE);
  if (grep === undefined) return `tail -n ${MAX_LINES} -- ${file}`;
  return `grep -E -e ${shellQuote(grep)} -- ${file} | tail -n ${MAX_LINES}`;
}

const REDACTIONS = [
  [/(authorization["']?\s*[:=]\s*["']?)(?:bearer\s+)?[^\s"',;]+/gi, "$1[REDACTED]"],
  [/\bbearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]"],
  [/\b(ocr|oc_sk)_[A-Za-z0-9_-]+/g, "$1_[REDACTED]"],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-[REDACTED]"],
  [/((?:token|api[_-]?key|apikey|secret|key)["']?\s*[:=]\s*["']?)[^\s"'&,;]+/gi, "$1[REDACTED]"],
];

/** 脱敏一行。 */
export function redact(line) {
  return REDACTIONS.reduce(
    (acc, [pattern, replacement]) => acc.replace(pattern, replacement),
    line,
  );
}

/** 按 --since 过滤；无时间戳的行在有 since 时丢弃。返回 { lines, truncated }。 */
export function filterSince(lines, sinceMs) {
  if (sinceMs === undefined) return { lines, truncated: false };
  const kept = [];
  let firstStamp;
  for (const line of lines) {
    const match = line.match(ISO_IN_LINE);
    if (!match) continue;
    const ms = toMs(match[0]);
    firstStamp ??= ms;
    if (ms >= sinceMs) kept.push(line);
  }
  // 窗口满且最早一行已晚于 since ⇒ 更早的日志没取到。
  const truncated = lines.length >= MAX_LINES && firstStamp !== undefined && firstStamp > sinceMs;
  return { lines: kept, truncated };
}

function readServerEnv() {
  const path = join(REPO_ROOT, ".env.local");
  if (!existsSync(path)) throw new Error(`缺 ${path}`);
  const env = parseEnv(readFileSync(path, "utf8"));
  const missing = ["SERVER_HOST", "SERVER_USERNAME", "SERVER_PASSWORD"].filter((k) => !env[k]);
  if (missing.length > 0) throw new Error(`.env.local 缺变量：${missing.join(", ")}`);
  return { host: env.SERVER_HOST, user: env.SERVER_USERNAME, password: env.SERVER_PASSWORD };
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`✗ relay-log：${error.message}`);
    console.error("用法：node scripts/relay-log.mjs [--since <ISO>] [--grep <正则>]");
    process.exit(2);
  }
  const { host, user, password } = readServerEnv();
  // askpass 脚本只回显子进程 env 里的密码，密码本身不落盘。
  const dir = mkdtempSync(join(tmpdir(), "relay-log-"));
  const askpass = join(dir, "askpass.sh");
  writeFileSync(askpass, "#!/bin/sh\nprintf '%s\\n' \"$RELAY_LOG_PASSWORD\"\n");
  chmodSync(askpass, 0o700);
  let result;
  try {
    result = spawnSync(
      "ssh",
      [
        "-o",
        "ConnectTimeout=15",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "NumberOfPasswordPrompts=1",
        `${user}@${host}`,
        buildRemoteCommand(args),
      ],
      {
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          SSH_ASKPASS: askpass,
          SSH_ASKPASS_REQUIRE: "force",
          DISPLAY: process.env.DISPLAY ?? ":0",
          RELAY_LOG_PASSWORD: password,
        },
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (result.error) throw result.error;
  // grep 无匹配退出码 1，不算错。
  if (
    result.status !== 0 &&
    !(args.grep !== undefined && result.status === 1 && !result.stderr.trim())
  ) {
    console.error(`✗ relay-log：ssh 退出码 ${result.status}\n${redact(result.stderr.trim())}`);
    process.exit(1);
  }
  const raw = result.stdout.split("\n").filter((line) => line.length > 0);
  const { lines, truncated } = filterSince(raw, args.sinceMs);
  for (const line of lines) console.log(redact(line));
  if (truncated)
    console.error(`⚠ 只取了最后 ${MAX_LINES} 行，--since 之后更早的部分没取到；加 --grep 收窄`);
  console.error(`(${lines.length} 行)`);
}

function selfTest() {
  let failed = 0;
  const check = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failed++;
    console.log(
      `${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    期望 ${JSON.stringify(expected)}\n    实得 ${JSON.stringify(actual)}`}`,
    );
  };
  const throws = (argv) => {
    try {
      parseArgs(argv);
      return "no-throw";
    } catch {
      return "throw";
    }
  };

  check("无参数合法", parseArgs([]), { since: undefined, grep: undefined });
  check("未知参数拒", throws(["--cmd", "rm -rf /"]), "throw");
  check("位置参数拒", throws(["cat /etc/passwd"]), "throw");
  check("--since 缺值拒", throws(["--since"]), "throw");
  check("--since 后接 flag 视为缺值", throws(["--since", "--grep", "x"]), "throw");
  check("--since 非 ISO 拒", throws(["--since", "yesterday"]), "throw");
  check("--since 非法日期拒", throws(["--since", "2026-13-45T00:00:00Z"]), "throw");
  check("--since 重复拒", throws(["--since", "2026-11-18", "--since", "2026-11-17"]), "throw");
  check("--grep 空拒", throws(["--grep", ""]), "throw");
  check("--grep 换行拒", throws(["--grep", "a\nb"]), "throw");
  check("--grep 超长拒", throws(["--grep", "a".repeat(201)]), "throw");
  check(
    "--since 带时区换算",
    parseArgs(["--since", "2026-11-18T09:00:00+08:00"]).sinceMs,
    Date.UTC(2026, 10, 18, 1),
  );
  check(
    "--since 无时区按 UTC",
    parseArgs(["--since", "2026-11-18T01:00"]).sinceMs,
    Date.UTC(2026, 10, 18, 1),
  );

  check(
    "无 grep 只 tail 写死文件",
    buildRemoteCommand({}),
    `tail -n ${MAX_LINES} -- '${LOG_FILE}'`,
  );
  check(
    "grep 单引号与命令替换被转义",
    buildRemoteCommand({ grep: "a'; rm -rf / #$(id)" }),
    `grep -E -e 'a'\\''; rm -rf / #$(id)' -- '${LOG_FILE}' | tail -n ${MAX_LINES}`,
  );
  check("shellQuote 空串", shellQuote(""), "''");

  check(
    "脱敏 Authorization Bearer",
    redact('auth="Authorization: Bearer ocr_abc123" ok'),
    'auth="Authorization: [REDACTED]" ok',
  );
  check(
    "脱敏裸 ocr_ / oc_sk_",
    redact("tok=ocr_mac_x1 up=oc_sk_ZZZ9"),
    "tok=ocr_[REDACTED] up=oc_sk_[REDACTED]",
  );
  check(
    "脱敏 JSON token 字段",
    redact('{"token":"abc.def","x":1}'),
    '{"token":"[REDACTED]","x":1}',
  );
  check(
    "脱敏 query key",
    redact("GET /v1?api_key=secret123&a=1"),
    "GET /v1?api_key=[REDACTED]&a=1",
  );
  check(
    "无敏感字段原样",
    redact('1.2.3.4 "POST /inference/go/v1/chat/completions" 200'),
    '1.2.3.4 "POST /inference/go/v1/chat/completions" 200',
  );

  const lines = [
    "2026-11-18T08:59:59+08:00 a",
    "无时间戳行",
    "2026-11-18T09:00:00+08:00 b",
    "x 2026-11-18T01:30:00Z c",
  ];
  check("since 过滤（含时区、丢无时间戳行）", filterSince(lines, Date.UTC(2026, 10, 18, 1)).lines, [
    "2026-11-18T09:00:00+08:00 b",
    "x 2026-11-18T01:30:00Z c",
  ]);
  check("无 since 原样", filterSince(lines, undefined).lines, lines);
  check("未满窗口不报截断", filterSince(lines, Date.UTC(2026, 10, 17)).truncated, false);

  if (failed > 0) {
    console.error(`\n${failed} 条 self-test 失败`);
    process.exit(1);
  }
  console.log("\nrelay-log self-test 全通过");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) selfTest();
  else main(process.argv.slice(2));
}
