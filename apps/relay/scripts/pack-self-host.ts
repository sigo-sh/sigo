// 自建一体包：把已构建的 Worker（账号服务 + 中继，同一个 Worker，D1 + DO）连同 wrangler 配置、D1 迁移、
// 密钥清单打成一个自包含目录。Cloudflare「Deploy to Cloudflare」按钮要求仓库（或子目录）自包含，
// 而 apps/relay 依赖 workspace 包，所以按钮指向由 CI 发布这个目录的 `self-host` 分支。
//
//   pnpm turbo run build --filter @sigo/relay-worker
//   node apps/relay/scripts/pack-self-host.ts <输出目录>
//
// 配置从 apps/relay/wrangler.jsonc 派生，不手写第二份：compatibility、binding、DO 迁移与官方部署一致。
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

/** apps/relay/wrangler.jsonc 只有整行注释和尾逗号两种 JSONC 扩展。 */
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
  // 已是 wrangler 打好的单文件 ESM，部署时不再打包（better-auth 里的变量动态 import 会让二次打包报错）。
  // 放进子目录：no_bundle 时 wrangler 会把入口目录下的其他文件当附加模块上传，迁移 SQL 不该进 Worker。
  main: "worker/index.js",
  no_bundle: true,
  // 部署按钮按 vars 提示填写；留空时账号路由与中继一律不可用（fail closed），不会以错误地址上线。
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
