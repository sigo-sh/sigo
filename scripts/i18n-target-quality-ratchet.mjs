// i18n-target-quality-ratchet.mjs — `i18n-target-quality.mjs --ratchet / --update-baseline` 的比对与落盘。
//
// SIG-164 欠账清完前的过渡闸：全量闸红项按 (locale, 类别) 计数，与入库 baseline
// （`scripts/i18n-target-quality-baseline.json`）比，任一格变多即红——欠账只许降不许升。
// 计数比不出「哪几条是新增」，所以红时列出该格明细（含存量）供定位。
// 欠账清零后全量闸挪进 CI fixtures 的 EXTRA，本文件、baseline 与 `:ratchet` 脚本一并删除。
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** baseline 与当前计数逐格比：返回变多的格与变少的格。缺格按 0。 */
export function diffAgainstBaseline(baseline, tally) {
  const cells = new Set();
  for (const table of [baseline, tally]) {
    for (const [locale, kinds] of Object.entries(table)) {
      for (const kind of Object.keys(kinds)) cells.add(`${locale}\u0000${kind}`);
    }
  }
  const grown = [];
  const shrunk = [];
  for (const cell of [...cells].sort()) {
    const [locale, kind] = cell.split("\u0000");
    const allowed = baseline[locale]?.[kind] ?? 0;
    const actual = tally[locale]?.[kind] ?? 0;
    if (actual > allowed) grown.push({ locale, kind, allowed, actual });
    else if (actual < allowed) shrunk.push({ locale, kind, allowed, actual });
  }
  return { grown, shrunk };
}

/** 当前计数按 locale、类别排序，作为新 baseline（键序稳定，diff 好读）。 */
export function sortedTally(tally) {
  const sortByKey = (entries) => entries.sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(
    sortByKey(Object.entries(tally)).map(([locale, kinds]) => [
      locale,
      Object.fromEntries(sortByKey(Object.entries(kinds))),
    ]),
  );
}

/**
 * 跑棘轮并退出进程。`update` 为真时把 baseline 收紧到当前计数（有格变多则拒写）。
 * 缺 baseline 文件按全 0 比（fail-closed），也不凭空新建，免得把整份欠账洗白。
 */
export async function runRatchet({ root, baselinePath, failures, tally, update }) {
  let baseline = {};
  try {
    baseline = JSON.parse(await readFile(baselinePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const { grown, shrunk } = diffAgainstBaseline(baseline, tally);
  const rel = path.relative(root, baselinePath);

  if (grown.length > 0) {
    console.error(`\n✗ i18n 译文欠账比 baseline（${rel}）多了——欠账只许降不许升（SIG-164）：`);
    for (const { locale, kind, allowed, actual } of grown) {
      console.error(`  ${locale} ${kind}: ${allowed} → ${actual}（+${actual - allowed}）`);
      const lines = failures.filter((f) => f.locale === locale && f.kind === kind);
      for (const { message } of lines.slice(0, 20)) console.error(`    ${message}`);
      if (lines.length > 20) {
        console.error(
          `    …共 ${lines.length} 条；全量用 \`pnpm i18n:target-quality ${locale}\` 看`,
        );
      }
    }
    console.error(
      "\n修法：给新加 / 改过的文案补齐这些 locale 的译文（AI 初稿 + glossary，状态仍是 draft，" +
        "见 docs/localization/README.md）。不要手改 baseline 抬高上限；--update-baseline 也只会收紧。",
    );
    process.exit(1);
  }

  if (update) {
    await writeFile(baselinePath, `${JSON.stringify(sortedTally(tally), null, 2)}\n`);
    process.stdout.write(
      `✓ baseline 已收紧：${rel}（${failures.length} 项，${shrunk.length} 格下降）\n`,
    );
    process.exit(0);
  }

  if (shrunk.length > 0) {
    const rows = shrunk.map(
      ({ locale, kind, allowed, actual }) => `  ${locale} ${kind}: ${allowed} → ${actual}`,
    );
    process.stdout.write(
      `· 有 ${shrunk.length} 格低于 baseline，可跑 \`pnpm i18n:target-quality:update-baseline\` 收紧：\n${rows.join("\n")}\n`,
    );
  }
  process.stdout.write(
    `✓ i18n target-quality 棘轮：${failures.length} 项存量欠账未超 baseline（全清后挪回全量闸，SIG-164）\n`,
  );
  process.exit(0);
}
