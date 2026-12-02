import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const tiers = new Set(["apps", "contexts", "packages", "tooling"]);
const allowedTiers = {
  apps: new Set(["apps", "contexts", "packages"]),
  contexts: new Set(["contexts", "packages"]),
  packages: new Set(["packages"]),
  tooling: tiers,
};

function memberOf(root, file) {
  const [tier, name] = relative(root, file).split(sep);
  if (!tiers.has(tier) || !name) return null;
  const path = resolve(root, tier, name);
  return existsSync(resolve(path, "package.json")) ? { tier, name, path } : null;
}

function findPackage(root, name) {
  for (const tier of tiers) {
    const path = resolve(root, tier, name, "package.json");
    if (!existsSync(path)) continue;
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    if (manifest.name === `@sigo/${name}`) return { tier, manifest };
  }
  return null;
}

export function checkBoundary(root, file, specifier) {
  const source = memberOf(root, file);
  if (!source) return null;
  const reactFree =
    source.tier === "packages" ||
    (source.tier === "contexts" &&
      !relative(source.path, file).startsWith(`src${sep}headless${sep}`));
  if (
    reactFree &&
    /^(?:react(?:-dom|-native)?|@types\/react(?:-dom)?|@tanstack\/react-query)(?:\/|$)/.test(
      specifier,
    )
  ) {
    return "React dependencies belong in a client app or a context's headless layer.";
  }

  if (specifier.startsWith(".") || isAbsolute(specifier)) {
    const target = resolve(dirname(file), specifier);
    if (relative(source.path, target).startsWith("..")) {
      return "Use the destination package's declared export for cross-package imports.";
    }
    if (
      reactFree &&
      source.tier === "contexts" &&
      relative(source.path, target).startsWith(`src${sep}headless${sep}`)
    ) {
      return "React-free code cannot depend on its context's headless layer.";
    }
    return null;
  }
  // Vite 资源后缀（`?url`、`?worker` 等）不属于导出路径。
  const match = /^@sigo\/([^/?]+)(\/[^?]*)?(?:\?.*)?$/.exec(specifier);
  if (!match) return null;
  const [, name, entry] = match;
  const destination = findPackage(root, name);
  if (!destination || !allowedTiers[source.tier].has(destination.tier)) {
    return "This dependency crosses a forbidden workspace boundary.";
  }
  if (!Object.hasOwn(destination.manifest.exports ?? {}, entry ? `.${entry}` : ".")) {
    return "Use a declared package export.";
  }
  if (source.tier === "apps" && ["web", "mobile"].includes(source.name) && entry === "/server") {
    return "Client code may import the contract entry, not the server entry.";
  }
  // 一台电脑一个环境服务（ADR-0014）：桌面主进程不持有环境状态，环境服务只在 utility process 里的 Companion。
  // 终端 Host 的 utility process 只读本机 core 的来源（HC_SOCKET → 保存的选择 → 扫描），按 core id 直连 core
  // 取画面（ADR-0017）；它不持有环境状态，只可用 `@sigo/environment/server`。
  const hostReadsCoreSource =
    relative(source.path, file) === join("src", "terminal-host-process.ts") &&
    specifier === "@sigo/environment/server";
  if (
    source.tier === "apps" &&
    source.name === "desktop" &&
    environmentServices.has(specifier) &&
    relative(source.path, file) !== join("src", "companion-process.ts") &&
    !hostReadsCoreSource
  ) {
    return "The desktop main process is a Companion client; environment services live in the Companion.";
  }
  if (source.tier === "apps" && source.name === "desktop" && deviceClients.has(specifier)) {
    return "The desktop renderer opens other computers with the web relay client; the main process holds no device key or relay connection.";
  }
  return null;
}

/** 环境服务端入口：桌面里只有托管 Companion 的 utility process 入口能用。 */
const environmentServices = new Set([
  "@sigo/companion/daemon",
  "@sigo/environment/server",
  "@sigo/terminals/server",
  "@sigo/notifications/server",
  "@sigo/layout/server",
]);

/**
 * 设备一侧的接入与中继客户端：桌面里它们只在渲染进程（复用 Web 的中继客户端，SIGO-167），主进程不持设备钥、
 * 不开中继连接。
 */
const deviceClients = new Set(["@sigo/relay/client", "@sigo/access/client"]);

export const boundaryRule = {
  meta: { schema: [], messages: { boundary: "{{reason}}" } },
  create(context) {
    function check(node) {
      if (typeof node?.value !== "string") return;
      const reason = checkBoundary(context.cwd, context.filename, node.value);
      if (reason) context.report({ node, messageId: "boundary", data: { reason } });
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source?.literal ?? node.argument?.literal),
      TSExternalModuleReference: (node) => check(node.expression),
    };
  },
};
