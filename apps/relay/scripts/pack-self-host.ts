// 自建一体包：把已构建的 Worker（账号服务 + 中继，同一个 Worker，D1 + DO）连同 wrangler 配置、D1 迁移、
// 密钥清单打成一个自包含目录。Cloudflare「Deploy to Cloudflare」按钮要求仓库（或子目录）自包含，
// 而 apps/relay 依赖 workspace 包，所以按钮指向由 CI 发布这个目录的 `self-host` 分支。
//
//   pnpm turbo run build --filter @herdbeat/relay-worker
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
  vars: { HERDBEAT_WEB_ORIGIN: "", HERDBEAT_SERVICE_ORIGIN: "" },
};

const workerName = typeof source["name"] === "string" ? source["name"] : "herdbeat-relay";
const relayPackage = JSON.parse(readFileSync(join(relay, "package.json"), "utf8")) as {
  devDependencies: Record<string, string>;
};
const wranglerVersion = relayPackage.devDependencies["wrangler"];
if (!wranglerVersion) throw new Error("apps/relay/package.json must pin wrangler.");

const manifest = {
  name: workerName,
  private: true,
  type: "module",
  description: "Herdbeat 自建服务：账号与中继一体的 Cloudflare Worker（D1 + Durable Objects）。",
  scripts: {
    // 迁移只做加法，先迁移再部署，旧版本 Worker 仍能跑在新结构上。迁移命令用 binding 名，库改名也能用。
    deploy: "wrangler d1 migrations apply DB --remote && wrangler deploy",
  },
  devDependencies: { wrangler: wranglerVersion },
  cloudflare: {
    bindings: {
      HERDBEAT_SERVICE_ORIGIN:
        "这个 Worker 自己的地址，如 `https://herdbeat-relay.<子域>.workers.dev`。账号 JWT 和 grant 的签发者，电脑按它取验签公钥；不带路径和末尾斜杠。",
      HERDBEAT_WEB_ORIGIN:
        "允许登录的 Herdbeat Web 地址（只能一个）。用官方 Web 就填官方 Web 的 origin；自己托管 `apps/web` 就填自己的。",
      BETTER_AUTH_SECRET:
        "会话与签名钥加密用的随机密钥，至少 32 字节，例如 `openssl rand -base64 32`。更换会让所有会话失效。",
      GITHUB_CLIENT_ID:
        "GitHub OAuth App 的 Client ID。回调地址填 `<HERDBEAT_SERVICE_ORIGIN>/api/auth/callback/github`。",
      GITHUB_CLIENT_SECRET: "GitHub OAuth App 的 Client secret。",
      GOOGLE_CLIENT_ID:
        "Google OAuth 客户端（Web 应用）的 Client ID。重定向 URI 填 `<HERDBEAT_SERVICE_ORIGIN>/api/auth/callback/google`。不用 Google 登录可留空。",
      GOOGLE_CLIENT_SECRET: "Google OAuth 客户端的 Client secret。不用 Google 登录可留空。",
      APPLE_CLIENT_ID:
        "可选，网页 Sign in with Apple 的 Services ID（需自己的 Apple Developer 账号）。Return URL 填 `<HERDBEAT_SERVICE_ORIGIN>/api/auth/callback/apple`。五项 Apple 配置缺一项就不提供 Apple 登录。",
      APPLE_APP_BUNDLE_IDENTIFIER:
        "可选，你自己的 iOS App bundle id；没有自己的 App 时填与 APPLE_CLIENT_ID 相同的值（未实测）。不要填官方 App 的 bundle id：官方 App 的原生 Apple 登录只对官方服务开放。",
      APPLE_TEAM_ID: "可选，Apple Developer 的 10 位 Team ID。",
      APPLE_KEY_ID: "可选，启用 Sign in with Apple 的密钥的 Key ID。",
      APPLE_PRIVATE_KEY: "可选，该密钥 `.p8` 文件的完整内容（PEM）。",
    },
  },
};

const secrets = `# Herdbeat 自建服务的密钥（部署按钮按这里逐项提示；wrangler secret put 也用这些名字）。
# GitHub、Google 至少配一个，否则登录页没有登录方式。
BETTER_AUTH_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
# 可选：网页 Sign in with Apple，需要你自己的 Apple Developer 账号，五项缺一项就不提供。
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
