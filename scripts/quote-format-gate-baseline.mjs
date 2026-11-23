#!/usr/bin/env node
// quote-format-gate-baseline.mjs — 金额舍位手搓闸的 baseline **双向棘轮**（SIGLA-735 / ADR-0132 决策 5）。
//
// 闸落地时全仓约 300 处存量，迁移分在 SIGLA-736~740 五张票里摊。baseline 冻结存量让闸能**立刻**上
// error（新 callsite 再也长不出来），代价是多了一份「欠债清单」——清单必须只减不增，否则它会从
// 「待还的债」退化成「合法的例外」，闸就白上了。
//
// 本探针是那条约束的机器化，形态照 scripts/arch-context-layer-root.mjs 的双向棘轮：
//   - 新增文件 / 某文件某形态条数变多 → 红（有人往 baseline 里加行，或改了代码却没被闸咬到）
//   - 存量被修掉了但 baseline 没跟着缩 → 也红（旧额度留着会吞掉未来的新增，是**假绿**）
//
// 「当前状态」怎么来：规则本身会按 baseline 静默豁免存量，直接 lint 拿到的是**被 baseline 遮住的**
// 结果，拿它对账等于自证。故本脚本用 `QUOTE_FORMAT_GATE_BASELINE=off` 让规则报出全部命中。
//
// 为什么自带 baseline：全仓 ESLint 闸（`pnpm lint:repo`）不设 baseline 档位——存量清零的规则一律 error；
// 本规则存量非零，只能由规则自己按清单豁免。
//
// 用法：
//   node scripts/quote-format-gate-baseline.mjs            // check（CI gates）
//   node scripts/quote-format-gate-baseline.mjs --update    // 迁移掉存量后同批更新
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import tsParser from "@typescript-eslint/parser";
import { ESLint } from "eslint";

import {
  fingerprintFromMessage,
  globToRegExp,
  QUOTE_FORMAT_GATE_BASELINE_PATH,
  quoteFormatGate,
} from "@sigla/eslint-rules/quote-format-gate";

import { NON_UI_IGNORES, QUOTE_FORMAT_GATE_FILES } from "../eslint.config.mjs";
import { expandBraces } from "./arch-glob-coverage.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RULE_NAMES = ["no-manual-quote-rounding", "no-bare-rounding-mode", "no-raw-number-grouping"];

/**
 * 罩面内的**已跟踪**文件清单。
 *
 * 用 `git ls-files` 而不是让 ESLint 自己遍历目录：已跟踪文件天然排除 dist / node_modules / .expo
 * 这些产物目录，不必在这里复刻一份 eslint.config.mjs 的全局 ignores（复刻 = 第二个漂移源）。
 */
function gateFiles() {
  const ignoreMatchers = NON_UI_IGNORES.flatMap(expandBraces).map(globToRegExp);
  const files = new Set();
  for (const glob of QUOTE_FORMAT_GATE_FILES.flatMap(expandBraces)) {
    const out = execFileSync("git", ["ls-files", "--", `:(glob)${glob}`], {
      cwd: ROOT,
      encoding: "utf8",
    });
    for (const file of out.split("\n").filter(Boolean)) {
      if (ignoreMatchers.some((re) => re.test(file))) continue;
      files.add(file);
    }
  }
  return [...files].sort();
}

/**
 * 只装这两条规则跑一遍，**不加载仓库 config**（`overrideConfigFile: true`）。
 *
 * 理由是可信度不是速度：全量 config 带 type-aware，跑全仓要分钟级且吃内存，一旦 OOM 被杀，
 * 「当前状态」就会少算几条，棘轮反手把这次少算写进 baseline（= 悄悄放宽）。
 * 罩面常量直接 import 自 eslint.config.mjs，与 `pnpm lint` 同一份事实源。
 */
function createLinter() {
  return new ESLint({
    cwd: ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
          parser: tsParser,
          parserOptions: { ecmaFeatures: { jsx: true }, sourceType: "module" },
        },
      },
      {
        files: QUOTE_FORMAT_GATE_FILES,
        ignores: NON_UI_IGNORES,
        plugins: { "quote-format-gate": quoteFormatGate },
        rules: Object.fromEntries(RULE_NAMES.map((name) => [`quote-format-gate/${name}`, "error"])),
      },
    ],
  });
}

/** 扫出当前全部命中：`{ "<相对路径>": { "<规则名>::<指纹>": <条数> } }`。 */
async function scan() {
  const files = gateFiles();
  if (files.length === 0) throw new Error("罩面内已跟踪文件为 0——闸的 glob 已失活");
  const results = await createLinter().lintFiles(files.map((file) => path.join(ROOT, file)));
  const current = {};
  for (const result of results) {
    const rel = path.relative(ROOT, result.filePath).split(path.sep).join("/");
    for (const message of result.messages) {
      if (message.fatal || !message.ruleId?.startsWith("quote-format-gate/")) continue;
      const ruleName = message.ruleId.slice("quote-format-gate/".length);
      const fingerprint = fingerprintFromMessage(ruleName, message.message);
      // fail-closed：反解不出指纹（多半是报错文案改了、正则没跟上）宁可炸掉也不产出残缺 baseline。
      if (fingerprint === null) {
        throw new Error(
          `无法从报错文案反解指纹（${rel}:${message.line}，规则 ${ruleName}）：\n  ${message.message.slice(0, 160)}\n` +
            "  改了 quote-format-gate.mjs 的 message 模板？同文件里的 FINGERPRINT_PATTERNS 要跟着改。",
        );
      }
      const key = `${ruleName}::${fingerprint}`;
      current[rel] ??= {};
      current[rel][key] = (current[rel][key] ?? 0) + 1;
    }
  }
  return sortDeep(current);
}

function sortDeep(violations) {
  const out = {};
  for (const file of Object.keys(violations).sort()) {
    out[file] = Object.fromEntries(
      Object.keys(violations[file])
        .sort()
        .map((k) => [k, violations[file][k]]),
    );
  }
  return out;
}

function total(violations) {
  return Object.values(violations)
    .flatMap((byKey) => Object.values(byKey))
    .reduce((sum, n) => sum + n, 0);
}

/** 双向对账：新增文件 / 条数变多 / 条数变少（未同步收缩）三类全部报。 */
function compareBaseline(current, baseline) {
  const added = [];
  const grew = [];
  const shrank = [];
  for (const file of new Set([...Object.keys(baseline), ...Object.keys(current)]).values()) {
    const before = baseline[file] ?? {};
    const after = current[file] ?? {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]).values()) {
      const b = before[key] ?? 0;
      const c = after[key] ?? 0;
      if (b === c) continue;
      if (b === 0) added.push({ file, key, count: c });
      else if (c > b) grew.push({ file, key, from: b, to: c });
      else shrank.push({ file, key, from: b, to: c });
    }
  }
  return { added, grew, shrank };
}

/**
 * 对账逻辑自测（照 scripts/arch-context-layer-root.mjs 的 --self-test）。
 *
 * 守的是**棘轮本身**：`compareBaseline` 要是某天被改成只看新增，「修掉了但没收缩额度」这一侧
 * 会静默消失——那正是假绿的入口（旧额度留着，将来新增的违规被它吞掉，闸看着绿实际已漏）。
 * 不跑 ESLint，毫秒级。
 */
function runSelfTest() {
  const file = "apps/web/src/pages/x.tsx";
  const key = "no-manual-quote-rounding::toFixed(2)";
  const frozen = { [file]: { [key]: 3 } };
  const same = compareBaseline({ [file]: { [key]: 3 } }, frozen);
  const grew = compareBaseline({ [file]: { [key]: 4 } }, frozen);
  const shrank = compareBaseline({ [file]: { [key]: 2 } }, frozen);
  const fixed = compareBaseline({}, frozen);
  const addedFile = compareBaseline({ "apps/web/src/pages/y.tsx": { [key]: 1 } }, frozen);
  const addedShape = compareBaseline(
    { [file]: { [key]: 3, "no-bare-rounding-mode::ROUND_FLOOR": 1 } },
    frozen,
  );
  if (
    same.added.length ||
    same.grew.length ||
    same.shrank.length ||
    grew.grew.length !== 1 ||
    shrank.shrank.length !== 1 ||
    fixed.shrank.length !== 1 ||
    // 整个文件被清空：只该报「该收缩额度」，不该同时报成新增
    fixed.added.length !== 0 ||
    // 新文件 / 同文件新形态都算新增，且不牵连原有额度
    addedFile.added.length !== 1 ||
    addedFile.shrank.length !== 1 ||
    addedShape.added.length !== 1 ||
    addedShape.grew.length !== 0
  ) {
    throw new Error("baseline 棘轮对账判定错误");
  }
  process.stdout.write(
    "✓ 金额舍位闸 baseline 棘轮自测：持平放行 / 增长 / 收缩 / 新增 四类判定均命中\n",
  );
}

function readBaseline() {
  if (!fs.existsSync(QUOTE_FORMAT_GATE_BASELINE_PATH)) return null;
  // 与规则内的 loadBaseline 刻意不同调：那边缺失/损坏要**吞成空集**（lint 不能崩），
  // 这边是闸本体，读不动就该红。
  return JSON.parse(fs.readFileSync(QUOTE_FORMAT_GATE_BASELINE_PATH, "utf8")).violations ?? {};
}

const BASELINE_REL = path.relative(ROOT, QUOTE_FORMAT_GATE_BASELINE_PATH).split(path.sep).join("/");

/** 基线对照 ref：默认主干。PR 分支上的 baseline 只准比它**更短**。 */
const BASE_REF = process.env.QUOTE_GATE_BASE_REF ?? "origin/main";

/**
 * 取 `<ref>` 上那份 baseline；该 ref 上还没有这个文件时返回 null（= 本闸首次落地那一批）。
 *
 * 🔑 **这是「只减不增」真正的牙**。只对账「当前代码 vs 当前 baseline」是拦不住的：
 * 加一处 `toFixed(2)`、再把 baseline 里那条额度从 3 改成 4，两边又一致了，闸当场变绿。
 * 只有跟主干上的那份比，才看得出「清单变长了」。
 *
 * ref 解析不了直接抛（fail-closed）：悄悄跳过这条对账 = 悄悄把上面那个绕法放行。
 */
function baselineAtRef(ref) {
  const resolved = spawnSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (resolved.status !== 0) {
    throw new Error(
      `对照 ref 解析不了：${ref}\n` +
        "  浅克隆里跑 CI？先 git fetch --no-tags --depth=1 origin main。\n" +
        "  换别的对照点用 QUOTE_GATE_BASE_REF=<ref>。",
    );
  }
  const shown = spawnSync("git", ["show", `${ref}:${BASELINE_REL}`], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (shown.status !== 0) return null;
  return JSON.parse(shown.stdout).violations ?? {};
}

async function main() {
  // 对账逻辑自测不跑 lint，故先于 env 门槛处理。
  if (process.argv.includes("--self-test")) {
    runSelfTest();
    return;
  }

  // 规则必须处于「报全部命中」模式，否则扫出来的是被 baseline 遮住的结果（棘轮自证）。
  if (process.env.QUOTE_FORMAT_GATE_BASELINE !== "off") {
    console.error(
      "本脚本必须带 QUOTE_FORMAT_GATE_BASELINE=off 启动（否则规则会用 baseline 遮住存量，棘轮变成自证）。\n" +
        "走 pnpm quote-gate:baseline / pnpm quote-gate:baseline:update，两个 script 已带好 env。",
    );
    process.exit(2);
  }

  const current = await scan();
  const currentTotal = total(current);

  if (process.argv.includes("--update")) {
    const payload = {
      // 生成时间只作人读线索，不参与对账（对账只看 violations）。
      generatedAt: new Date().toISOString(),
      totalViolations: currentTotal,
      violations: current,
    };
    fs.writeFileSync(QUOTE_FORMAT_GATE_BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`);
    process.stdout.write(
      `✓ 金额舍位闸 baseline 已更新：${currentTotal} 处存量，${Object.keys(current).length} 个文件\n`,
    );
    return;
  }

  const baseline = readBaseline();
  if (baseline === null) {
    console.error(
      `baseline 不存在：${path.relative(ROOT, QUOTE_FORMAT_GATE_BASELINE_PATH)}\n` +
        "先跑 pnpm quote-gate:baseline:update 生成首次快照。",
    );
    process.exit(1);
  }

  const diff = compareBaseline(current, baseline);
  if (diff.added.length || diff.grew.length || diff.shrank.length) {
    const lines = [];
    for (const e of diff.added) lines.push(`${e.file} · ${e.key}：baseline 外新增 ${e.count} 处`);
    for (const e of diff.grew)
      lines.push(`${e.file} · ${e.key}：${e.from} → ${e.to}，存量只准减不准增`);
    for (const e of diff.shrank)
      lines.push(`${e.file} · ${e.key}：${e.from} → ${e.to}，已修掉的额度请同批从 baseline 收缩`);
    console.error(`金额舍位闸 baseline 审计失败：\n${lines.map((l) => `- ${l}`).join("\n")}`);
    console.error(
      [
        "",
        "规则：baseline 冻的是 ADR-0132 落地那天的存量，**只减不增**。",
        "新增（+ / 增长）→ 不该往清单里加债：改走 @sigla/shared-kernel 的四门 / formatPercent，",
        "  或写带理由的 // eslint-disable-next-line（本仓 require-description 已强制带理由）。",
        "减少 → 恭喜，迁移生效了：跑 pnpm quote-gate:baseline:update 把额度同批收掉，",
        "  否则旧额度会吞掉未来的新增（闸看着绿，实际已漏）。",
        "裁定见 docs/adr/0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md 决策 5。",
      ].join("\n"),
    );
    process.exit(1);
  }

  // 第二道：清单本身相对主干只准变短。收缩（还债）放行，加行一律红。
  const base = baselineAtRef(BASE_REF);
  if (base !== null) {
    const growth = compareBaseline(baseline, base);
    if (growth.added.length || growth.grew.length) {
      const lines = [];
      for (const e of growth.added) lines.push(`${e.file} · ${e.key}：清单里新增 ${e.count} 处`);
      for (const e of growth.grew)
        lines.push(`${e.file} · ${e.key}：${e.from} → ${e.to}，额度被调大`);
      console.error(
        `金额舍位闸 baseline 相对 ${BASE_REF} 变长了：\n${lines.map((l) => `- ${l}`).join("\n")}`,
      );
      console.error(
        [
          "",
          "baseline 是**待还的债**，不是合法的例外清单——只准减不准增（ADR-0132 决策 5）。",
          "往里加行 = 给自己发一张永久豁免票，闸就白上了：正确做法是改走",
          "@sigla/shared-kernel 的四门 / formatPercent，或写带理由的 // eslint-disable-next-line。",
        ].join("\n"),
      );
      process.exit(1);
    }
  }

  process.stdout.write(
    `✓ 金额舍位闸 baseline：冻结 ${total(baseline)} 处存量（${Object.keys(baseline).length} 个文件），` +
      `与代码一致，且相对 ${BASE_REF} ${base === null ? "首次落地" : "未变长"}\n`,
  );
}

await main();
