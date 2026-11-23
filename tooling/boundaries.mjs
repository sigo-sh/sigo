import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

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
  return existsSync(resolve(path, "package.json"))
    ? { tier, name, path }
    : null;
}

function findPackage(root, name) {
  for (const tier of tiers) {
    const path = resolve(root, tier, name, "package.json");
    if (!existsSync(path)) continue;
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    if (manifest.name === `@herdbeat/${name}`) return { tier, manifest };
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
  const match = /^@herdbeat\/([^/]+)(\/.*)?$/.exec(specifier);
  if (!match) return null;
  const [, name, entry] = match;
  const destination = findPackage(root, name);
  if (!destination || !allowedTiers[source.tier].has(destination.tier)) {
    return "This dependency crosses a forbidden workspace boundary.";
  }
  if (
    !Object.hasOwn(
      destination.manifest.exports ?? {},
      entry ? `.${entry}` : ".",
    )
  ) {
    return "Use a declared package export.";
  }
  if (
    source.tier === "apps" &&
    ["web", "mobile"].includes(source.name) &&
    entry === "/server"
  ) {
    return "Client code may import the contract entry, not the server entry.";
  }
  return null;
}

export const boundaryRule = {
  meta: { schema: [], messages: { boundary: "{{reason}}" } },
  create(context) {
    function check(node) {
      if (typeof node?.value !== "string") return;
      const reason = checkBoundary(context.cwd, context.filename, node.value);
      if (reason)
        context.report({ node, messageId: "boundary", data: { reason } });
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) =>
        check(node.source?.literal ?? node.argument?.literal),
      TSExternalModuleReference: (node) => check(node.expression),
    };
  },
};
