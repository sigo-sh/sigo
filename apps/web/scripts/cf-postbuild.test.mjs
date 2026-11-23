import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * @param {string} network
 * @param {{ landingHtml?: string }} [fixture]
 *   `landingHtml` 给了就模拟「landing 已预渲染到 /landing/」（ADR-0098 D5）。
 */
function runPostbuild(network, fixture = {}, env = {}) {
  const root = mkdtempSync(resolve(tmpdir(), "sigla-cf-postbuild-"));
  temporaryRoots.push(root);

  const scripts = resolve(root, "scripts");
  const client = resolve(root, "dist/client");
  mkdirSync(scripts, { recursive: true });
  mkdirSync(client, { recursive: true });
  for (const script of ["cf-postbuild.mjs", "content-security-policy.mjs"]) {
    cpSync(resolve(here, script), resolve(scripts, script));
  }
  writeFileSync(
    resolve(client, "_shell.html"),
    [
      "<!doctype html>",
      "<script>window.boot()</script>",
      '<script src="/assets/app.js"></script>',
      "<style>body{color:red}</style>",
    ].join("\n"),
  );
  // 图表库入口（CSP 要从里面抽 TradingView iframe 的内联脚本 hash）。
  mkdirSync(resolve(client, "chart_library"), { recursive: true });
  writeFileSync(
    resolve(client, "chart_library/charting_library.esm.js"),
    "const t=`<!DOCTYPE html><html><head><script>window.tv()<\\/script></head></html>`;",
  );
  if (fixture.landingHtml) {
    mkdirSync(resolve(client, "landing"), { recursive: true });
    writeFileSync(resolve(client, "landing/index.html"), fixture.landingHtml);
  }

  execFileSync(process.execPath, [resolve(scripts, "cf-postbuild.mjs")], {
    env: {
      ...process.env,
      NETWORK: network,
      SIGLA_PUBLIC_API_BASE_URL: "https://api.testnet.sigla.pro",
      ...env,
    },
    stdio: "pipe",
  });

  return client;
}

/** 取强制 CSP 里某条指令的源列表（不含指令名）。 */
function directive(headers, name) {
  const policy = /Content-Security-Policy: (.+)/.exec(headers)?.[1] ?? "";
  const entry = policy.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";
  return entry.split(" ").slice(1);
}

describe("cf-postbuild", () => {
  it("testnet 写强制 CSP：内联 script hash、样式放行内联，并保留 noindex", () => {
    const client = runPostbuild("testnet");
    const headers = readFileSync(resolve(client, "_headers"), "utf8");

    expect(headers).toContain("  Content-Security-Policy: default-src 'self';");
    expect(headers).not.toContain("Report-Only");
    expect(headers).toContain("'sha256-7V6Igl78kAwCDPrKA2yl1sq4zWHW8UjPYq8fNJg+cQE='");
    expect(headers).not.toContain("'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='");
    // 'unsafe-inline' 与 hash 并存会被浏览器忽略，style-src 不得再列 hash。
    expect(directive(headers, "style-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "data:",
      "'report-sample'",
    ]);
    expect(headers).toContain("X-Robots-Tag: noindex, nofollow");
  });

  it("🔒 mainnet 写同一份**强制** CSP（不是 Report-Only），但不写 noindex", () => {
    const headers = readFileSync(resolve(runPostbuild("mainnet"), "_headers"), "utf8");

    expect(headers).toContain("  Content-Security-Policy: default-src 'self';");
    expect(headers).not.toContain("Report-Only");
    expect(headers).toContain("'sha256-7V6Igl78kAwCDPrKA2yl1sq4zWHW8UjPYq8fNJg+cQE='");
    expect(headers).not.toContain("X-Robots-Tag");
  });

  it("connect-src 按网络分开，并收进构建期 env 给的 API origin（https + wss）", () => {
    const env = { SIGLA_PUBLIC_API_BASE_URL: "https://api.sigla.pro/v1" };
    const mainnet = directive(
      readFileSync(resolve(runPostbuild("mainnet", {}, env), "_headers"), "utf8"),
      "connect-src",
    );
    const testnet = directive(
      readFileSync(resolve(runPostbuild("testnet"), "_headers"), "utf8"),
      "connect-src",
    );

    expect(mainnet).toEqual(
      expect.arrayContaining([
        "https://api.hyperliquid.xyz",
        "https://iris-api.circle.com",
        "https://api.sigla.pro",
        "wss://api.sigla.pro",
        "https://indexer.api.across.to",
      ]),
    );
    expect(mainnet).not.toContain("https://api.hyperliquid-testnet.xyz");
    expect(testnet).toEqual(
      expect.arrayContaining([
        "https://api.hyperliquid-testnet.xyz",
        "https://iris-api-sandbox.circle.com",
        "https://dev.indexer.api.across.to",
      ]),
    );
    expect(testnet).not.toContain("https://api.hyperliquid.xyz");
  });

  it.each(["testnet", "mainnet"])(
    "%s 只有一份强制 CSP，含防 iframe 嵌入；另发传输安全头",
    (network) => {
      const lines = readFileSync(resolve(runPostbuild(network), "_headers"), "utf8").split("\n");
      const enforced = lines.filter((line) => line.startsWith("  Content-Security-Policy"));

      expect(enforced).toHaveLength(1);
      expect(enforced[0]).toMatch(/^ {2}Content-Security-Policy: /);
      expect(enforced[0]).toContain("frame-ancestors 'self'; ");
      expect(enforced[0]).toContain("base-uri 'self'; object-src 'none'");
      expect(lines).toContain("  X-Frame-Options: SAMEORIGIN");
      expect(lines).toContain("  Strict-Transport-Security: max-age=31536000; includeSubDomains");
      expect(lines).toContain("  X-Content-Type-Options: nosniff");
      expect(lines).toContain("  Referrer-Policy: strict-origin-when-cross-origin");
    },
  );

  it("script-src 只有 'self' + 内联 hash + Cloudflare Web Analytics，不放行可推任意代码的第三方源", () => {
    const headers = readFileSync(resolve(runPostbuild("mainnet"), "_headers"), "utf8");
    const scriptSrc = directive(headers, "script-src");

    expect(scriptSrc[0]).toBe("'self'");
    expect(scriptSrc.filter((source) => !source.startsWith("'sha256-"))).toEqual([
      "'self'",
      "https://static.cloudflareinsights.com",
      "'report-sample'",
    ]);
    expect(headers).not.toContain("googletagmanager");
  });

  it("违规上报接到 API origin 的 /api/csp-report/v1：report-uri + report-to + Reporting-Endpoints 头", () => {
    const env = { SIGLA_PUBLIC_API_BASE_URL: "https://api.sigla.pro" };
    const headers = readFileSync(resolve(runPostbuild("mainnet", {}, env), "_headers"), "utf8");

    expect(directive(headers, "report-uri")).toEqual(["https://api.sigla.pro/api/csp-report/v1"]);
    expect(directive(headers, "report-to")).toEqual(["csp"]);
    expect(headers).toContain(
      '  Reporting-Endpoints: csp="https://api.sigla.pro/api/csp-report/v1"',
    );
  });

  it("🔴 构建期没给 API origin → 构建失败（CSP 会漏 API、违规上报无处可去，ADR-0334 / SIG-74）", () => {
    expect(() => runPostbuild("testnet", {}, { SIGLA_PUBLIC_API_BASE_URL: "" })).toThrow(
      /缺 SIGLA_PUBLIC_API_BASE_URL/,
    );
  });

  it("🔴 CSP 行超过 _headers 的 2000 字符上限 → 构建失败，不让强制 CSP 静默失效", () => {
    // 50 段不同内联脚本 ≈ 50 × 54 字符的 hash，必然超限。
    const landingHtml = Array.from({ length: 50 }, (_, i) => `<script>s${i}()</script>`).join("");

    expect(() => runPostbuild("mainnet", { landingHtml })).toThrow(/行长 \d+ > 2000/);
  });

  it("根 index.html 恒为 SPA 回退壳——深链那条路径一个字节都不许动", () => {
    const client = runPostbuild("mainnet", { landingHtml: "<h1>Trade everything.</h1>" });

    expect(readFileSync(resolve(client, "index.html"), "utf8")).toBe(
      readFileSync(resolve(client, "_shell.html"), "utf8"),
    );
  });

  it("🔴 不写 _redirects——Workers Static Assets 的 200 代理实测不生效，只会改写浏览器 URL", () => {
    const client = runPostbuild("mainnet", { landingHtml: "<h1>Trade everything.</h1>" });

    expect(existsSync(resolve(client, "_redirects"))).toBe(false);
  });

  it("两网都写 /version.json `{ ok, release }`（发布管线注入的 SIGLA_RELEASE）且不进缓存——发布确认探针（ADR-0318 §4.4）", () => {
    for (const network of ["testnet", "mainnet"]) {
      const client = runPostbuild(network, {}, { SIGLA_RELEASE: "19473829101" });

      expect(JSON.parse(readFileSync(resolve(client, "version.json"), "utf8"))).toEqual({
        ok: true,
        release: "19473829101",
      });
      expect(readFileSync(resolve(client, "_headers"), "utf8")).toContain(
        "/version.json\n  Cache-Control: no-store",
      );
    }
  });

  it("🔒 version.json 不回 git sha；本地 / 手动构建没有 release → null", () => {
    const client = runPostbuild("mainnet", {}, { WORKERS_CI_COMMIT_SHA: "46ca48cfb" });

    expect(JSON.parse(readFileSync(resolve(client, "version.json"), "utf8"))).toEqual({
      ok: true,
      release: null,
    });
  });
});
