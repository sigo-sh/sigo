#!/usr/bin/env node
// brand-rename.mjs — 品牌改名 codemod：旧名 → Sigla（ADR-0304，SIGLA-2420）。
//
// 覆盖 git 跟踪文件的**内容与路径**（路径走 `git mv`，目录整体搬，被忽略的构建产物一起带走）。
// 映射按字符逐位保留大小写：`b→s e→i r→g t→l h→a`，因此
//   Xxxxx→Sigla、xxxxx→sigla、XXXXX→SIGLA、@xxxxx/*→@sigla/*、XXXXX-<n>→SIGLA-<n>、XXXXX_*→SIGLA_*
// 一律同长度替换（HL agent 名称、存储 key 长度不变）。另有几条非机械映射：
//   - Pages 域名：`<旧>-pages.<旧>.pro` → `pages.sigla.pro`，`<旧>-pages-usercontent.<旧>.pro` →
//     `pages-usercontent.sigla.pro`（机械替换会得到不存在的 sigla-pages.sigla.pro）；
//   - ULID 形测试夹具（`01K<旧>…` 字面量与模板前缀）里的旧名 → `S1G1A`（Crockford 不含 I / L）；
//   - 十六进制编码的旧名（签名向量的域分隔前缀、ABI calldata）→ 同长度的 sigla 十六进制；
//   - 下列「保留区」原样不动，并由残留探针显式豁免（见 LEGACY_EXEMPTIONS）。
//
// 跳过：`design/`（canvas 只读镜像，SIGLA-2419 之后由 design-pull 整体拉回）、二进制资产、软链。
//
// ── 可重复运行（幂等）──────────────────────────────────────────────────────────────
// 输出里不含旧名（保留区除外），再跑一遍零改动。**未合并的旧分支 rebase 前先跑一遍**：
//   git switch <旧分支>
//   git show origin/develop:scripts/brand-rename.mjs > /tmp/brand-rename.mjs   # 旧分支上可能还没有本脚本
//   node /tmp/brand-rename.mjs --local-env && git add -A && git commit -m "chore: 品牌改名 codemod"
//   git rebase origin/develop      # 冲突面只剩真实改动，不再是 5 万处改名
// 脚本以**当前工作目录所在仓库**为根（不是脚本所在位置），所以从临时路径跑也对。
//
// 用法：
//   node scripts/brand-rename.mjs              # 改写内容 + git mv 路径
//   node scripts/brand-rename.mjs --dry-run    # 只报告会改哪些文件 / 路径
//   node scripts/brand-rename.mjs --local-env  # 额外改写被忽略的本地 env 文件（.env* / .dev.vars*）
//
// 本文件刻意不写旧名字面量（用字符拼出），否则改名完成后它自己就是残留。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LEGACY = ["b", "e", "r", "t", "h"].join("");
const LEGACY_CASED = LEGACY[0].toUpperCase() + LEGACY.slice(1);
const NEXT = "sigla";

/** ADR-0304 §4 唯一白名单句。 */
export const WHITELIST_TEXT = `2026-11-14 前产品名为 ${LEGACY_CASED}`;

/**
 * 保留区：codemod 不改、残留探针豁免。每条都要指向收口的票，收口后删掉对应条目。
 * `pattern` 必须是带 g 标志的正则。
 */
export const LEGACY_EXEMPTIONS = [
  {
    id: "design-mirror-path",
    // 设计系统镜像目录（design/project/ds/<旧>/）随 canvas 更名，代码里的引用保持指向现有镜像
    reason: "设计系统镜像路径，随 canvas 更名（SIGLA-2419）",
    pattern: new RegExp(`ds\\\\?/${LEGACY}`, "g"),
  },
  {
    id: "design-mirror-namespace",
    // design-lint 校验镜像里 canvas 板引用的 DS 全局命名空间；镜像未更名前必须按旧命名空间匹配
    reason: "canvas 板里的 DS 全局命名空间，随 canvas 更名（SIGLA-2419）",
    pattern: new RegExp(`component-from-global-scope=\\\\?"${LEGACY_CASED}`, "g"),
  },
  {
    id: "github-repo",
    // GitHub org / 仓库在 SIGLA-2424 改名前保持原样（改名后 GitHub 自动跳转，届时再跑一遍收口）
    reason:
      "GitHub 仓库路径，随仓库改名（SIGLA-2424）；整条 URL 原样保留，指向已改名文件的 blob 链接在此之前会 404",
    pattern: new RegExp(
      `(?:(?<=github\\.com[/:])|(?<=github\\.com-[\\w.-]+:)|(?<=api\\.github\\.com/repos/)|(?<![\\w/.-]))` +
        `${LEGACY}lab/${LEGACY}(?:-pages)?[\\w./#?&=%:@-]*`,
      "g",
    ),
  },
];

const PAGES_DOMAIN_MAP = [
  [`${LEGACY}-pages-usercontent.${LEGACY}.pro`, "pages-usercontent.sigla.pro"],
  [`${LEGACY}-pages.${LEGACY}.pro`, "pages.sigla.pro"],
];

/**
 * ULID 形夹具：首位 0-7、至多 3 位 Crockford 字符后紧跟大写旧名（`01K<旧>…` 字面量，或模板串里的
 * `01K<旧>${n}` 前缀）。Crockford base32 不含 I / L，机械替换会造出非法 ULID，改用 `S1G1A`。
 */
const ULID_LIKE = new RegExp(
  `(?<![0-9A-Za-z])([0-7][0-9A-HJKMNP-TV-Z]{0,3})${LEGACY.toUpperCase()}`,
  "g",
);
const ULID_SAFE = "S1G1A";

const LEGACY_ANY_CASE = new RegExp(LEGACY, "gi");

/**
 * 十六进制编码的旧名（签名向量的域分隔前缀、ABI calldata 里的 integrator 字符串）：机械映射摸不到，
 * 漏了就是跨端向量对不上。旧名的十六进制全是数字，只在「≥ 20 位的连续十六进制串」里替换，免得改到十进制数字。
 */
const toHex = (text) => Buffer.from(text, "utf8").toString("hex");
const HEX_MAP = [LEGACY, LEGACY_CASED, LEGACY.toUpperCase()].map((form) => [
  toHex(form),
  toHex(form.replace(new RegExp(LEGACY, "i"), (m) => swapCase(m))),
]);
const HEX_BLOB = /[0-9a-fA-F]{20,}/g;

function renameHexBlobs(text) {
  return text.replace(HEX_BLOB, (blob) => {
    let out = blob;
    for (const [from, to] of HEX_MAP) {
      out = out.split(from).join(to); // 旧名的十六进制全是数字，大小写无差别
    }
    return out;
  });
}

function swapCase(match) {
  let out = "";
  for (let i = 0; i < match.length; i += 1) {
    const ch = match[i];
    const next = NEXT[i];
    out += ch === ch.toUpperCase() ? next.toUpperCase() : next;
  }
  return out;
}

/** 保留区占位符（私用区字符，正常文本里不会出现）。 */
const SENTINEL = "\uE000";

/** 纯函数映射：输入文本 → 改名后文本。保留区（白名单句 + LEGACY_EXEMPTIONS）原样保留。 */
export function renameBrand(text) {
  const hasLiteral = LEGACY_ANY_CASE.test(text);
  LEGACY_ANY_CASE.lastIndex = 0;
  if (!hasLiteral && !HEX_MAP.some(([from]) => text.includes(from))) return text;
  if (text.includes(SENTINEL)) {
    throw new Error("文本里已含保留区占位符，无法安全改写（请人工处理该文件）");
  }
  const kept = [];
  const keep = (value) => {
    kept.push(value);
    return `${SENTINEL}${kept.length - 1}${SENTINEL}`;
  };
  let out = text.split(WHITELIST_TEXT).join(keep(WHITELIST_TEXT));
  for (const { pattern } of LEGACY_EXEMPTIONS) out = out.replace(pattern, (m) => keep(m));
  for (const [from, to] of PAGES_DOMAIN_MAP) out = out.split(from).join(to);
  out = renameHexBlobs(out);
  out = out.replace(ULID_LIKE, (_, head) => `${head}${ULID_SAFE}`);
  out = out.replace(LEGACY_ANY_CASE, swapCase);
  return out.replace(new RegExp(`${SENTINEL}(\\d+)${SENTINEL}`, "g"), (_, i) => kept[Number(i)]);
}

/** 路径映射：只做大小写逐位映射（保留区不出现在路径里）。 */
export function renamePath(file) {
  return file.replace(LEGACY_ANY_CASE, swapCase);
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────

const SKIP_PREFIXES = ["design/"];
const BASELINE_REL = "tooling/brand-residual.baseline.json";
const BINARY_EXT =
  /\.(png|jpe?g|gif|webp|ico|icns|woff2?|ttf|otf|pdf|zip|gz|tgz|mp4|mov|webm|a|so|dylib|jar|keystore|p12|mobileprovision|car|heic|wasm)$/i;

function git(root, args, { allowFailure = false } = {}) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status === 0) return result.stdout;
  if (allowFailure) return null;
  throw new Error(result.stderr || `git ${args.join(" ")} 失败（exit ${result.status}）`);
}

function trackedEntries(root) {
  // `-s` 带 mode：120000 = 软链，160000 = submodule，均跳过内容改写
  return git(root, ["ls-files", "-s", "-z"])
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [meta, file] = line.split("\t");
      return { mode: meta.split(" ")[0], file };
    });
}

function skipped(file) {
  return SKIP_PREFIXES.some((prefix) => file.startsWith(prefix)) || file === BASELINE_REL;
}

const hasLegacy = (value) => value.toLowerCase().includes(LEGACY);

/** 待搬迁的路径前缀：每个含旧名的跟踪文件取「第一个含旧名的路径段」为止的前缀。 */
function pendingMoves(root) {
  const moves = new Map();
  for (const { file } of trackedEntries(root)) {
    if (skipped(file) || !hasLegacy(file)) continue;
    const parts = file.split("/");
    const index = parts.findIndex(hasLegacy);
    moves.set(
      parts.slice(0, index + 1).join("/"),
      [...parts.slice(0, index), renamePath(parts[index])].join("/"),
    );
  }
  return [...moves.entries()];
}

/**
 * 逐文件搬完后，源目录只剩未跟踪 / 被忽略的东西与空壳：目标里没有的整项搬过去（构建产物跟着走，
 * 与整体 git mv 分支一致），同名冲突的原样留下并告警（不替人删），最后删掉空目录。
 * 旧名空目录留着会被 Expo autolinking 当模块扫到，Xcode「[Expo] Configure project」exit 65。
 */
function mergeLeftovers(root, from, to) {
  const source = path.join(root, from);
  if (!fs.existsSync(source)) return;
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const dest = path.join(root, to, entry.name);
    if (!fs.existsSync(dest)) {
      fs.renameSync(path.join(source, entry.name), dest);
    } else if (entry.isDirectory() && fs.statSync(dest).isDirectory()) {
      mergeLeftovers(root, path.join(from, entry.name), path.join(to, entry.name));
    }
  }
  if (fs.readdirSync(source).length === 0) fs.rmdirSync(source);
  else if (!path.dirname(from).toLowerCase().includes(LEGACY)) {
    // 只在最外层报一次：内层冲突会让外层也非空
    console.warn(`⚠ ${from} 里有与 ${to} 同名冲突的未跟踪文件，已原样保留，请人工处理`);
  }
}

function renamePaths(root, dryRun) {
  if (dryRun) return pendingMoves(root);
  const done = [];
  for (let next = pendingMoves(root)[0]; next; next = pendingMoves(root)[0]) {
    const [from, to] = next;
    const target = path.join(root, to);
    if (fs.existsSync(target) && fs.statSync(path.join(root, from)).isDirectory()) {
      // 目标目录已存在（旧分支里新老目录并存）：逐文件搬
      const inside = trackedEntries(root)
        .map(({ file }) => file)
        .filter((file) => file.startsWith(`${from}/`));
      for (const file of inside) {
        const dest = to + file.slice(from.length);
        fs.mkdirSync(path.dirname(path.join(root, dest)), { recursive: true });
        git(root, ["mv", file, dest]);
      }
      mergeLeftovers(root, from, to);
    } else {
      // 目录整体 git mv（rename(2)），被忽略的构建产物跟着走
      fs.mkdirSync(path.dirname(target), { recursive: true });
      git(root, ["mv", from, to]);
    }
    done.push(next);
  }
  return done;
}

/** 含 NUL 的文件按二进制处理，除非扩展名明确是文本（仓里有带 NUL 字节的 .mjs）。 */
const TEXT_EXT = /\.(m?[jt]sx?|cjs|json|md|txt|ya?ml|html|css|sh|py|rs|swift|kt|po|toml)$/i;

/** 改名后的字节；不需要改或不该改（二进制）时返回 null。 */
function renamedBytes(file, buffer) {
  if (buffer.includes(0) && !TEXT_EXT.test(file)) return null;
  // 合法 UTF-8 按 UTF-8 处理（白名单句含中文，必须按字符匹配）；否则退回 latin1 逐字节往返——
  // 旧名与映射全是 ASCII，不会切坏多字节序列
  const utf8 = buffer.toString("utf8");
  const encoding = Buffer.from(utf8, "utf8").equals(buffer) ? "utf8" : "latin1";
  const before = encoding === "utf8" ? utf8 : buffer.toString("latin1");
  const after = renameBrand(before);
  return after === before ? null : Buffer.from(after, encoding);
}

function rewriteFile(absolute, dryRun) {
  const after = renamedBytes(absolute, fs.readFileSync(absolute));
  if (after === null) return false;
  if (!dryRun) fs.writeFileSync(absolute, after);
  return true;
}

/**
 * pnpm 按补丁文件 sha256 记 `patchedDependencies.*.hash`（也嵌在 `patch_hash=` 里）。补丁内容被改名后
 * 旧哈希对不上会让 `--frozen-lockfile` 报 LOCKFILE_CONFIG_MISMATCH；这里就地重算，免得为改名在线
 * 重解析整份 lock（会带出无关的 peer 漂移）。
 */
function refreshPatchHashes(root, dryRun) {
  const lockPath = path.join(root, "pnpm-lock.yaml");
  if (!fs.existsSync(lockPath)) return 0;
  let lock = fs.readFileSync(lockPath, "utf8");
  let refreshed = 0;
  for (const [, oldHash, patchRel] of lock.matchAll(/hash: ([0-9a-f]{64})\n\s+path: (\S+)/g)) {
    const patchPath = path.join(root, patchRel);
    if (!fs.existsSync(patchPath)) continue;
    // dry-run 时补丁还没被改写，按改写后的字节算，报告才与真跑一致
    const bytes = fs.readFileSync(patchPath);
    const content = dryRun ? (renamedBytes(patchPath, bytes) ?? bytes) : bytes;
    const newHash = createHash("sha256").update(content).digest("hex");
    if (newHash === oldHash) continue;
    lock = lock.split(oldHash).join(newHash);
    refreshed += 1;
  }
  if (refreshed > 0 && !dryRun) fs.writeFileSync(lockPath, lock);
  return refreshed;
}

function localEnvFiles(root) {
  const out =
    git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], {
      allowFailure: true,
    }) ?? "";
  return out
    .split("\0")
    .filter(Boolean)
    .filter((file) => !file.includes("node_modules/"))
    .filter((file) => /^(\.env(\..*)?|\.dev\.vars(\..*)?)$/.test(path.basename(file)));
}

function main() {
  const dryRun = process.argv.includes("--dry-run");
  const withLocalEnv = process.argv.includes("--local-env");
  const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();

  const moves = renamePaths(root, dryRun);

  const changed = [];
  for (const { mode, file } of trackedEntries(root)) {
    if (mode === "120000" || mode === "160000") continue;
    if (skipped(file) || BINARY_EXT.test(file)) continue;
    const absolute = path.join(root, file);
    if (!fs.existsSync(absolute)) continue;
    if (rewriteFile(absolute, dryRun)) changed.push(file);
  }
  const envChanged = [];
  if (withLocalEnv) {
    for (const file of localEnvFiles(root)) {
      if (rewriteFile(path.join(root, file), dryRun)) envChanged.push(file);
    }
  }

  const patchHashes = refreshPatchHashes(root, dryRun);

  const verb = dryRun ? "将" : "已";
  process.stdout.write(
    `${verb}搬迁 ${moves.length} 个路径前缀、${verb}改写 ${changed.length} 个跟踪文件` +
      (withLocalEnv ? `、${envChanged.length} 个本地 env 文件` : "") +
      (patchHashes ? `、重算 ${patchHashes} 个补丁哈希` : "") +
      "。\n",
  );
  if (dryRun) {
    for (const [from, to] of moves) process.stdout.write(`  mv ${from} → ${to}\n`);
  }
  if (!dryRun && (moves.length || changed.length)) {
    process.stdout.write(
      "下一步：pnpm install --frozen-lockfile（重链 @sigla/* workspace）→ pnpm brand:guard → 重跑生成物（i18n extract / 数据字典）。\n",
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
