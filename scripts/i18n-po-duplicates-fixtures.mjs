#!/usr/bin/env node
// i18n-po-duplicates 第二段（ADR-0332 §3 短 msgid 缺 context）的红绿环。
import { findAmbiguousShortMsgids } from "./i18n-po-duplicates.mjs";

const entry = (refs, msgid, context) =>
  [
    ...refs.map((ref) => `#: ${ref}`),
    ...(context ? [`msgctxt "${context}"`] : []),
    `msgid "${msgid}"`,
    'msgstr ""',
    "",
  ].join("\n");

const cases = [
  [
    "两壳不同功能面共用、无 context → 红",
    entry(["apps/web/src/pages/trade/A.tsx:1", "apps/mobile/src/screens/bot/B.tsx:2"], "Close"),
    ["Close"],
  ],
  [
    "带 context → 绿",
    entry(
      ["apps/web/src/pages/trade/A.tsx:1", "apps/mobile/src/screens/bot/B.tsx:2"],
      "Close",
      "dialog-action",
    ),
    [],
  ],
  [
    "两壳同名功能面（pages/trade ↔ screens/trade）→ 绿",
    entry(["apps/web/src/pages/trade/A.tsx:1", "apps/mobile/src/screens/trade/B.tsx:2"], "Close"),
    [],
  ],
  [
    "超过 2 个词 → 绿",
    entry(
      ["apps/web/src/pages/trade/A.tsx:1", "apps/mobile/src/screens/bot/B.tsx:2"],
      "Close this dialog",
    ),
    [],
  ],
  [
    "只在一个壳 → 绿",
    entry(["apps/web/src/pages/trade/A.tsx:1", "apps/web/src/pages/bot/B.tsx:2"], "Close"),
    [],
  ],
  ["只在 contexts/ 共享源 → 绿", entry(["contexts/bot/src/x.ts:1"], "Close"), []],
];

let failed = 0;
for (const [name, text, expected] of cases) {
  const actual = findAmbiguousShortMsgids(`msgid ""\nmsgstr ""\n\n${text}`);
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  process.stdout.write(
    `${ok ? "✓" : "✗"} ${name}${ok ? "" : `：期望 ${JSON.stringify(expected)}，实得 ${JSON.stringify(actual)}`}\n`,
  );
}
if (failed > 0) process.exit(1);
process.stdout.write("✓ i18n-po-duplicates 自检全部通过\n");
