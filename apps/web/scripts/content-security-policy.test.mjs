import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildContentSecurityPolicy,
  chartingLibraryInlineScriptHashes,
  inlineScriptHashes,
} from "./content-security-policy.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 造一个只含图表库入口文件的产物目录。 */
function clientWithChartingLibrary(source) {
  const root = mkdtempSync(join(tmpdir(), "sigla-csp-"));
  temporaryRoots.push(root);
  mkdirSync(join(root, "chart_library"));
  writeFileSync(join(root, "chart_library/charting_library.esm.js"), source);
  return root;
}

/** 取策略里某条指令的源列表（不含指令名）。 */
function directive(policy, name) {
  const entry = policy.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";
  return entry.split(" ").slice(1);
}

const base = {
  network: "testnet",
  apiBaseUrl: "https://api.testnet.sigla.pro",
  scriptHashes: ["'sha256-abc='"],
};

describe("content-security-policy", () => {
  it("内联 hash 跳过外链 script、跨文档去重", () => {
    const shell = "<script>window.boot()</script><script src='/a.js'></script>";
    const hashes = inlineScriptHashes([shell, shell]);

    expect(hashes).toEqual(["'sha256-7V6Igl78kAwCDPrKA2yl1sq4zWHW8UjPYq8fNJg+cQE='"]);
  });

  it("按浏览器解析后的文本算 hash：U+0000 → U+FFFD、CRLF → LF（TanStack $tsr 脚本含 U+0000）", () => {
    const [nul] = inlineScriptHashes(["<script>a\0b</script>"]);
    const [crlf] = inlineScriptHashes(["<script>a\r\nb\rc</script>"]);

    expect(nul).toBe(inlineScriptHashes(["<script>a\uFFFDb</script>"])[0]);
    expect(crlf).toBe(inlineScriptHashes(["<script>a\nb\nc</script>"])[0]);
  });

  it("图表 iframe 模板里的内联脚本按运行时字符串算 hash（还原模板字面量转义）", () => {
    const client = clientWithChartingLibrary(
      "x=`<!DOCTYPE html><html ${a}><script>a\\n\\\\+b<\\/script>${b}</html>`;",
    );

    expect(chartingLibraryInlineScriptHashes(client)).toEqual(
      inlineScriptHashes(["<script>a\n\\+b</script>"]),
    );
  });

  it("真实 vendor 图表库能抽出 iframe 内联脚本——升级图表库后模板形状变了要在这里先红", () => {
    const vendor = resolve(
      here,
      "../../../packages/charting-library/vendor/v27/charting_library.esm.js",
    );
    const client = clientWithChartingLibrary(readFileSync(vendor, "utf8"));

    expect(chartingLibraryInlineScriptHashes(client).length).toBeGreaterThan(0);
  });

  it("抽不到模板 / 模板内联脚本含插值即抛，不静默放过", () => {
    expect(() => chartingLibraryInlineScriptHashes(clientWithChartingLibrary("x=1"))).toThrow();
    expect(() =>
      chartingLibraryInlineScriptHashes(
        clientWithChartingLibrary("x=`<!DOCTYPE html><script>${y}<\\/script></html>`;"),
      ),
    ).toThrow(/插值/);
  });

  it("桌面壳不放行 Cloudflare Web Analytics——那是 CF zone 层往 web 页面注入的，桌面产物里没有", () => {
    const desktop = buildContentSecurityPolicy({ ...base, shell: "desktop" });
    const web = buildContentSecurityPolicy({ ...base, shell: "web" });

    expect(desktop).not.toContain("cloudflareinsights");
    expect(directive(web, "script-src")).toContain("https://static.cloudflareinsights.com");
    expect(directive(web, "connect-src")).toContain("https://cloudflareinsights.com");
  });

  it("除 Web Analytics 与违规上报外两壳同一份策略", () => {
    const strip = (policy) =>
      policy
        .replace(/ https:\/\/(static\.)?cloudflareinsights\.com/g, "")
        .replace(/; report-uri \S+; report-to csp$/, "");

    expect(strip(buildContentSecurityPolicy({ ...base, shell: "web" }))).toBe(
      buildContentSecurityPolicy({ ...base, shell: "desktop" }),
    );
  });

  it.each(["web", "desktop"])(
    "%s 不再放行已下线的 Privy / 外部钱包腿来源（SIGLA-1706）",
    (shell) => {
      for (const network of ["testnet", "mainnet"]) {
        const policy = buildContentSecurityPolicy({ ...base, network, shell });

        expect(policy).not.toMatch(/privy|walletconnect|web3modal|coinbase|alchemy/);
        expect(directive(policy, "frame-src")).toEqual(["'self'", "blob:"]);
      }
    },
  );

  it("放行同网络的 Bot 与策略脚本 Worker 源——漏列则 Bot 页模板 / 脚本 / 配额请求被拦", () => {
    const testnet = directive(buildContentSecurityPolicy({ ...base, shell: "web" }), "connect-src");
    const mainnet = directive(
      buildContentSecurityPolicy({ ...base, network: "mainnet", shell: "web" }),
      "connect-src",
    );

    expect(testnet).toEqual(
      expect.arrayContaining([
        "https://bot.testnet.sigla.pro",
        "https://strategy.testnet.sigla.pro",
      ]),
    );
    expect(mainnet).toEqual(
      expect.arrayContaining(["https://bot.sigla.pro", "https://strategy.sigla.pro"]),
    );
  });

  it.each(["web", "desktop"])(
    "%s 两网都放行 Sentry ingest 主机（错误上报直连，ADR-0317）",
    (shell) => {
      for (const network of ["testnet", "mainnet"]) {
        const connect = directive(
          buildContentSecurityPolicy({ ...base, network, shell }),
          "connect-src",
        );

        expect(connect).toContain("https://*.ingest.us.sentry.io");
      }
    },
  );

  it("API origin 同时放行 https 与 wss（配对实时通道，ADR-0207）；缺省时不写进策略", () => {
    const connect = directive(
      buildContentSecurityPolicy({ ...base, shell: "desktop" }),
      "connect-src",
    );
    const withoutApi = directive(
      buildContentSecurityPolicy({ ...base, apiBaseUrl: undefined, shell: "desktop" }),
      "connect-src",
    );

    expect(connect).toEqual(
      expect.arrayContaining(["https://api.testnet.sigla.pro", "wss://api.testnet.sigla.pro"]),
    );
    expect(withoutApi).not.toContain("undefined");
    expect(withoutApi).not.toContain("report");
    expect(withoutApi).not.toContain("null");
  });
});
