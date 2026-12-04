// Self-hosted all-in-one bundle: packages the built Worker (account service + relay in a single Worker with D1 + DO)
// together with wrangler config, D1 migrations, and the secrets checklist into a self-contained directory.
// Cloudflare's "Deploy to Cloudflare" button requires a self-contained repo or subdirectory, while apps/relay
// depends on workspace packages, so the button points to the `self-host` branch published by CI from this output.
//
//   pnpm turbo run build --filter @sigo/relay-worker
//   node apps/relay/scripts/pack-self-host.ts <output-directory>
//
// Config is derived from apps/relay/wrangler.jsonc rather than maintained twice: compatibility, bindings, and DO migrations match the official deploy.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const relay = fileURLToPath(new URL("..", import.meta.url));
const out = process.argv[2];
if (!out) throw new Error("Usage: node apps/relay/scripts/pack-self-host.ts <output directory>");
const target = resolve(out);
const bundle = join(relay, "dist", "index.js");
if (!existsSync(bundle))
  throw new Error("Build the relay Worker first: apps/relay/dist/index.js is missing.");

/** apps/relay/wrangler.jsonc only uses full-line comments and trailing commas as JSONC extensions. */
function readJsonc(path: string): Record<string, unknown> {
  const text = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n")
    .replace(/,(\s*[}\]])/g, "$1");
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error("wrangler.jsonc must be an object.");
  return parsed as Record<string, unknown>;
}

const source = readJsonc(join(relay, "wrangler.jsonc"));
const wrangler = {
  ...source,
  // Already bundled into a single ESM file by wrangler; skip re-bundling on deploy (dynamic imports in better-auth fail if bundled twice).
  // Place inside a subdirectory: with no_bundle, wrangler uploads sibling files in the entry directory as extra modules, and migration SQL should not enter the Worker.
  main: "worker/index.js",
  no_bundle: true,
  // The deploy button prompts for vars; when left empty, account routes and relay fail closed so nothing goes live with a wrong origin.
  vars: { SIGO_WEB_ORIGIN: "", SIGO_SERVICE_ORIGIN: "" },
};

const workerName = typeof source["name"] === "string" ? source["name"] : "sigo-relay";
const relayPackage = JSON.parse(readFileSync(join(relay, "package.json"), "utf8")) as {
  devDependencies: Record<string, string>;
};
const wranglerVersion = relayPackage.devDependencies["wrangler"];
if (!wranglerVersion) throw new Error("apps/relay/package.json must pin wrangler.");

const manifest = {
  name: workerName,
  private: true,
  type: "module",
  description:
    "Sigo self-hosted service: combined account and relay Cloudflare Worker (D1 + Durable Objects).",
  scripts: {
    // Additive migrations first, then deploy so older Worker instances remain compatible.
    deploy: "wrangler d1 migrations apply DB --remote && wrangler deploy",
  },
  devDependencies: { wrangler: wranglerVersion },
  cloudflare: {
    bindings: {
      SIGO_SERVICE_ORIGIN:
        "Origin of this Worker, e.g. `https://sigo-relay.<subdomain>.workers.dev`. Used as the issuer for account JWTs and grants; computers fetch signing public keys from it. Omit path and trailing slash.",
      SIGO_WEB_ORIGIN:
        "Allowed Sigo Web origin for sign-in (single origin). Use the official Web origin or your own self-hosted `apps/web` origin.",
      BETTER_AUTH_SECRET:
        "Random secret for encrypting sessions and signing keys (at least 32 bytes, e.g. `openssl rand -base64 32`). Rotating it invalidates all sessions.",
      GITHUB_CLIENT_ID:
        "GitHub OAuth App Client ID. Set callback URL to `<SIGO_SERVICE_ORIGIN>/api/auth/callback/github`.",
      GITHUB_CLIENT_SECRET: "GitHub OAuth App Client secret.",
      GOOGLE_CLIENT_ID:
        "Google OAuth Client ID (Web application). Set redirect URI to `<SIGO_SERVICE_ORIGIN>/api/auth/callback/google`. Leave empty if not using Google sign-in.",
      GOOGLE_CLIENT_SECRET: "Google OAuth Client secret. Leave empty if not using Google sign-in.",
      APPLE_CLIENT_ID:
        "Optional. Web Sign in with Apple Services ID (requires your own Apple Developer account). Set Return URL to `<SIGO_SERVICE_ORIGIN>/api/auth/callback/apple`. All five Apple values are required to enable Apple sign-in.",
      APPLE_APP_BUNDLE_IDENTIFIER:
        "Optional. Your own iOS app bundle ID; if you do not have your own app, set the same value as APPLE_CLIENT_ID (untested). Do not use the official app bundle ID: native Apple sign-in in the official app is restricted to the official service.",
      APPLE_TEAM_ID: "Optional. 10-character Apple Developer Team ID.",
      APPLE_KEY_ID: "Optional. Key ID for the key enabled for Sign in with Apple.",
      APPLE_PRIVATE_KEY: "Optional. Full contents of the `.p8` key file (PEM).",
    },
  },
};

const secrets = `# Secrets for Sigo self-hosted service (prompted by the deploy button; use the same names with wrangler secret put).
# Configure at least GitHub or Google, otherwise the sign-in page has no provider.
BETTER_AUTH_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
# Optional: Web Sign in with Apple (requires your own Apple Developer account; all five values are required).
APPLE_CLIENT_ID=
APPLE_APP_BUNDLE_IDENTIFIER=
APPLE_TEAM_ID=
APPLE_KEY_ID=
APPLE_PRIVATE_KEY=
`;

rmSync(target, { recursive: true, force: true });
mkdirSync(join(target, "migrations"), { recursive: true });
mkdirSync(join(target, "worker"));
copyFileSync(bundle, join(target, "worker", "index.js"));
for (const file of readdirSync(join(relay, "migrations")))
  if (file.endsWith(".sql"))
    copyFileSync(join(relay, "migrations", file), join(target, "migrations", file));
writeFileSync(join(target, "wrangler.jsonc"), JSON.stringify(wrangler, null, 2) + "\n");
writeFileSync(join(target, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
writeFileSync(join(target, ".dev.vars.example"), secrets);
copyFileSync(join(relay, "self-host", "README.md"), join(target, "README.md"));
console.log(`Packed self-host Worker into ${target}`);
