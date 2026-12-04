// 质量门：schema 改了却没提交对应迁移时失败。
// 把已提交的 migrations/ 复制到临时目录，在副本上跑 drizzle-kit generate；
// 副本里出现任何新文件或改动，说明 schema 与迁移漂移。
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("..", import.meta.url));
const committed = join(app, "migrations");
// drizzle-kit 会给 out 加 "./" 前缀，只能用相对路径；放在被忽略的 node_modules/.cache 下。
const cache = join(app, "node_modules", ".cache");
mkdirSync(cache, { recursive: true });
const scratch = mkdtempSync(join(cache, "sigo-migrations-"));

function snapshot(dir) {
  const files = new Map();
  for (const entry of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(relative(dir, path), readFileSync(path, "utf8"));
  }
  return files;
}

try {
  cpSync(committed, scratch, { recursive: true });
  const drizzleKit = ["exec", "drizzle-kit"];
  const env = {
    ...process.env,
    SIGO_MIGRATIONS_OUT: relative(app, scratch),
  };
  execFileSync("pnpm", [...drizzleKit, "check"], {
    cwd: app,
    env,
    stdio: "inherit",
  });
  execFileSync("pnpm", [...drizzleKit, "generate"], {
    cwd: app,
    env,
    stdio: "pipe",
  });

  const before = snapshot(committed);
  const after = snapshot(scratch);
  const drift = [...after].filter(([path, text]) => before.get(path) !== text);
  if (drift.length) {
    console.error(
      "D1 schema is out of sync with apps/relay/migrations. Run `pnpm --filter @sigo/relay-worker db:generate` and commit the changes:",
    );
    for (const [path] of drift) console.error(`  ${path}`);
    process.exit(1);
  }
  console.log("D1 migrations match the schema.");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
