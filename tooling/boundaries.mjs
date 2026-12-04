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
  // Vite asset suffixes (`?url`, `?worker`, etc.) are not part of export paths.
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
  // One Environment service per computer (ADR-0014): the desktop main process holds no Environment state; the Environment service runs only in the Companion inside the utility process.
  if (
    source.tier === "apps" &&
    source.name === "desktop" &&
    environmentServices.has(specifier) &&
    relative(source.path, file) !== join("src", "companion-process.ts")
  ) {
    return "The desktop main process is a Companion client; environment services live in the Companion.";
  }
  if (source.tier === "apps" && source.name === "desktop" && deviceClients.has(specifier)) {
    return "The desktop renderer opens other computers with the web relay client; the main process holds no device key or relay connection.";
  }
  return null;
}

/** Environment server entrypoints: in desktop, only the utility process entrypoint hosting Companion may use them. */
const environmentServices = new Set([
  "@sigo/companion/daemon",
  "@sigo/environment/server",
  "@sigo/terminals/server",
  "@sigo/notifications/server",
  "@sigo/layout/server",
]);

/**
 * Device-side Access and Relay clients: in desktop, these live only in the renderer process (reusing Web's Relay client, SIGO-167);
 * the main process holds no device key and opens no Relay connection.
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
