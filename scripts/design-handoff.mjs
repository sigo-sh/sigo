#!/usr/bin/env node
/**
 * 设计稿交接：从 design/canvas.lock.json 生成票面「设计稿」段（canvas / version / artboard + sha256 四元组，
 * docs/agents/issue-tracker.md「设计稿交接与读取」），可直接回写票正文。
 *
 * 用法：
 *   node scripts/design-handoff.mjs SIG-123 'web-bot-*' mobile-bot-chat.dc.html          打印段落
 *   node scripts/design-handoff.mjs SIG-123 'web-bot-*' --write --screenshot shot.png    回写 Multica 票正文（替换已有「## 设计稿」段）+ 上传截图
 *   node scripts/design-handoff.mjs SIGLA-123 'web-bot-*' --write                         在途 Linear 流水线（SIG-14 前）回写 Linear 票
 *
 * 票号前缀决定后端：`SIG-` → Multica，`SIGLA-` → Linear（只给 SIGLA-2438 / 2479 / 2499 在途流水线用，不支持截图）。
 * 模式按 artboard 文件名匹配（`*` 通配，可省 `project/` 前缀与 `.dc.html` 后缀）。先跑 design-pull 并提交，
 * 再交接：段落取的是当前检出的 lock。
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { multicaJson, multicaRun, trackerOf } from "./multica-cli.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CANVAS_URL = "https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X";
const HEADING = "## 设计稿";
const USAGE =
  "用法：node scripts/design-handoff.mjs <SIG-<n>|SIGLA-<n>> <artboard 模式…> [--write] [--screenshot <png>]…";

/** 解析命令行；`--screenshot` 可重复，路径按调用者所在目录（pnpm 的 INIT_CWD）解析成绝对路径 */
export function parseArgs(argv, cwd = process.cwd()) {
  const rest = [];
  const screenshots = [];
  let write = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--write") write = true;
    else if (arg === "--screenshot") {
      const value = argv[(i += 1)];
      if (!value) throw new Error("--screenshot 缺少路径");
      screenshots.push(path.resolve(cwd, value));
    } else rest.push(arg);
  }
  const [issue, ...patterns] = rest;
  const tracker = trackerOf(issue);
  if (!tracker || patterns.length === 0) throw new Error(USAGE);
  if (tracker === "linear" && screenshots.length > 0) {
    throw new Error("Linear 存档票不支持 --screenshot（截图回写只走 Multica）");
  }
  const spaced = screenshots.find((file) => /\s/.test(file));
  if (spaced) throw new Error(`截图路径不能含空白（markdown 图片链接会断）：${spaced}`);
  return { issue, tracker, patterns, write, screenshots };
}

/** 按模式从 lock 挑 artboard，生成「## 设计稿」段；截图以本地路径内嵌，回写时由 multica 改写成上传后的附件链接 */
export function buildSection(lock, patterns, screenshots = []) {
  const toRegex = (pattern) => {
    const bare = pattern.replace(/^project\//, "").replace(/\.dc\.html$/, "");
    const body = bare.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*");
    return new RegExp(`^project/${body}\\.dc\\.html$`);
  };
  const matchers = patterns.map(toRegex);
  const artboards = Object.keys(lock.files)
    .filter((file) => matchers.some((re) => re.test(file)))
    .sort();
  const unmatched = patterns.filter((_, i) => !artboards.some((file) => matchers[i].test(file)));
  if (unmatched.length > 0) {
    throw new Error(`这些模式在 lock 里没有命中：${unmatched.join("、")}（先 design-pull？）`);
  }
  const text = [
    HEADING,
    "",
    `- canvas：${CANVAS_URL}`,
    `- version：${lock.version}`,
    ...artboards.map((file) => `- artboard：${file} · sha256：\`${lock.files[file]}\``),
    ...screenshots.map((file) => `- 截图：![${path.basename(file)}](${file})`),
    "",
  ].join("\n");
  return { text, artboards };
}

/** 已有「## 设计稿」段（到下一个二级标题或文末）整段替换，否则追加到文末；段外正文逐字不变 */
export function replaceSection(description, section) {
  // 标题须在行首（不吃「### 设计稿」）
  const existing = new RegExp(`(?<![^\\n])${HEADING}\\n[\\s\\S]*?(?=\\n## |$)`);
  // 段尾空白（与下一段之间的空行 / 文末换行）属于段外排版，原样保留
  if (existing.test(description)) {
    return description.replace(existing, (match) => section.trimEnd() + /\s*$/.exec(match)[0]);
  }
  return description.trim() === "" ? section : `${description.trimEnd()}\n\n${section}`;
}

function writeBack({ issue, tracker, screenshots }, section) {
  const run = (bin, ...cmd) => execFileSync(bin, cmd, { encoding: "utf8", cwd: REPO_ROOT });
  // 先读最新正文再写：两家 CLI 都只有整篇替换，没有原子 patch
  const description =
    tracker === "multica"
      ? (multicaJson(["issue", "get", issue], { cwd: REPO_ROOT }).description ?? "")
      : (JSON.parse(run("linear", "issue", "view", issue, "--json")).description ?? "");
  const dir = mkdtempSync(path.join(tmpdir(), "design-handoff-"));
  try {
    const file = path.join(dir, "description.md");
    writeFileSync(file, replaceSection(description, section));
    if (tracker === "linear") {
      run("linear", "issue", "update", issue, "--description-file", file);
      return;
    }
    // 正文里已引用同一路径 ⇒ multica 上传附件后原地改写成附件链接，不另追加到文末
    multicaRun(
      [
        "issue",
        "update",
        issue,
        "--description-file",
        file,
        ...screenshots.flatMap((shot) => ["--attachment", shot]),
        "--allow-external-file",
        "--no-start",
      ],
      { cwd: REPO_ROOT },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runSelfTest() {
  const lock = {
    version: "1794559957-6e94",
    files: {
      "project/web-bot-chat.dc.html": "aaa",
      "project/mobile-bot-chat.dc.html": "bbb",
      "project/web-trade.dc.html": "ccc",
    },
  };

  // 段落生成：模式可省前缀 / 后缀，artboard 排序，四元组齐全
  const { text, artboards } = buildSection(lock, ["*-bot-chat"]);
  assert.deepEqual(artboards, ["project/mobile-bot-chat.dc.html", "project/web-bot-chat.dc.html"]);
  assert.equal(
    text,
    [
      "## 设计稿",
      "",
      "- canvas：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X",
      "- version：1794559957-6e94",
      "- artboard：project/mobile-bot-chat.dc.html · sha256：`bbb`",
      "- artboard：project/web-bot-chat.dc.html · sha256：`aaa`",
      "",
    ].join("\n"),
  );
  assert.throws(() => buildSection(lock, ["web-nope"]), /web-nope/);

  // 截图内嵌为本地路径图片链接
  const withShot = buildSection(lock, ["project/web-trade.dc.html"], ["/tmp/a/shot.png"]).text;
  assert.match(withShot, /\n- 截图：!\[shot\.png\]\(\/tmp\/a\/shot\.png\)\n/);

  // 替换：已有段落整段换掉（含旧截图），前后正文逐字不变
  const before = "## What to build\n\n做点事\n\n";
  const after = "\n## Acceptance criteria\n\n- [ ] AC $& 1\n";
  const old = "## 设计稿\n\n- version：old\n- 截图：![x](https://old/x.png)\n";
  const replaced = replaceSection(before + old + after, "## 设计稿\n\n- version：new\n");
  assert.equal(replaced, `${before}## 设计稿\n\n- version：new\n${after}`);
  // 段落在文末
  assert.equal(
    replaceSection(`${before}${old}`, "## 设计稿\n\n- v：2\n"),
    `${before}## 设计稿\n\n- v：2\n`,
  );
  // 段内三级标题随段整体替换
  assert.equal(
    replaceSection(`## 设计稿\n\n- a\n\n### 备注\n\n旧\n${after}`, "## 设计稿\n\n- b\n"),
    `## 设计稿\n\n- b\n${after}`,
  );
  // 不误伤「## 设计稿交接」这类同前缀标题，也不误伤「### 设计稿」三级标题
  const lookalike = "## 设计稿交接\n\n别动\n\n### 设计稿\n\n也别动\n";
  assert.equal(
    replaceSection(lookalike, "## 设计稿\n\n- v\n"),
    `${lookalike.trimEnd()}\n\n## 设计稿\n\n- v\n`,
  );
  // 无段落：追加到文末；空正文：只有本段
  assert.equal(replaceSection("正文\n\n", "## 设计稿\n"), "正文\n\n## 设计稿\n");
  assert.equal(replaceSection("", "## 设计稿\n"), "## 设计稿\n");

  // 参数：前缀定后端，截图按调用目录解析为绝对路径
  assert.deepEqual(parseArgs(["SIG-12", "web-*", "--screenshot", "s.png", "--write"], "/w"), {
    issue: "SIG-12",
    tracker: "multica",
    patterns: ["web-*"],
    write: true,
    screenshots: ["/w/s.png"],
  });
  assert.equal(parseArgs(["SIGLA-2497", "web-*"], "/w").tracker, "linear");
  assert.throws(() => parseArgs(["SIGLA-1", "web-*", "--screenshot", "a.png"], "/w"), /Linear/);
  assert.throws(() => parseArgs(["#12", "web-*"], "/w"), /用法/);
  assert.throws(() => parseArgs(["SIG-12"], "/w"), /用法/);
  assert.throws(() => parseArgs(["SIG-12", "w", "--screenshot", "a b.png"], "/w"), /空白/);
  console.log("✓ design-handoff self-test 通过");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && process.argv.includes("--self-test")) {
  runSelfTest();
} else if (isMain) {
  let options;
  let section;
  try {
    options = parseArgs(process.argv.slice(2), process.env.INIT_CWD ?? process.cwd());
    const lock = JSON.parse(readFileSync(path.join(REPO_ROOT, "design/canvas.lock.json"), "utf8"));
    section = buildSection(lock, options.patterns, options.screenshots);
  } catch (error) {
    console.error(error.message);
    process.exit(error.message === USAGE ? 2 : 1);
  }
  if (!options.write) {
    process.stdout.write(section.text);
    process.exit(0);
  }
  writeBack(options, section.text);
  console.log(
    `${options.issue}：已钉 ${section.artboards.length} 张 artboard、${options.screenshots.length} 张截图`,
  );
}
