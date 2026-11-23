// 根脚本（`scripts/dev.mjs` / `scripts/dev-slot.mjs`）读 apps/web dev env 的同一份口径：
// 它们要在起 vite 之前就知道 DEV_AUTO_AUTH / SIGLA_DEV_BACKEND，才能定端口与起哪些 Worker。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// 取值表与 vite.config.mts 同源（apps/web/scripts/dev-backend.mjs）。走算出来的文件 URL：
// 根 package.json 不依赖 web，静态相对路径又会被 `import-x/no-relative-packages` 的 --fix 改写成包名
// （同 scripts/i18n-target-quality.mjs 的说明）。
const { parseDevBackend } = await import(
  pathToFileURL(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../apps/web/scripts/dev-backend.mjs"),
  ).href
);

/** 与 apps/web/vite.config.mts 的 loadEnv 同序（前者优先）。 */
const WEB_ENV_FILES = [".env.development.local", ".env.development", ".env.local", ".env"];

/** 解析 dotenv 文本：只取 KEY=VALUE，忽略注释与空行，去掉成对引号。 */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    out[match[1]] = value;
  }
  return out;
}

export function readWebEnvFiles(checkout) {
  const files = {};
  for (const name of WEB_ENV_FILES) {
    const file = path.join(checkout, "apps/web", name);
    if (existsSync(file)) files[name] = parseEnv(readFileSync(file, "utf8"));
  }
  return files;
}

/** 按 vite 的优先级取一个 env：进程环境 > .env.development.local > .env.development > .env.local > .env。 */
export function resolveWebEnv(name, envFiles, processEnv) {
  if (processEnv[name] !== undefined) return processEnv[name];
  for (const file of WEB_ENV_FILES) {
    const value = envFiles[file]?.[name];
    if (value !== undefined) return value;
  }
  return undefined;
}

export function resolveAutoAuth(envFiles, processEnv) {
  return resolveWebEnv("DEV_AUTO_AUTH", envFiles, processEnv) === "1";
}

/** dev 后端（SIGLA-1843）：未设 = remote；打错值即炸，与 vite.config 同一份取值表。 */
export function resolveDevBackendMode(envFiles, processEnv) {
  return parseDevBackend(resolveWebEnv("SIGLA_DEV_BACKEND", envFiles, processEnv));
}
