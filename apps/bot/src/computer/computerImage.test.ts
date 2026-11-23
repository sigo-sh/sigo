// 镜像构建脚本对照清单常量（ADR-0254 §4 / 规格 §2.1「镜像构建脚本对照它校验」）：Dockerfile 与 contexts/bot 的 COMPUTER_IMAGE
// 必须一致——版本 LABEL、基底、Node 来源、apt 包。改一边忘改另一边即红。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  CONNECTOR_PROXY_EXEC_HEADER,
  CONNECTOR_PROXY_HOST,
  CONNECTOR_PROXY_ROUTES,
} from "@sigla/connectors/server";
import { COMPUTER_IMAGE, COMPUTER_START_ENV_KEYS } from "@sigla/execution-target/server";

const COMPUTER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../computer");
const DOCKERFILE = readFileSync(path.resolve(COMPUTER_DIR, "Dockerfile"), "utf8");

/** `apt-get install` 那一段里列出的包名。 */
function aptPackages(dockerfile: string): string[] {
  const install = /apt-get install[^\n]*\\\n([\s\S]*?)&& rm -rf/.exec(dockerfile)?.[1] ?? "";
  return install
    .split(/\s+/)
    .map((token) => token.replace(/\\$/, ""))
    .filter((token) => /^[a-z0-9][a-z0-9.+-]*$/.test(token));
}

describe("云电脑镜像 Dockerfile ↔ COMPUTER_IMAGE", () => {
  it("版本 LABEL 与清单版本一致", () => {
    expect(DOCKERFILE).toContain(`LABEL sigla.computer.image-version="${COMPUTER_IMAGE.version}"`);
  });

  it("基底与 Node 来源一致", () => {
    expect(DOCKERFILE).toMatch(new RegExp(`^FROM ${COMPUTER_IMAGE.base}$`, "m"));
    expect(DOCKERFILE).toMatch(new RegExp(`^FROM ${COMPUTER_IMAGE.node.image} AS node$`, "m"));
  });

  it("清单里的 apt 包都装了", () => {
    const installed = aptPackages(DOCKERFILE);
    for (const pkg of COMPUTER_IMAGE.aptPackages) expect(installed).toContain(pkg);
  });

  it("sandbox-shim 与 npm 的 @cloudflare/sandbox 同版本（SIGLA-2193 FINDINGS §1：工作区备份两半要配套）", () => {
    const manifest = JSON.parse(
      readFileSync(
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../package.json"),
        "utf8",
      ),
    ) as { dependencies: Record<string, string> };
    const version = manifest.dependencies["@cloudflare/sandbox"];
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(DOCKERFILE).toMatch(
      new RegExp(
        `^FROM docker\\.io/cloudflare/sandbox:${String(version).replaceAll(".", "\\.")} AS sandbox$`,
        "m",
      ),
    );
    expect(DOCKERFILE).toContain(
      "COPY --from=sandbox /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim",
    );
  });

  it("PID 1 是 tini（SIGLA-2192 FINDINGS §2：收僵尸）", () => {
    expect(DOCKERFILE).toContain('ENTRYPOINT ["/usr/bin/tini", "--"]');
  });

  it("profile.d 按启动参数白名单把键从 PID 1 转给 exec（SIGLA-2198，ADR-0256 §6）", () => {
    expect(DOCKERFILE).toContain(`for sigla_key in ${COMPUTER_START_ENV_KEYS.join(" ")}; do`);
  });

  it("预装连接代理客户端：CLI / Python / Node 模块落在清单路径，源文件在仓库里（ADR-0300 §2，SIGLA-2407）", () => {
    const { cliPath, pythonPackage, nodeModule } = COMPUTER_IMAGE.connectorClient;
    expect(DOCKERFILE).toContain(`COPY sigla/python/sigla ${pythonPackage}`);
    expect(DOCKERFILE).toContain(`COPY sigla/node/sigla ${nodeModule}`);
    expect(DOCKERFILE).toContain(`COPY --chmod=0755 sigla/sigla ${cliPath}`);
    expect(DOCKERFILE).toContain("export NODE_PATH=/usr/local/lib/node_modules");
    for (const source of [
      "sigla/sigla",
      "sigla/python/sigla/__init__.py",
      "sigla/node/sigla/index.js",
    ]) {
      expect(existsSync(path.resolve(COMPUTER_DIR, source))).toBe(true);
    }
  });

  it("客户端打的内部 host / 请求头与代理常量一致", () => {
    for (const source of ["sigla/python/sigla/__init__.py", "sigla/node/sigla/index.js"]) {
      const text = readFileSync(path.resolve(COMPUTER_DIR, source), "utf8");
      expect(text).toContain(`http://${CONNECTOR_PROXY_HOST}`);
      expect(text).toContain(CONNECTOR_PROXY_EXEC_HEADER);
      expect(text).toContain(CONNECTOR_PROXY_ROUTES.list);
      expect(text).toContain(CONNECTOR_PROXY_ROUTES.call);
    }
  });

  it("profile.d 预设出网 CA 变量（SIGLA-2192 FINDINGS §4）", () => {
    for (const name of ["NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE", "SSL_CERT_FILE"]) {
      expect(DOCKERFILE).toContain(`export ${name}=`);
    }
  });
});
