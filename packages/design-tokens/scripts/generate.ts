import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { boardShapeNames, renderBoardStylesheets } from "../src/board.ts";
import { DEPRECATED_WEB_TOKENS, RETAINED_TOKENS, tokenCatalog } from "../src/catalog.ts";
import {
  boardName,
  checkBoardRedefinitions,
  checkBoardReferences,
  checkContrast,
  checkDanglingTokens,
  checkDeprecatedReferences,
  checkModeSlots,
  checkShellReferences,
  classifyBoardReferences,
  countBoardRedefinitions,
  currentDeprecatedReferences,
  parseRedefinitionBaseline,
  type RedefinitionBaseline,
  shrinkRedefinitionBaseline,
  type SourceFile,
  type TokenIssue,
} from "../src/checks.ts";
import { renderWebThemeCss } from "../src/css.ts";
import { renderDtcgJson } from "../src/dtcg.ts";
import { renderMobileThemeArtifacts } from "../src/mobile.ts";
import { renderTokenReference } from "../src/reference.ts";
import { COLOR_TOKENS } from "../src/semantic.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const repo = dirname(dirname(root));
const webThemeCss = renderWebThemeCss();
const targets = [
  { path: "packages/design-tokens/src/theme.css", content: webThemeCss },
  ...renderMobileThemeArtifacts(),
  ...renderBoardStylesheets(),
  { path: "docs/design-system/tokens.md", content: renderTokenReference() },
  { path: "docs/design-system/tokens.dtcg.json", content: renderDtcgJson() },
];

/** 按 git pathspec 读取工作区：包含未忽略的新文件，跳过尚未暂存删除的文件。 */
function trackedFiles(pathspecs: readonly string[]): SourceFile[] {
  return execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate", "--", ...pathspecs],
    { cwd: repo, encoding: "utf8" },
  )
    .split("\n")
    .filter(Boolean)
    .filter((path) => existsSync(join(repo, path)))
    .map((path) => ({ path, content: readFileSync(join(repo, path), "utf8") }));
}

/** 生成物、测试、组件 Gallery 不算引用：它们按构造引用全部 token 或全部组件。 */
const GENERATED_OR_TEST =
  /\.generated\.|\.test\.|^packages\/design-tokens\/|\/sigo-(?:desk|ios)\.css$|^apps\/web\/src\/gallery\/|^apps\/mobile\/src\/dev\//;

/** 画板本地重定义 token 的存量基线（SIGO-129 review）：只许变少，`pnpm tokens:baseline` 收紧。 */
const REDEFINITION_BASELINE_PATH = "docs/design/token-redefinitions.baseline.json";
const REDEFINITION_BASELINE_COMMENT =
  "画板不许在本地重新定义 token 同名变量（会盖掉 sigo-desk.css / sigo-ios.css / sigo-android.css 的值）。这里记的是存量，只许变少：清掉后运行 pnpm tokens:baseline 收紧，不要手加条目。";

/** web 壳引用 Web 已废弃 token 的存量基线（SIGO-157）：只许变少，`pnpm tokens:baseline` 收紧。 */
const DEPRECATED_BASELINE_PATH = "docs/design/deprecated-token-references.baseline.json";
const DEPRECATED_BASELINE_COMMENT =
  "web / desktop 壳里引用 Web 已废弃 token（packages/design-tokens/src/catalog.ts 的 DEPRECATED_WEB_TOKENS）的存量处数，只许变少：改用替代 token 后运行 pnpm tokens:baseline 收紧，不要手加条目。";

function readCountBaseline(path: string, key: string): RedefinitionBaseline {
  let text: string;
  try {
    text = readFileSync(join(repo, path), "utf8");
  } catch {
    // 没有基线文件等于没有存量。
    return {};
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} 不是合法 JSON：${String(error)}`, { cause: error });
  }
  const read = parseRedefinitionBaseline(raw, key);
  if (!read.ok) throw new Error(`${path}：${read.problem}`);
  return read.boards;
}

const readRedefinitionBaseline = () => readCountBaseline(REDEFINITION_BASELINE_PATH, "boards");
const readDeprecatedBaseline = () => readCountBaseline(DEPRECATED_BASELINE_PATH, "files");

/** web / desktop 壳源码（含 Gallery），除生成物和测试。 */
const webShellFiles = () =>
  trackedFiles(["apps/web/src", "apps/web/index.html", "apps/desktop/src"]).filter(
    (file) => !/\.generated\.|\.test\./.test(file.path),
  );

const boardFiles = () => trackedFiles(["docs/design/*.dc.html"]);

function runChecks(): TokenIssue[] {
  const entries = tokenCatalog();
  const boards = boardFiles();
  const sources = trackedFiles([
    "apps/web/src",
    "apps/web/index.html",
    "apps/desktop/src",
    "apps/mobile/src",
    "apps/mobile/tailwind.config.js",
    "docs/design/*.dc.html",
  ]).filter((file) => !GENERATED_OR_TEST.test(file.path));
  // 壳引用检查连 Gallery 一起扫：Gallery 的类名同样会被 Tailwind 静默丢弃。
  const webShell = webShellFiles();
  const local = new Set(
    boards.flatMap((board) => classifyBoardReferences(board, entries, boardShapeNames()).local),
  );
  console.log(
    `画板 ${boards.length} 张；画板本地变量（非 token）：${[...local].sort().join("、") || "无"}`,
  );
  return [
    ...checkModeSlots(entries),
    ...checkContrast(COLOR_TOKENS),
    ...checkBoardReferences(boards, entries, boardShapeNames()),
    ...checkBoardRedefinitions(boards, entries, readRedefinitionBaseline()),
    ...checkDanglingTokens(entries, sources, RETAINED_TOKENS),
    ...checkShellReferences(webShell, webThemeCss),
    ...checkDeprecatedReferences(webShell, DEPRECATED_WEB_TOKENS, readDeprecatedBaseline()),
  ];
}

if (process.argv.includes("--baseline")) {
  const entries = tokenCatalog();
  const current = Object.fromEntries(
    boardFiles().map((board) => [boardName(board.path), countBoardRedefinitions(board, entries)]),
  );
  const boards = shrinkRedefinitionBaseline(readRedefinitionBaseline(), current);
  writeFileSync(
    join(repo, REDEFINITION_BASELINE_PATH),
    `${JSON.stringify({ $comment: REDEFINITION_BASELINE_COMMENT, boards }, null, 2)}\n`,
  );
  const total = Object.values(boards)
    .flatMap((counts) => Object.values(counts))
    .reduce((sum, count) => sum + count, 0);
  console.log(`已收紧 ${REDEFINITION_BASELINE_PATH}：剩 ${total} 处存量重定义。`);
  const files = shrinkRedefinitionBaseline(
    readDeprecatedBaseline(),
    currentDeprecatedReferences(webShellFiles(), DEPRECATED_WEB_TOKENS),
  );
  writeFileSync(
    join(repo, DEPRECATED_BASELINE_PATH),
    `${JSON.stringify({ $comment: DEPRECATED_BASELINE_COMMENT, files }, null, 2)}\n`,
  );
  const remaining = Object.values(files)
    .flatMap((counts) => Object.values(counts))
    .reduce((sum, count) => sum + count, 0);
  console.log(`已收紧 ${DEPRECATED_BASELINE_PATH}：剩 ${remaining} 处废弃 token 引用。`);
} else if (process.argv.includes("--check")) {
  const stale: string[] = [];
  for (const target of targets) {
    let actual = "";
    try {
      actual = readFileSync(join(repo, target.path), "utf8");
    } catch {
      // 文件缺失按不同步处理。
    }
    if (actual !== target.content) stale.push(target.path);
  }
  const issues = runChecks();
  if (stale.length > 0) {
    console.error(`生成物与 token 源不同步，运行 pnpm tokens:generate：\n${stale.join("\n")}`);
  }
  if (issues.length > 0) {
    console.error(
      `token 检查失败 ${issues.length} 项：\n${issues
        .map(
          (item) =>
            `[${item.check}] ${item.token}${item.mode ? ` @${item.mode}` : ""}：${item.message}`,
        )
        .join("\n")}`,
    );
  }
  if (stale.length > 0 || issues.length > 0) process.exit(1);
  console.log(
    "生成物与 token 源同步；槽位、对比度、画板引用、画板重定义、悬空、壳引用、废弃引用检查通过。",
  );
} else {
  for (const target of targets) {
    const path = join(repo, target.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, target.content);
    console.log(`已生成 ${target.path}`);
  }
}
