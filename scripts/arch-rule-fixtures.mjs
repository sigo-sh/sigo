#!/usr/bin/env node
// arch-rule-fixtures.mjs — 目录纪律护栏的**捕获率红绿环**。
//
// 为什么需要它：本轮建 package-by-feature 护栏时，我用「先造违规、再测捕获率」验收
// （做前 0/3 被抓，做后 3/3）——这比任何「已完成」的声明都硬。但那是**一次性手工动作**，
// 做完样本就删了。日后谁改了规则、或规则因某种原因失活，没有任何东西会告诉你捕获率掉了。
//
// 这里把它固化：几个已知违规样本 + 一个合规样本（阴性对照），断言护栏对前者必红、对后者必绿。
//
// ⚠️ 与 arch-glob-coverage 的分工别混：
//   - arch-glob-coverage 守「glob 没变成空集」——规则**指着**东西
//   - 本探针守「规则真能抓人」——规则**咬得动**
// 两者都绿才叫护栏活着。glob 命中一堆文件但规则逻辑写错了，前者照样全绿。
//
// 样本必须落在真实装配层路径下（规则按路径判定）。lint 样本按虚拟路径进程内跑、不落盘
// （scripts/lib/eslint-fixture-linter.mjs）；只有区块根形态探针（arch-dir-shape.mjs 读真实目录树）
// 的样本落盘，用临时目录 + finally 清理。
// 用法：node scripts/arch-rule-fixtures.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { HEX_COLOR_SOURCES, HEX_NAMED_EXEMPTIONS } from "@sigla/eslint-rules/mobile-color";
import { serverReachableFiles } from "@sigla/eslint-rules/platform-runtime-gates";
import { WEB_TYPE_RAMP_MARKETING_DIRS } from "@sigla/eslint-rules/web-design-scale";

import { FixtureLinter, ROOT } from "./lib/eslint-fixture-linter.mjs";

// 挂在已分面的真实区块下——探针只对「有面的区块」检查根形态。
const BLOCK = path.join(ROOT, "apps/web/src/pages/prediction");
const TMP_FACE = path.join(BLOCK, "__fixture-tmp__");
const TMP_ROOT_FILE = path.join(BLOCK, "__FixtureTmpRoot.tsx");
// 自建的整块临时区块 + 区块外消费者（阴性 5 用）：要把根层堆过上限，借真实区块会被它现有文件数干扰。
const TMP_BLOCK = path.join(ROOT, "apps/web/src/pages/__fixture-block__");
const TMP_OUTSIDE = path.join(ROOT, "apps/web/src/pages/__fixture-outside__");

const COMPONENT = (name, body = "<span />") =>
  `import type { ReactElement } from "react";\n\nexport function ${name}(): ReactElement {\n  return ${body};\n}\n`;

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok, detail });
  if (!ok) failures.push(`${label} — ${detail}`);
}

const linter = new FixtureLinter();

/**
 * 造出来的 lint 样本：绝对路径 → 源码。按虚拟路径进程内 lint、不落盘
 * （scripts/lib/eslint-fixture-linter.mjs）；没登记在这里的路径按磁盘真实文件 lint。
 */
const samples = new Map();

/** 对给定文件跑 eslint，返回 Map<绝对路径, messages[]>。 */
async function lintMessagesByFile(files) {
  return linter.lint(
    files.map((file) => (samples.has(file) ? { file, code: samples.get(file) } : file)),
  );
}

/** 对给定文件跑 eslint，返回命中的 ruleId 集合（跨文件合并）。 */
async function lintRuleIds(files) {
  const ids = new Set();
  for (const messages of (await lintMessagesByFile(files)).values()) {
    for (const m of messages) if (m.ruleId) ids.add(m.ruleId);
  }
  return ids;
}

/** 跑区块根形态探针，返回 { red, mentions }。 */
function probe(expectFile) {
  try {
    execFileSync("node", ["scripts/arch-dir-shape.mjs"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { red: false, mentions: false };
  } catch (e) {
    const text = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    return { red: true, mentions: text.includes(expectFile) };
  }
}

try {
  fs.mkdirSync(TMP_FACE, { recursive: true });

  // ── 阳性 1：类型桶目录 ────────────────────────────────────────────────
  const bucketFile = path.join(TMP_FACE, "components", "Probe.tsx");
  samples.set(bucketFile, COMPONENT("Probe"));
  record(
    "类型桶目录 components/ 必须报错",
    (await lintRuleIds([bucketFile])).has("package-by-feature/no-type-bucket-dir"),
    "no-type-bucket-dir 未触发",
  );

  // ── 阳性 2：兄弟面互引（__fixture-tmp__ → detail）────────────────────
  const siblingFile = path.join(TMP_FACE, "SiblingProbe.tsx");
  samples.set(
    siblingFile,
    `import type { ReactElement } from "react";\n\nimport { formatDelta } from "../detail/predictionDetailViewModel";\n\nexport function SiblingProbe(): ReactElement {\n  return <span>{formatDelta(null)?.text ?? "-"}</span>;\n}\n`,
  );
  record(
    "兄弟面互引必须报错",
    (await lintRuleIds([siblingFile])).has("package-by-feature/no-sibling-face-import"),
    "no-sibling-face-import 未触发",
  );

  // ── 阴性对照：合规文件必须零命中 ────────────────────────────────────
  // 引祖先（区块根的真跨面共享件）是合法的——这一条防「规则过宽把合法写法也咬了」。
  const cleanFile = path.join(TMP_FACE, "CleanProbe.tsx");
  samples.set(
    cleanFile,
    `import type { ReactElement } from "react";\n\nimport { PredThumb } from "../PredThumb";\n\nexport function CleanProbe(): ReactElement {\n  return <PredThumb imageUrl={null} title="x" />;\n}\n`,
  );
  const cleanIds = [...(await lintRuleIds([cleanFile]))].filter((id) =>
    id.startsWith("package-by-feature/"),
  );
  record("合规文件（引祖先）必须零命中", cleanIds.length === 0, `误报了：${cleanIds.join(", ")}`);

  // ── 阳性 3：区块根单面件（探针，非 lint）────────────────────────────
  fs.writeFileSync(TMP_ROOT_FILE, COMPONENT("FixtureTmpRoot"));
  fs.writeFileSync(
    path.join(TMP_FACE, "ConsumerProbe.tsx"),
    `import type { ReactElement } from "react";\n\nimport { FixtureTmpRoot } from "../__FixtureTmpRoot";\n\nexport function ConsumerProbe(): ReactElement {\n  return <FixtureTmpRoot />;\n}\n`,
  );
  const r = probe("__FixtureTmpRoot.tsx");
  record(
    "区块根单面件必须被探针抓住",
    r.red && r.mentions,
    r.red ? "红了但没点名该文件" : "探针没红",
  );
  fs.rmSync(TMP_ROOT_FILE, { force: true });

  // ── 阳性 4：单层欠结构化（封「新区块出生即平铺」那个决口）──────────
  // 实测过：加阈值前这个决口是 11 文件 0 拦截，纯平铺的新区块能一路长到 53。
  const flatDir = path.join(TMP_FACE, "flat");
  fs.mkdirSync(flatDir, { recursive: true });
  for (let i = 1; i <= 25; i++) {
    fs.writeFileSync(path.join(flatDir, `W${i}.tsx`), COMPONENT(`W${i}`));
  }
  const flat = probe("__fixture-tmp__/flat");
  record(
    "单层堆 25 个文件必须被探针抓住",
    flat.red && flat.mentions,
    flat.red ? "红了但没点名该目录" : "探针没红",
  );
  fs.rmSync(flatDir, { recursive: true, force: true });

  // ── 阴性 5：跨面共享件同时被区块外引用，仍享单层豁免（SIG-20）────────
  // 真案：trade/useWriteReceiptPresenter 被 4 个面 + explore/earn 消费，曾被当「区块外入口件」
  // 先行跳过、丢了跨面豁免，screens/trade 计到 22 > 20 红。21 个根文件全是这种件 ⇒ 必须不点名该区块。
  const SHARED_COUNT = 21;
  const names = Array.from({ length: SHARED_COUNT }, (_, i) => `Shared${i + 1}`);
  const importAll = (prefix) =>
    names.map((n) => `import { ${n} } from "${prefix}${n}";`).join("\n");
  const consumerOfAll = (fn, prefix) =>
    `import type { ReactElement } from "react";\n\n${importAll(prefix)}\n\nexport function ${fn}(): ReactElement {\n  return <>${names.map((n) => `<${n} />`).join("")}</>;\n}\n`;
  for (const face of ["a", "b"]) fs.mkdirSync(path.join(TMP_BLOCK, face), { recursive: true });
  fs.mkdirSync(TMP_OUTSIDE, { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(TMP_BLOCK, `${n}.tsx`), COMPONENT(n));
  fs.writeFileSync(path.join(TMP_BLOCK, "a", "UseA.tsx"), consumerOfAll("UseA", "../"));
  fs.writeFileSync(path.join(TMP_BLOCK, "b", "UseB.tsx"), consumerOfAll("UseB", "../"));
  fs.writeFileSync(
    path.join(TMP_OUTSIDE, "Outside.tsx"),
    consumerOfAll("Outside", "../__fixture-block__/"),
  );
  const shared = probe("__fixture-block__");
  record(
    "跨面共享件被区块外引用仍免计单层文件数",
    !shared.mentions,
    "探针把跨面共享件计进了单层文件数（区块外入口判在跨面豁免之前？）",
  );
} finally {
  fs.rmSync(TMP_FACE, { recursive: true, force: true });
  fs.rmSync(TMP_ROOT_FILE, { force: true });
  fs.rmSync(TMP_BLOCK, { recursive: true, force: true });
  fs.rmSync(TMP_OUTSIDE, { recursive: true, force: true });
}

// ══ apps/mobile 壳级护栏的捕获率 + **块序刚性**（SIGLA-685）══════════════════
//
// 守两件事，第二件才是本节存在的理由：
//
//   ① 捕获率：ADR-0123（裸 RN Image / Animated.Image）· ADR-0124（裸 RN 列表 / flash-list 单门）
//      · ADR-0011（axios）这四道闸，在 `apps/mobile` 的**三个罩面**上都咬得动——
//      `src/**`（block 12b 加码）· `app/**`（路由桶）· 既不在 src 也不在 app 的**整包底座**
//      （block 12m 独占的那部分：`__mocks__/` · `webview-src/` · `index.js` · 根配置）。
//
//   ② **块序刚性**：`12m` 必须排在 `12b` / `12b-door` 之前。flat config 同 rule key
//      **后者整体替换前者**，12b 的禁列是 12m 的超集（多 deep-import + 交易写面两组），
//      把 12m 挪到它后面就会把那两组**静默顶掉**——lint 照跑、全绿、禁列没了。
//      此前这个不变量只靠 `eslint.config.mjs` 里的注释守，挪块顺序不会有任何机器报警。
//      下面 src 桶那两条断言（deep-import / 交易写面）就是它的机器闸：顺序一破即红。
//
// 阴性对照是**门自身** `src/ui/infra/flash-list/FlashList.ts`（真实文件，不是样本）：它是唯一准 import
// `@shopify/flash-list` 的文件，必须零 `no-restricted-imports`——`12b-door` 那块一旦写漏，
// 要么门被咬（这里红），要么它把 12b 的禁列列丢了（src 桶那两条红）。
// 触觉单门 `src/platform/haptics/haptics.ts` 同型（SIGLA-680）：`12b-haptics-door` 一旦写漏，
// 要么门被咬（这里红），要么它把 haptics 禁列顶掉（src 桶「expo-haptics 越门」红）。
const MOBILE = path.join(ROOT, "apps/mobile");
const MOBILE_TMP_DIRS = [
  path.join(MOBILE, "src/__fixture-tmp__"),
  path.join(MOBILE, "app/__fixture-tmp__"),
  path.join(MOBILE, "__fixture-tmp__"),
];
// 门自身：真实文件，只读不写。
const LIST_DOOR = path.join(MOBILE, "src/ui/infra/flash-list/FlashList.ts");
const HAPTICS_DOOR = path.join(MOBILE, "src/platform/haptics/haptics.ts");
const TRUE_SHEET_DOOR = path.join(MOBILE, "src/ui/infra/sheet/Sheet.tsx");
const KV_STORE_DOOR = path.join(MOBILE, "src/platform/storage/kvStore.ts");
const SWIFT_UI_HOST_DOOR = path.join(MOBILE, "src/ui/infra/swift-ui-host/SwiftUIHost.tsx");
const ICON_DOORS = [
  "src/ui/primitives/icon/Icon.tsx",
  "src/ui/primitives/icon/Icon.ios.tsx",
  "src/ui/foundation/iconName.ts",
].map((rel) => [rel, path.join(MOBILE, rel)]);

// 各闸的消息指纹（认 message 而不只认 ruleId：四道闸全挂在 `no-restricted-imports`
// 这**同一个** ruleId 上，只断言 ruleId 等于一条都没验到）。
const BARE_IMAGE = ["no-restricted-imports", "不留裸 RN Image"];
const ANIMATED_IMAGE = ["no-restricted-syntax", "不留 Animated.Image"];
const BARE_LIST = ["no-restricted-imports", "不留裸 FlatList"];
const FLASH_DOOR = ["no-restricted-imports", "别直接 import @shopify/flash-list"];
const HAPTICS_BAN = ["no-restricted-imports", "别直接 import expo-haptics"];
const GORHOM_RETIRED_BAN = ["no-restricted-imports", "别再 import @gorhom/bottom-sheet"];
const TRUE_SHEET_BAN = ["no-restricted-imports", "别直接 import @lodev09/react-native-true-sheet"];
const VECTOR_ICONS_BAN = ["no-restricted-imports", "别直接 import @expo/vector-icons"];
const SYMBOLS_BAN = ["no-restricted-imports", "别直接 import expo-symbols"];
const KV_STORE_BAN = ["no-restricted-imports", "别直接 import expo-sqlite/kv-store"];
const SQLITE_BAN = ["no-restricted-imports", "别直接 import expo-sqlite："];
const SWIFT_UI_HOST_BAN = ["no-restricted-imports", "别直接 import @expo/ui/swift-ui 的 Host"];
const CSS_INTEROP_ANIMATION = ["no-restricted-syntax", "不准用 NativeWind 动画 / 过渡类"];
const AXIOS = ["no-restricted-imports", "禁直接 import axios"];
const DEEP_IMPORT = ["no-restricted-imports", "禁深入其 src 内部"];
const TRADING_WRITE = ["no-restricted-imports", "ADR-0108 决策 3"];

{
  // src 桶（12m 底座 + 12b 加码）。`.tsx`，在 tsconfig include 内。
  const srcProbe = path.join(MOBILE_TMP_DIRS[0], "GateProbe.tsx");
  samples.set(
    srcProbe,
    'import axios from "axios";\n' +
      'import { Animated, FlatList, Image } from "react-native";\n' +
      'import { FlashList } from "@shopify/flash-list";\n' +
      'import * as Haptics from "expo-haptics";\n' +
      'import { BottomSheetModal } from "@gorhom/bottom-sheet";\n' +
      'import { TrueSheet } from "@lodev09/react-native-true-sheet";\n' +
      'import { Ionicons } from "@expo/vector-icons";\n' +
      'import { SymbolView } from "expo-symbols";\n' +
      'import { Storage } from "expo-sqlite/kv-store";\n' +
      'import { openDatabaseSync } from "expo-sqlite";\n' +
      'import { Host } from "@expo/ui/swift-ui";\n' +
      'import { useTradingWriteAction } from "@sigla/account";\n' +
      'import { somethingDeep } from "@sigla/perps/src/domain/probe";\n\n' +
      "export const probe = [axios, FlatList, Image, FlashList, Haptics, BottomSheetModal, TrueSheet, Ionicons, SymbolView, Storage, openDatabaseSync, Host, useTradingWriteAction, somethingDeep];\n" +
      "export const Probe = () => <Animated.Image source={{ uri: probe.length.toString() }} />;\n" +
      'export const Pulse = () => <Animated.View className="animate-pulse h-4" />;\n',
  );

  // app/** 路由桶。`.tsx`，在 tsconfig include 内。
  const appProbe = path.join(MOBILE_TMP_DIRS[1], "gate-probe.tsx");
  samples.set(
    appProbe,
    'import axios from "axios";\n' +
      'import { Animated, FlatList, Image } from "react-native";\n' +
      'import { FlashList } from "@shopify/flash-list";\n' +
      'import * as Haptics from "expo-haptics";\n' +
      'import { BottomSheetModal } from "@gorhom/bottom-sheet";\n' +
      'import { TrueSheet } from "@lodev09/react-native-true-sheet";\n' +
      'import { Ionicons } from "@expo/vector-icons";\n' +
      'import { SymbolView } from "expo-symbols";\n\n' +
      "export const probe = [axios, FlatList, Image, FlashList, Haptics, BottomSheetModal, TrueSheet, Ionicons, SymbolView];\n" +
      "export default () => <Animated.Image source={{ uri: probe.length.toString() }} />;\n" +
      'export const Pulse = () => <Animated.View className={`h-4 ${probe.length ? "transition-opacity" : ""}`} />;\n',
  );

  // 整包底座独占面：既不在 `src/` 也不在 `app/`，且是 `.js`（= `index.js` 那一档）。
  // 刻意用 `.js`：代表 `index.js` 那一档。
  const rootProbe = path.join(MOBILE_TMP_DIRS[2], "gate-probe.js");
  samples.set(
    rootProbe,
    'import axios from "axios";\n' +
      'import { Animated, FlatList, Image } from "react-native";\n' +
      'import { FlashList } from "@shopify/flash-list";\n' +
      'import * as Haptics from "expo-haptics";\n' +
      'import { BottomSheetModal } from "@gorhom/bottom-sheet";\n' +
      'import { TrueSheet } from "@lodev09/react-native-true-sheet";\n' +
      'import { Ionicons } from "@expo/vector-icons";\n' +
      'import { SymbolView } from "expo-symbols";\n\n' +
      "export const probe = [axios, FlatList, Image, FlashList, Haptics, BottomSheetModal, TrueSheet, Ionicons, SymbolView];\n" +
      "export const Alias = Animated.ImageBackground;\n",
  );

  const byFile = await lintMessagesByFile([
    srcProbe,
    appProbe,
    rootProbe,
    LIST_DOOR,
    HAPTICS_DOOR,
    TRUE_SHEET_DOOR,
    KV_STORE_DOOR,
    SWIFT_UI_HOST_DOOR,
    ...ICON_DOORS.map(([, door]) => door),
  ]);
  const hit = (file, [ruleId, needle]) =>
    (byFile.get(file) ?? []).some((m) => m.ruleId === ruleId && m.message.includes(needle));

  const BUCKETS = [
    { label: "src/**", file: srcProbe },
    { label: "app/**", file: appProbe },
    { label: "整包底座（非 src / 非 app 的 .js）", file: rootProbe },
  ];
  const COMMON_GATES = [
    ["裸 RN Image", BARE_IMAGE],
    ["Animated.Image", ANIMATED_IMAGE],
    ["裸 RN FlatList", BARE_LIST],
    ["flash-list 越门", FLASH_DOOR],
    ["expo-haptics 越门", HAPTICS_BAN],
    ["gorhom 退役依赖（无门）", GORHOM_RETIRED_BAN],
    ["TrueSheet 越门", TRUE_SHEET_BAN],
    ["@expo/vector-icons 越门", VECTOR_ICONS_BAN],
    ["expo-symbols 越门", SYMBOLS_BAN],
    ["axios", AXIOS],
  ];
  for (const bucket of BUCKETS) {
    for (const [gate, fingerprint] of COMMON_GATES) {
      record(
        `mobile ${bucket.label}：${gate} 必须报 error`,
        hit(bucket.file, fingerprint),
        `${fingerprint[0]} 未命中「${fingerprint[1]}」`,
      );
    }
  }

  // ── NativeWind 动画 / 过渡类（SIGLA-892）：只有带 JSX 的两个桶有样本（字面量 + 模板串各一）。
  for (const bucket of BUCKETS.slice(0, 2)) {
    record(
      `mobile ${bucket.label}：NativeWind 动画 / 过渡类必须报 error`,
      hit(bucket.file, CSS_INTEROP_ANIMATION),
      `${CSS_INTEROP_ANIMATION[0]} 未命中「${CSS_INTEROP_ANIMATION[1]}」`,
    );
  }

  // ── 块序刚性：这两组只在 12b 里，12m 没有。12m 一旦被挪到 12b 之后即静默丢失。
  for (const [gate, fingerprint] of [
    ["跨 context deep-import", DEEP_IMPORT],
    ["交易写面折叠工厂", TRADING_WRITE],
    // 本地 KV 单门（SIGLA-816）同样只挂 12b（测试文件 import kv-store 拿的是 vitest 替身，不罩）。
    ["expo-sqlite/kv-store 越门", KV_STORE_BAN],
    ["expo-sqlite 越门", SQLITE_BAN],
    // SwiftUI 宿主单门（SIGLA-2153）同样只挂 12b。
    ["@expo/ui/swift-ui Host 越门", SWIFT_UI_HOST_BAN],
  ]) {
    record(
      `mobile src/**：${gate} 必须报 error（块序刚性：12m 必须排在 12b 之前）`,
      hit(srcProbe, fingerprint),
      `${fingerprint[0]} 未命中「${fingerprint[1]}」——多半是 12m 被挪到了 12b 之后，把 12b 的禁列整体顶掉了`,
    );
  }

  // ── 阴性对照：门自身必须零命中（减的是门，不是白名单）。
  const doorHits = (byFile.get(LIST_DOOR) ?? []).filter(
    (m) => m.ruleId === "no-restricted-imports",
  );
  record(
    "mobile 列表单门 src/ui/infra/flash-list/FlashList.ts 必须零 no-restricted-imports",
    doorHits.length === 0,
    `误报了：${doorHits.map((m) => m.message.slice(0, 40)).join(" | ")}`,
  );
  // 触觉单门同型（SIGLA-680）：`12b-haptics-door` 必须放行门自身。若这块 override 被挪到
  // 12b 之前、或 filter 减错条，门自身会被 haptics 禁列咬到——这里红。
  const hapticsDoorHits = (byFile.get(HAPTICS_DOOR) ?? []).filter(
    (m) => m.ruleId === "no-restricted-imports",
  );
  record(
    "mobile 触觉单门 src/platform/haptics/haptics.ts 必须零 no-restricted-imports",
    hapticsDoorHits.length === 0,
    `误报了：${hapticsDoorHits.map((m) => m.message.slice(0, 40)).join(" | ")}`,
  );
  // 原生 sheet 单门（ADR-0233）：`12b-true-sheet-door` 必须放行门自身 Sheet.tsx。gorhom 已退役（SIGLA-1918），无门。
  for (const [label, door] of [["src/ui/infra/sheet/Sheet.tsx", TRUE_SHEET_DOOR]]) {
    const sheetDoorHits = (byFile.get(door) ?? []).filter(
      (m) => m.ruleId === "no-restricted-imports",
    );
    record(
      `mobile sheet 门 ${label} 必须零 no-restricted-imports`,
      sheetDoorHits.length === 0,
      `误报了：${sheetDoorHits.map((m) => m.message.slice(0, 40)).join(" | ")}`,
    );
  }
  // 本地 KV 单门同型（SIGLA-816）：`12b-kv-store-door` 必须放行门自身。
  const kvDoorHits = (byFile.get(KV_STORE_DOOR) ?? []).filter(
    (m) => m.ruleId === "no-restricted-imports",
  );
  record(
    "mobile 本地 KV 单门 src/platform/storage/kvStore.ts 必须零 no-restricted-imports",
    kvDoorHits.length === 0,
    `误报了：${kvDoorHits.map((m) => m.message.slice(0, 40)).join(" | ")}`,
  );
  // 图标单门同型（ADR-0203 决策 8，SIGLA-1692）：`12b-icon-door` 必须放行两份平台实现与映射表。
  for (const [label, door] of ICON_DOORS) {
    const iconDoorHits = (byFile.get(door) ?? []).filter(
      (m) => m.ruleId === "no-restricted-imports",
    );
    record(
      `mobile 图标门 ${label} 必须零 no-restricted-imports`,
      iconDoorHits.length === 0,
      `误报了：${iconDoorHits.map((m) => m.message.slice(0, 40)).join(" | ")}`,
    );
  }
  // SwiftUI 宿主单门同型（SIGLA-2153）：`12b-swift-ui-host-door` 必须放行门自身。
  const swiftUiHostDoorHits = (byFile.get(SWIFT_UI_HOST_DOOR) ?? []).filter(
    (m) => m.ruleId === "no-restricted-imports",
  );
  record(
    "mobile SwiftUI 宿主门 src/ui/infra/swift-ui-host/SwiftUIHost.tsx 必须零 no-restricted-imports",
    swiftUiHostDoorHits.length === 0,
    `误报了：${swiftUiHostDoorHits.map((m) => m.message.slice(0, 40)).join(" | ")}`,
  );
}

// ══ headless 禁 render 期派生护栏的捕获率（ADR-0131 决策 2 / SIGLA-701）════════════════
//
// 守三件事：
//   ① 捕获率：三条闸（`new <Entity>` / 裸调 `decode*` / `.map()|.filter()` 建实体投影进返回值）
//      在 `contexts/*/src/headless/**` 上咬得动——探针直接挂 hook 函数体必红。
//   ② 落点判据不误伤：useMemo / useState 初值 / 嵌套回调 / 模块级单例 / 白名单构造器 /
//      `throw new Error` / 轻量 map（不建实体）全部必须零命中。判据在规则内部
//      （「直接挂在 use*/JSX 组件函数体」），不是在 eslint.config 里加路径白名单——要例外就改判据。
//   ③ 全仓存量违规必须为 0（不设 baseline）：闸是 error 级且刻意不冻结存量，
//      只要有一条存量违规，闸就永远处在「红着但被容忍」的状态。哨兵混在同一次扫描里担保「零」是真扫的。
//
// 这条闸独立 ruleId（headless-render-derivation/*），不用 no-restricted-syntax——
// 后者在本仓已被多处整体覆写，且判据带作用域语义 esquery 表达不了。
const HEADLESS_TMP = path.join(ROOT, "contexts/outcome/src/headless/__fixture-tmp__");
const HEADLESS_PREFIX = "headless-render-derivation/";
const HEADLESS_NEW = "headless-render-derivation/no-render-new-entity";
const HEADLESS_DECODE = "headless-render-derivation/no-render-decode-call";
const HEADLESS_MAP = "headless-render-derivation/no-render-map-projection";

// 阳性探针：路径 → 必须咬到的 ruleId。刻意铺三种语法形状。
const HEADLESS_POSITIVE = [
  {
    label: "hook 函数体 `new <Entity>`",
    file: path.join(HEADLESS_TMP, "ProbeNew.ts"),
    rule: HEADLESS_NEW,
    code:
      `import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";\n` +
      `export function useProbeNew(): OutcomeMarket {\n` +
      `  return new OutcomeMarket({ outcomeId: 1, name: "x", questionName: "q", quoteToken: "USDC", szDecimals: 2, minNotional: 1 });\n` +
      `}\n`,
  },
  {
    label: "hook 函数体裸调 `decode*(...)`",
    file: path.join(HEADLESS_TMP, "ProbeDecode.ts"),
    rule: HEADLESS_DECODE,
    code:
      `import { decodeOutcomeL2BookSnapshot } from "../../infrastructure/outcomeChannels";\n` +
      `export function useProbeDecode(raw: unknown): string {\n` +
      `  return decodeOutcomeL2BookSnapshot(raw, "x").toJSON();\n` +
      `}\n`,
  },
  {
    label: "`.map()` 建实体投影直接进返回值",
    file: path.join(HEADLESS_TMP, "ProbeMap.ts"),
    rule: HEADLESS_MAP,
    code:
      `import { OutcomeBalance } from "../../domain/entities/OutcomeBalance";\n` +
      `export function useProbeMap(rows: ReadonlyArray<{ coin: string; token: number }>): OutcomeBalance[] {\n` +
      `  return rows.map((f) => new OutcomeBalance({ coin: f.coin, token: f.token, total: "1", hold: "0" }));\n` +
      `}\n`,
  },
];

// 阴性对照（合法落点，必须零命中）。
const HEADLESS_NEGATIVE = [
  {
    label: "useMemo 包 `new <Entity>`",
    file: path.join(HEADLESS_TMP, "CleanMemo.ts"),
    code:
      `import { useMemo } from "react";\n` +
      `import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";\n` +
      `export function useCleanMemo(): OutcomeMarket {\n` +
      `  return useMemo(() => new OutcomeMarket({ outcomeId: 1, name: "x", questionName: "q", quoteToken: "USDC", szDecimals: 2, minNotional: 1 }), []);\n` +
      `}\n`,
  },
  {
    label: "useState 初值包 `new <Entity>`",
    file: path.join(HEADLESS_TMP, "CleanState.ts"),
    code:
      `import { useState } from "react";\n` +
      `import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";\n` +
      `export function useCleanState(): [OutcomeMarket, () => void] {\n` +
      `  const [m] = useState(() => new OutcomeMarket({ outcomeId: 1, name: "x", questionName: "q", quoteToken: "USDC", szDecimals: 2, minNotional: 1 }));\n` +
      `  return [m, () => {}];\n` +
      `}\n`,
  },
  {
    label: "白名单构造器 `new Map()`",
    file: path.join(HEADLESS_TMP, "CleanMap.ts"),
    code:
      `export function useCleanMap(xs: ReadonlyArray<[string, number]>): Map<string, number> {\n` +
      `  return new Map(xs);\n` +
      `}\n`,
  },
  {
    label: "`throw new Error()` 控制流",
    file: path.join(HEADLESS_TMP, "CleanThrow.ts"),
    code: `export function useCleanThrow(): never {\n` + `  throw new Error("boom");\n` + `}\n`,
  },
  {
    label: "轻量 `.map()`（不建实体）",
    file: path.join(HEADLESS_TMP, "CleanLightMap.ts"),
    code:
      `export function useCleanLightMap(rows: ReadonlyArray<{ coin: string }>): string[] {\n` +
      `  return rows.map((r) => r.coin);\n` +
      `}\n`,
  },
  {
    label: "模块级 helper 里的 `new <Entity>`",
    file: path.join(HEADLESS_TMP, "CleanHelper.ts"),
    code:
      `import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";\n` +
      `function buildMarket(): OutcomeMarket {\n` +
      `  return new OutcomeMarket({ outcomeId: 1, name: "x", questionName: "q", quoteToken: "USDC", szDecimals: 2, minNotional: 1 });\n` +
      `}\n` +
      `export function useCleanHelper(): OutcomeMarket {\n` +
      `  return buildMarket();\n` +
      `}\n`,
  },
  {
    label: "嵌套回调里的 `new <Entity>`（延迟求值）",
    file: path.join(HEADLESS_TMP, "CleanCallback.ts"),
    code:
      `import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";\n` +
      `export function useCleanCallback(): () => OutcomeMarket {\n` +
      `  return () => new OutcomeMarket({ outcomeId: 1, name: "x", questionName: "q", quoteToken: "USDC", szDecimals: 2, minNotional: 1 });\n` +
      `}\n`,
  },
  {
    label: "`.map()` 建实体但结果不进返回值",
    file: path.join(HEADLESS_TMP, "CleanMapNotReturned.ts"),
    code:
      `import { OutcomeBalance } from "../../domain/entities/OutcomeBalance";\n` +
      `export function useCleanMapNotReturned(rows: ReadonlyArray<{ coin: string; token: number }>): number {\n` +
      `  const balances = rows.map((f) => new OutcomeBalance({ coin: f.coin, token: f.token, total: "1", hold: "0" }));\n` +
      `  return balances.length;\n` +
      `}\n`,
  },
];

{
  const headlessFiles = [
    ...HEADLESS_POSITIVE.map((s) => s.file),
    ...HEADLESS_NEGATIVE.map((s) => s.file),
  ];
  for (const s of [...HEADLESS_POSITIVE, ...HEADLESS_NEGATIVE]) samples.set(s.file, s.code);
  const headlessHits = await lintMessagesByFile(headlessFiles);

  const headlessHit = (file, rule) => (headlessHits.get(file) ?? []).some((m) => m.ruleId === rule);
  const headlessRulesOn = (file) =>
    new Set(
      (headlessHits.get(file) ?? [])
        .map((m) => m.ruleId)
        .filter((id) => id?.startsWith(HEADLESS_PREFIX)),
    );

  for (const s of HEADLESS_POSITIVE) {
    record(`headless 必须报 error：${s.label}`, headlessHit(s.file, s.rule), `${s.rule} 未触发`);
  }
  for (const s of HEADLESS_NEGATIVE) {
    const ids = [...headlessRulesOn(s.file)];
    record(`headless 必须零命中：${s.label}`, ids.length === 0, `误报了：${ids.join(", ")}`);
  }
  // 「headless 全仓存量为 0」不在这里验：三条规则都是 error 级，lint job 每轮全仓跑，存量一条就红。
}

// ══ apps/mobile 字号阶梯闸的捕获率（ADR-0186 决策 2 / SIGLA-1588）══════════════════════
//
// 守三件事：
//   ① 捕获率：越梯字号的每种真实形态各占一行，逐行断言必红——任意值 px / 半像素 / rem 单位 /
//      `length:` 提示、rem 字号类（含变体前缀、important、`/行高` 修饰）、变体表常量、模板串片段、
//      style 对象与 JSX 属性的数字字面量。按行断言而非「文件里有就行」：哪一种形态失守一眼可见。
//   ② 罩面：src / app / 整包底座（`.js`）三桶都咬得动——零白名单的「全部源码」要真的是全部。
//   ③ 不误伤：阶梯档、颜色类（含任意值颜色）、对齐类、形似 `text-small` 的词、`typeRamp` 常量、
//      计算字号、具名常量必须零命中。
// 全仓存量为 0 由 `lint:repo`（error 级）担保，不在这里重扫。
const TYPE_RAMP_PREFIX = "mobile-type-ramp/";
const TYPE_RAMP_CLASS = "mobile-type-ramp/no-off-ramp-font-size-class";
const TYPE_RAMP_NUMERIC = "mobile-type-ramp/no-numeric-font-size";
const TYPE_RAMP_TMP_DIRS = [
  path.join(MOBILE, "src/__fixture-tmp-type-ramp__"),
  path.join(MOBILE, "app/__fixture-tmp-type-ramp__"),
  path.join(MOBILE, "__fixture-tmp-type-ramp__"),
];

// [label, 规则, 源码行]——每行恰一处违规，行号即断言锚点。
const TYPE_RAMP_POSITIVE_LINES = [
  [
    "任意值 px 字号 text-[13px]",
    TYPE_RAMP_CLASS,
    'export const a = "text-[13px] text-foreground";',
  ],
  ["半像素任意值 text-[13.5px]", TYPE_RAMP_CLASS, 'export const b = "text-[13.5px]";'],
  ["rem 单位任意值 text-[0.8rem]", TYPE_RAMP_CLASS, 'export const c = "text-[0.8rem]";'],
  ["`length:` 提示任意值", TYPE_RAMP_CLASS, 'export const d = "text-[length:12px]";'],
  ["rem 字号类 text-sm", TYPE_RAMP_CLASS, 'export const e = "font-semibold text-sm";'],
  ["变体前缀 + rem 类 dark:text-base", TYPE_RAMP_CLASS, 'export const f = "dark:text-base";'],
  ["important + 行高修饰 !text-lg/6", TYPE_RAMP_CLASS, 'export const g = "!text-lg/6";'],
  ["大号 rem 类 text-2xl", TYPE_RAMP_CLASS, 'export const h = "text-2xl";'],
  ["变体表常量", TYPE_RAMP_CLASS, 'export const SIZE = { sm: "text-xs" } as const;'],
  [
    "模板串片段",
    TYPE_RAMP_CLASS,
    'export const t = (on: boolean) => `px-2 text-[12px] ${on ? "" : ""}`;',
  ],
  ["className 属性", TYPE_RAMP_CLASS, 'export const J = () => <Text className="text-[11px]" />;'],
  ["style 对象 fontSize 数字", TYPE_RAMP_NUMERIC, "export const s = { fontSize: 13 };"],
  ["JSX 属性 fontSize={12}", TYPE_RAMP_NUMERIC, "export const K = () => <Text fontSize={12} />;"],
  ["容器单位任意值 text-[2cqw]", TYPE_RAMP_CLASS, 'export const i = "text-[2cqw]";'],
  [
    "`absolute-size:` 提示任意值",
    TYPE_RAMP_CLASS,
    'export const j = "text-[absolute-size:large]";',
  ],
  ["calc 任意值", TYPE_RAMP_CLASS, 'export const k = "text-[calc(12px+1px)]";'],
  ["任意值行高修饰 text-[13px]/[1.5]", TYPE_RAMP_CLASS, 'export const l = "text-[13px]/[1.5]";'],
  [
    "插值拼单位 text-[${n}px]",
    TYPE_RAMP_CLASS,
    "export const m = (n: number) => `px-2 text-[${n}px]`;",
  ],
  [
    "三元分支里的 fontSize 字面量",
    TYPE_RAMP_NUMERIC,
    "export const s2 = (on: boolean) => ({ fontSize: on ? 13 : 12 });",
  ],
  [
    "TS 断言包着的 fontSize 字面量",
    TYPE_RAMP_NUMERIC,
    "export const s3 = { fontSize: 13 as number };",
  ],
  ["负数 fontSize", TYPE_RAMP_NUMERIC, "export const s4 = { fontSize: -13 };"],
  ["带单位的字符串 fontSize", TYPE_RAMP_NUMERIC, 'export const s5 = { fontSize: "0.8rem" };'],
  [
    "解构默认值 { fontSize = 12 }",
    TYPE_RAMP_NUMERIC,
    "export const L = ({ fontSize = 12 }: { fontSize?: number }) => <Text style={{ fontSize }} />;",
  ],
  [
    'JSX 字符串属性 fontSize="13"',
    TYPE_RAMP_NUMERIC,
    'export const M = () => <Text fontSize="13" />;',
  ],
];
const TYPE_RAMP_HEADER = 'import { Text } from "react-native";\n\n';
const TYPE_RAMP_HEADER_LINES = 2;

const TYPE_RAMP_CLEAN =
  'import { Text } from "react-native";\n\n' +
  'import { typeRamp } from "../platform/theme/typeRamp.generated";\n\n' +
  "const ARTWORK_FONT_SIZE = 40;\n" +
  'export const ramp = "text-caption text-label text-body text-title text-title-lg text-headline text-display-sm text-display text-display-lg";\n' +
  'export const others = "text-foreground text-muted-foreground text-long text-right text-center text-[#ff0000] text-[rgb(1,2,3)] md:text-label";\n' +
  'export const words = "text-small text-smooth context-sm";\n' +
  "export const styles = { a: { fontSize: typeRamp.body.size }, b: { fontSize: ARTWORK_FONT_SIZE } };\n" +
  "export const scaled = (size: number) => ({ fontSize: Math.max(typeRamp.caption.size, size * 0.15) });\n" +
  "export const T = () => <Text className={`text-body ${ramp}`} style={{ fontSize: typeRamp.title.size }} />;\n" +
  "export const fallback = (size?: number) => ({ fontSize: size ?? typeRamp.body.size, other: undefined });\n" +
  "export const dyn = (tone: string, color: string) => `text-${tone} text-[${color}]`;\n";

{
  const typeRampProbe = path.join(TYPE_RAMP_TMP_DIRS[0], "TypeRampProbe.tsx");
  samples.set(
    typeRampProbe,
    TYPE_RAMP_HEADER + TYPE_RAMP_POSITIVE_LINES.map(([, , code]) => code).join("\n") + "\n",
  );
  const typeRampClean = path.join(TYPE_RAMP_TMP_DIRS[0], "TypeRampClean.tsx");
  samples.set(typeRampClean, TYPE_RAMP_CLEAN);
  // 罩面探针：app 路由桶（.tsx）与整包底座（.js，不在 tsconfig include 内，同上一节的处理）。
  const typeRampApp = path.join(TYPE_RAMP_TMP_DIRS[1], "type-ramp-probe.tsx");
  samples.set(typeRampApp, 'export const a = "text-[13px]";\n');
  const typeRampRoot = path.join(TYPE_RAMP_TMP_DIRS[2], "type-ramp-probe.js");
  samples.set(typeRampRoot, 'export const a = "text-sm";\nexport const s = { fontSize: 13 };\n');

  const typeRampHits = await lintMessagesByFile([
    typeRampProbe,
    typeRampClean,
    typeRampApp,
    typeRampRoot,
  ]);
  const rampMessages = (file) =>
    (typeRampHits.get(file) ?? []).filter((m) => m.ruleId?.startsWith(TYPE_RAMP_PREFIX));

  TYPE_RAMP_POSITIVE_LINES.forEach(([label, rule], i) => {
    const line = TYPE_RAMP_HEADER_LINES + i + 1;
    const ok = rampMessages(typeRampProbe).some((m) => m.ruleId === rule && m.line === line);
    record(`mobile 字号闸必须报 error：${label}`, ok, `第 ${line} 行 ${rule} 未触发`);
  });
  // 闸报红时必须点名 ADR 与修法（与仓内其他闸同款提示）。
  const sample = rampMessages(typeRampProbe)[0]?.message ?? "";
  record(
    "mobile 字号闸报错必须点名 ADR-0186 与阶梯档修法",
    sample.includes("ADR-0186") && sample.includes("text-body"),
    `报错文案缺 ADR / 修法：${sample.slice(0, 60)}`,
  );
  for (const [label, file, rule] of [
    ["app/**", typeRampApp, TYPE_RAMP_CLASS],
    ["整包底座（.js）", typeRampRoot, TYPE_RAMP_CLASS],
    ["整包底座（.js）", typeRampRoot, TYPE_RAMP_NUMERIC],
  ]) {
    record(
      `mobile 字号闸罩面 ${label}：${rule} 必须报 error`,
      rampMessages(file).some((m) => m.ruleId === rule),
      `${rule} 未触发`,
    );
  }
  const cleanRamp = rampMessages(typeRampClean);
  record(
    "mobile 字号闸阴性对照（阶梯档 / 颜色类 / typeRamp 常量 / 计算字号 / 具名常量）必须零命中",
    cleanRamp.length === 0,
    `误报了：${cleanRamp.map((m) => `L${m.line} ${m.message.slice(0, 30)}`).join(" | ")}`,
  );
}

// ══ apps/mobile 页边距 gutter 闸的捕获率（SIGLA-1772）══════════════════════════════════
//
// 守三件事：① 捕获率：横向外边距 `mx-4` / `-mx-4` / `mx-[16px]`，以及页边距载体属性
// （contentContainerClassName / tabsClassName）上的 `px-4` / `p-4` / `px-[16px]` 各占一行；
// ② 罩面：src 桶咬得动；③ 不误伤：token 写法、卡片内部 `px-4 py-3.5`、`gap-4` 必须零命中。
const GUTTER_RULE = "mobile-gutter/no-raw-page-margin";
const GUTTER_TMP_DIR = path.join(MOBILE, "src/__fixture-tmp-gutter__");
const GUTTER_POSITIVE_LINES = [
  ["横向外边距 mx-4", 'export const a = "mx-4 mb-2";'],
  ["负外边距 -mx-4", 'export const b = "-mx-4 grow-0";'],
  ["任意值外边距 mx-[16px]", 'export const c = "mx-[16px] mt-[4px]";'],
  [
    "contentContainerClassName 上的 px-4",
    'export const D = () => <Text contentContainerClassName="gap-3 px-4 pb-6" />;',
  ],
  [
    "contentContainerClassName 上的 p-4",
    'export const E = () => <Text contentContainerClassName="gap-4 p-4" />;',
  ],
  [
    "tabsClassName 上的 px-[16px]",
    'export const F = () => <Text tabsClassName="px-[16px] mb-3.5" />;',
  ],
];
const GUTTER_HEADER = 'import { Text } from "react-native";\n\n';
const GUTTER_HEADER_LINES = 2;
const GUTTER_CLEAN =
  'import { Text } from "react-native";\n\n' +
  'export const a = "mx-gutter -mx-gutter px-gutter p-gutter gap-4 pb-4";\n' +
  'export const B = () => <Text contentContainerClassName="gap-4 px-gutter pb-6" />;\n' +
  'export const C = () => <Text className="rounded-card bg-fill-2 px-4 py-3.5" />;\n';

{
  const gutterProbe = path.join(GUTTER_TMP_DIR, "GutterProbe.tsx");
  samples.set(
    gutterProbe,
    GUTTER_HEADER + GUTTER_POSITIVE_LINES.map(([, code]) => code).join("\n") + "\n",
  );
  const gutterClean = path.join(GUTTER_TMP_DIR, "GutterClean.tsx");
  samples.set(gutterClean, GUTTER_CLEAN);
  const gutterHits = await lintMessagesByFile([gutterProbe, gutterClean]);
  const gutterMessages = (file) =>
    (gutterHits.get(file) ?? []).filter((m) => m.ruleId === GUTTER_RULE);
  GUTTER_POSITIVE_LINES.forEach(([label], i) => {
    const line = GUTTER_HEADER_LINES + i + 1;
    record(
      `mobile 页边距闸必须报 error：${label}`,
      gutterMessages(gutterProbe).some((m) => m.line === line),
      `第 ${line} 行 ${GUTTER_RULE} 未触发`,
    );
  });
  const gutterClean_ = gutterMessages(gutterClean);
  record(
    "mobile 页边距闸阴性对照（gutter token / 卡片内部 padding / gap）必须零命中",
    gutterClean_.length === 0,
    `误报了：${gutterClean_.map((m) => `L${m.line} ${m.message.slice(0, 30)}`).join(" | ")}`,
  );
}

// ══ apps/mobile hex 颜色闸的捕获率（ADR-0185 决策 6 / SIGLA-1606）══════════════════════
//
// 守四件事：
//   ① 捕获率：hex 的每种真实形态各占一行，逐行断言必红——RN style 值 / 3·4·8 位 / JSX 属性 /
//      类名任意值（含变体前缀与 `/不透明度`）/ 变体表常量 / 模板串片段。
//   ② 罩面：src 与 app 两桶都咬得动。
//   ③ 不误伤：主题 token / fixedColors 引用 / 语义类 / rgba / 注释里的色值 / 「#123 号」式文案 / 测试文件里的替身色必须零命中。
//   ④ 豁免面：规则模块的文件名单 = 两处色源 + 具名两类（二维码 / 主题加载前兜底面），多一类少一类都红；
//      名单里的文件真的被放行（写 hex 不报）。
// 全仓存量为 0 由 `lint:repo`（error 级）担保，不在这里重扫。
const HEX_RULE = "mobile-color/no-hex-color-literal";
const HEX_TMP_DIRS = [
  path.join(MOBILE, "src/__fixture-tmp-hex__"),
  path.join(MOBILE, "app/__fixture-tmp-hex__"),
];

// [label, 源码行]——每行恰一处违规，行号即断言锚点。
const HEX_POSITIVE_LINES = [
  ["style 对象 6 位 hex", 'export const a = { backgroundColor: "#0A0C0D" };'],
  ["3 位 hex", 'export const b = { color: "#fff" };'],
  ["8 位带透明度 hex", 'export const c = { color: "#00000080" };'],
  ["4 位 hex", 'export const d = "#fffa";'],
  [
    'JSX 属性字符串 color="#…"',
    'export const E = () => <Ionicons name="close" color="#8a8a94" />;',
  ],
  ["类名任意值 bg-[#fff]", 'export const f = "rounded-card bg-[#fff] p-3";'],
  ["变体前缀 + 不透明度 dark:text-[#0a0c0d]/50", 'export const g = "dark:text-[#0a0c0d]/50";'],
  ["变体表常量", 'export const TONE = { gold: "#FFD23F" } as const;'],
  ["模板串片段", 'export const t = (on: boolean) => `border-[#123] ${on ? "p-1" : "p-2"}`;'],
  ["数组元素", 'export const PALETTE = ["#5B8DEF"] as const;'],
  ["串中 hex（boxShadow）", 'export const sh = { boxShadow: "0 0 4px #0a0c0d" };'],
  ["串中纯数字 hex（类名任意值类型提示）", 'export const bc = "border-[color:#000]";'],
  ["SVG XML 里的 fill", "export const xml = '<path fill=\"#000\" />';"],
];
const HEX_HEADER = 'import { Ionicons } from "@expo/vector-icons";\n\n';
const HEX_HEADER_LINES = 2;

const HEX_CLEAN =
  'import { View } from "react-native";\n\n' +
  'import { fixedColors } from "../ui";\n\n' +
  "// 注释里的 #0A0C0D 是行文，不咬\n" +
  'export const a = { backgroundColor: fixedColors.medal.text, color: "rgba(0,0,0,0.5)" };\n' +
  'export const b = "bg-card text-muted-foreground border-hair text-[rgb(1,2,3)]";\n' +
  'export const c = "Order #123 filled · issue #9845 · #hashtag";\n' +
  "export const d = (hex: string) => `#${hex}`;\n" +
  'export const E = () => <View className="bg-fill-3" />;\n';

{
  const hexProbe = path.join(HEX_TMP_DIRS[0], "HexProbe.tsx");
  samples.set(hexProbe, HEX_HEADER + HEX_POSITIVE_LINES.map(([, code]) => code).join("\n") + "\n");
  const hexClean = path.join(HEX_TMP_DIRS[0], "HexClean.tsx");
  samples.set(hexClean, HEX_CLEAN);
  const hexTest = path.join(HEX_TMP_DIRS[0], "HexClean.test.tsx");
  samples.set(hexTest, 'export const themeStub = { text3: "#6b7280" };\n');
  const hexApp = path.join(HEX_TMP_DIRS[1], "hex-probe.tsx");
  samples.set(hexApp, 'export const a = "#0A0C0D";\n');

  const hexHits = await lintMessagesByFile([hexProbe, hexClean, hexTest, hexApp]);
  const hexMessages = (file) => (hexHits.get(file) ?? []).filter((m) => m.ruleId === HEX_RULE);

  HEX_POSITIVE_LINES.forEach(([label], i) => {
    const line = HEX_HEADER_LINES + i + 1;
    const ok = hexMessages(hexProbe).some((m) => m.line === line);
    record(`mobile hex 闸必须报 error：${label}`, ok, `第 ${line} 行 ${HEX_RULE} 未触发`);
  });
  const sample = hexMessages(hexProbe)[0];
  record(
    "mobile hex 闸必须是 error 级且报错点名 ADR-0185 与 fixedColors 修法",
    sample?.severity === 2 &&
      sample.message.includes("ADR-0185") &&
      sample.message.includes("fixedColors"),
    `级别 / 文案不符：${sample?.severity} ${sample?.message.slice(0, 60) ?? "(无命中)"}`,
  );
  record(
    "mobile hex 闸罩面 app/**：必须报 error",
    hexMessages(hexApp).length > 0,
    `${HEX_RULE} 未触发`,
  );
  const cleanHex = [...hexMessages(hexClean), ...hexMessages(hexTest)];
  record(
    "mobile hex 闸阴性对照（token / fixedColors / 语义类 / rgba / 注释 / 文案井号 / 测试替身）必须零命中",
    cleanHex.length === 0,
    `误报了：${cleanHex.map((m) => `L${m.line} ${m.message.slice(0, 30)}`).join(" | ")}`,
  );
}

// ④ 豁免面对账：名单只准两处色源 + 具名两类，且名单内文件确实存在、确实被放行。
{
  const expectedSources = [
    "src/platform/theme/palette.generated.ts",
    "src/ui/foundation/fixedColors.ts",
  ];
  const expectedExemptions = {
    "qr-code": ["src/ui/primitives/qr-card/QrCard.tsx"],
    "pre-theme-fallback": [
      "src/platform/errors/RootErrorFallback.tsx",
      "src/platform/app-lock/AppLockGate.tsx",
    ],
  };
  record(
    "mobile hex 闸色源名单只含 palette.generated + fixedColors",
    JSON.stringify(HEX_COLOR_SOURCES) === JSON.stringify(expectedSources),
    `色源名单漂了：${JSON.stringify(HEX_COLOR_SOURCES)}`,
  );
  record(
    "mobile hex 闸具名豁免只含二维码与主题加载前兜底面两类（ADR-0185 决策 6）",
    JSON.stringify(HEX_NAMED_EXEMPTIONS) === JSON.stringify(expectedExemptions),
    `豁免名单漂了：${JSON.stringify(HEX_NAMED_EXEMPTIONS)}——新增豁免先改 ADR-0185 决策 6`,
  );
  const allowed = [...HEX_COLOR_SOURCES, ...Object.values(HEX_NAMED_EXEMPTIONS).flat()].map((rel) =>
    path.join(MOBILE, rel),
  );
  const missing = allowed.filter((file) => !fs.existsSync(file));
  record(
    "mobile hex 闸名单内的文件必须真实存在（挪文件忘改名单 = 豁免静默失效）",
    missing.length === 0,
    `不存在：${missing.map((f) => path.relative(ROOT, f)).join(" | ")}`,
  );
  const allowedHits = await lintMessagesByFile(allowed.filter((file) => fs.existsSync(file)));
  const leaked = allowed.filter((file) =>
    (allowedHits.get(file) ?? []).some((m) => m.ruleId === HEX_RULE),
  );
  record(
    "mobile hex 闸名单内文件（含真实 hex）必须零命中",
    leaked.length === 0,
    `未被放行：${leaked.map((f) => path.relative(ROOT, f)).join(" | ")}`,
  );
}

// ══ apps/mobile 屏根走 `Screen` 原语闸的捕获率（ADR-0195 决策 3）══════════════════════════════════
//
// 守三件事：
//   ① 捕获率：手写屏根的每种形态各占一行必红——View / SafeAreaView / ScrollView 根、类序颠倒、表达式容器、模板串。
//   ② 罩面：src/screens 与 app 路由桶都咬得动。
//   ③ 不误伤：吸顶头部（只有 bg-background）、`Screen` 本身、`ThemeScope` 预览画布、测试文件、src/ui 里的件零命中。
// 全仓存量为 0 由 `lint:repo`（error 级）担保，不在这里重扫。
const SCREEN_RULE = "mobile-screen/no-hand-rolled-screen-root";
const SCREEN_TMP_DIRS = [
  path.join(MOBILE, "src/screens/__fixture-tmp-screen__"),
  path.join(MOBILE, "app/__fixture-tmp-screen__"),
  path.join(MOBILE, "src/ui/__fixture-tmp-screen__"),
];
const SCREEN_POSITIVE_LINES = [
  ["View 屏根", 'export const A = () => <View className="flex-1 bg-background" />;'],
  ["类序颠倒", 'export const B = () => <View className="bg-background flex-1" />;'],
  ["带内边距的根", 'export const C = () => <View className="flex-1 bg-background px-4 pt-2" />;'],
  ["SafeAreaView 根", 'export const D = () => <SafeAreaView className="flex-1 bg-background" />;'],
  ["ScrollView 根", 'export const E = () => <ScrollView className="flex-1 bg-background" />;'],
  ["表达式容器字面量", 'export const F = () => <View className={"flex-1 bg-background"} />;'],
  [
    "模板串 className",
    "export const G = (x: string) => <View className={`flex-1 bg-background ${x}`} />;",
  ],
];
const SCREEN_HEADER =
  'import { ScrollView, View } from "react-native";\n' +
  'import { SafeAreaView } from "react-native-safe-area-context";\n\n';
const SCREEN_HEADER_LINES = 3;
const SCREEN_CLEAN =
  'import { View } from "react-native";\n\n' +
  'import { Screen, ThemeScope } from "./stub";\n\n' +
  'export const A = () => <View className="bg-background px-4 pb-3" />;\n' +
  'export const B = () => <Screen surface="grouped" className="px-4" />;\n' +
  'export const C = () => <ThemeScope className="mt-3 flex-1 bg-background pb-10" />;\n' +
  'export const D = () => <View className="flex-1 bg-card" />;\n';
const SCREEN_ROOT_LINE = 'export const A = () => <View className="flex-1 bg-background" />;\n';

{
  const screenProbe = path.join(SCREEN_TMP_DIRS[0], "ScreenProbe.tsx");
  samples.set(
    screenProbe,
    SCREEN_HEADER + SCREEN_POSITIVE_LINES.map(([, code]) => code).join("\n") + "\n",
  );
  const screenClean = path.join(SCREEN_TMP_DIRS[0], "ScreenClean.tsx");
  samples.set(screenClean, SCREEN_CLEAN);
  const screenTest = path.join(SCREEN_TMP_DIRS[0], "ScreenClean.test.tsx");
  samples.set(screenTest, SCREEN_ROOT_LINE);
  const screenApp = path.join(SCREEN_TMP_DIRS[1], "screen-probe.tsx");
  samples.set(screenApp, SCREEN_ROOT_LINE);
  const screenUi = path.join(SCREEN_TMP_DIRS[2], "UiProbe.tsx");
  samples.set(screenUi, SCREEN_ROOT_LINE);

  const screenHits = await lintMessagesByFile([
    screenProbe,
    screenClean,
    screenTest,
    screenApp,
    screenUi,
  ]);
  const screenMessages = (file) =>
    (screenHits.get(file) ?? []).filter((m) => m.ruleId === SCREEN_RULE);

  SCREEN_POSITIVE_LINES.forEach(([label], i) => {
    const line = SCREEN_HEADER_LINES + i + 1;
    const ok = screenMessages(screenProbe).some((m) => m.line === line);
    record(`mobile 屏根闸必须报 error：${label}`, ok, `第 ${line} 行 ${SCREEN_RULE} 未触发`);
  });
  const screenSample = screenMessages(screenProbe)[0];
  record(
    "mobile 屏根闸必须是 error 级且报错点名 ADR-0195 与 Screen 修法",
    screenSample?.severity === 2 &&
      screenSample.message.includes("ADR-0195") &&
      screenSample.message.includes("<Screen"),
    `级别 / 文案不符：${screenSample?.severity} ${screenSample?.message.slice(0, 60) ?? "(无命中)"}`,
  );
  record(
    "mobile 屏根闸罩面 app/**：必须报 error",
    screenMessages(screenApp).length > 0,
    `${SCREEN_RULE} 未触发`,
  );
  const screenLeaked = [
    ...screenMessages(screenClean),
    ...screenMessages(screenTest),
    ...screenMessages(screenUi),
  ];
  record(
    "mobile 屏根闸阴性对照（吸顶条 / Screen / ThemeScope / 测试文件 / src/ui）必须零命中",
    screenLeaked.length === 0,
    `误报了：${screenLeaked.map((m) => `L${m.line} ${m.message.slice(0, 30)}`).join(" | ")}`,
  );
}

// ══ apps/mobile `src/ui` 单一入口闸的捕获率（ADR-0185 决策 2 / SIGLA-1590）══════════════════════
//
// 守三件事：
//   ① 捕获率：越门的每种语法形态各占一行，逐行断言必红——静态 import / type import / export-from /
//      动态 import() / require() / 类型位 typeof import()；业务源码引测试件入口 `ui/testing`、Gallery 屏之外引
//      Gallery 门 `ui/gallery`（SIGLA-1592）各另一条 messageId。
//   ② 罩面：src 与 app 路由桶都咬得动（app/** 走 `../src/ui/...` 的相对路径）。
//   ③ 不误伤：入口 `…/ui` 本身、测试文件引 `…/ui/testing`、Gallery 屏目录引 `…/ui/gallery`、vitest 模块寻址 API（vi.mock / vi.importActual
//      及其类型实参）的内部路径、`src/ui/` 内部互引（门自身 `src/ui/index.ts` 用真实文件）必须零命中。
// 全仓存量为 0 由 `lint:repo`（error 级）担保，不在这里重扫。
const UI_ENTRY_RULE = "mobile-ui-entry/no-deep-ui-import";
const UI_ENTRY_TMP_DIRS = [
  path.join(MOBILE, "src/__fixture-tmp-ui-entry__"),
  path.join(MOBILE, "app/__fixture-tmp-ui-entry__"),
  path.join(MOBILE, "src/screens/dev/ui-gallery/__fixture-tmp-ui-entry__"),
];
const UI_ENTRY_DOOR = path.join(MOBILE, "src/ui/index.ts");

// [label, messageId 关键词, 源码行]——每行恰一处违规，行号即断言锚点。
const UI_ENTRY_POSITIVE_LINES = [
  [
    "静态 import 深路径",
    "ADR-0185 决策 2，零白名单",
    'import { Button } from "../ui/primitives/button/Button";',
  ],
  [
    "type import 深路径",
    "ADR-0185 决策 2，零白名单",
    'import type { FieldProps } from "../ui/patterns/field/Field";',
  ],
  [
    "export-from 深路径",
    "ADR-0185 决策 2，零白名单",
    'export { Card } from "../ui/primitives/card/Card";',
  ],
  ["export * 深路径", "ADR-0185 决策 2，零白名单", 'export * from "../ui/foundation/radius";'],
  [
    "动态 import() 深路径",
    "ADR-0185 决策 2，零白名单",
    'export const lazy = () => import("../ui/infra/use-copy/useCopy");',
  ],
  [
    "require() 深路径",
    "ADR-0185 决策 2，零白名单",
    'export const req = () => require("../ui/infra/sheet/sheetSession");',
  ],
  [
    "类型位 typeof import() 深路径",
    "ADR-0185 决策 2，零白名单",
    'export type Radius = typeof import("../ui/foundation/radius");',
  ],
  [
    "带扩展名的深路径",
    "ADR-0185 决策 2，零白名单",
    'export { Tag } from "../ui/primitives/tag/Tag.tsx";',
  ],
  [
    "import x = require() 深路径",
    "ADR-0185 决策 2，零白名单",
    'import radius = require("../ui/foundation/radius");',
  ],
  [
    "vi.mock 工厂体里的 typeof import()（非类型实参位，不放行）",
    "ADR-0185 决策 2，零白名单",
    'vi.mock("../ui", () => ({ X: null as unknown as typeof import("../ui/primitives/button/Button") }));',
  ],
  ["业务源码引测试件入口", "只准", 'export { ChoiceSheetFake } from "../ui/testing";'],
  ["Gallery 屏之外引 Gallery 门", "Gallery 门", 'export { gallerySections } from "../ui/gallery";'],
];
const UI_ENTRY_HEADER_LINES = 0;

const UI_ENTRY_CLEAN_SOURCE =
  'import { Button, type FieldProps } from "../ui";\n' +
  'export { Card } from "../ui/index";\n' +
  "export type Props = FieldProps;\n" +
  "export const B = Button;\n" +
  'export const lazy = () => import("../ui");\n';

const UI_ENTRY_CLEAN_TEST =
  'import { vi } from "vitest";\n\n' +
  'import { useSheet } from "../ui";\n' +
  'import { ChoiceSheetFake, refreshControlOf } from "../ui/testing";\n\n' +
  'vi.mock("../ui/infra/sheet/Sheet", () => ({ Sheet: vi.fn() }));\n' +
  'vi.mock("../ui", async () => ({\n' +
  '  ...(await vi.importActual<typeof import("../ui")>("../ui/primitives/button/Button")),\n' +
  "}));\n" +
  "export const used = [useSheet, ChoiceSheetFake, refreshControlOf];\n";

{
  const uiEntryProbe = path.join(UI_ENTRY_TMP_DIRS[0], "UiEntryProbe.ts");
  samples.set(uiEntryProbe, UI_ENTRY_POSITIVE_LINES.map(([, , code]) => code).join("\n") + "\n");
  const uiEntryClean = path.join(UI_ENTRY_TMP_DIRS[0], "UiEntryClean.ts");
  samples.set(uiEntryClean, UI_ENTRY_CLEAN_SOURCE);
  const uiEntryCleanTest = path.join(UI_ENTRY_TMP_DIRS[0], "UiEntryClean.test.ts");
  samples.set(uiEntryCleanTest, UI_ENTRY_CLEAN_TEST);
  // 罩面探针：app 路由桶（相对路径穿出 app/ 再进 src/ui）。
  const uiEntryApp = path.join(UI_ENTRY_TMP_DIRS[1], "ui-entry-probe.tsx");
  samples.set(uiEntryApp, 'export { Button } from "../../src/ui/primitives/button/Button";\n');
  // 阴性对照：Gallery 屏目录引 Gallery 门（深路径照红，只放行门本身）。
  const uiEntryGallery = path.join(UI_ENTRY_TMP_DIRS[2], "GalleryDoorProbe.ts");
  samples.set(uiEntryGallery, 'export { gallerySections } from "../../../../ui/gallery";\n');

  const uiEntryHits = await lintMessagesByFile([
    uiEntryProbe,
    uiEntryClean,
    uiEntryCleanTest,
    uiEntryApp,
    uiEntryGallery,
    UI_ENTRY_DOOR,
  ]);
  const entryMessages = (file) =>
    (uiEntryHits.get(file) ?? []).filter((m) => m.ruleId === UI_ENTRY_RULE);

  UI_ENTRY_POSITIVE_LINES.forEach(([label, keyword], i) => {
    const line = UI_ENTRY_HEADER_LINES + i + 1;
    const ok = entryMessages(uiEntryProbe).some(
      (m) => m.line === line && m.severity === 2 && m.message.includes(keyword),
    );
    record(
      `mobile ui 单一入口闸必须报 error：${label}`,
      ok,
      `第 ${line} 行 ${UI_ENTRY_RULE} 未触发`,
    );
  });
  const sample = entryMessages(uiEntryProbe)[0]?.message ?? "";
  record(
    "mobile ui 单一入口闸报错必须点名 ADR-0185 与修法（改走入口 / 补导出）",
    sample.includes("ADR-0185") && sample.includes("src/ui/index.ts"),
    `报错文案缺 ADR / 修法：${sample.slice(0, 60)}`,
  );
  record(
    "mobile ui 单一入口闸罩面 app/**：深路径必须报 error",
    entryMessages(uiEntryApp).some((m) => m.severity === 2),
    `${UI_ENTRY_RULE} 未触发`,
  );
  for (const [label, file] of [
    ["入口 / ui/index / 动态 import 入口", uiEntryClean],
    ["测试文件引 ui/testing + vi.mock / vi.importActual 内部路径", uiEntryCleanTest],
    ["门自身 src/ui/index.ts（ui 内部互引）", UI_ENTRY_DOOR],
    ["Gallery 屏目录引 ui/gallery", uiEntryGallery],
  ]) {
    const hits = entryMessages(file);
    record(
      `mobile ui 单一入口闸阴性对照（${label}）必须零命中`,
      hits.length === 0,
      `误报了：${hits.map((m) => `L${m.line} ${m.message.slice(0, 30)}`).join(" | ")}`,
    );
  }
}

// ══ mobile ui 不依赖业务包（ADR-0331 §5，SIG-152）══════════════════════════════════════
//
// `apps/mobile/src/ui/**` 只准 import `@sigla/design-tokens` / `@sigla/shared-kernel`，其余 `@sigla/*` 一律 error。
//   ① 捕获率：静态 / type / export-from / 动态 import() / require() 各一行必红；
//   ② 阴性对照：design-tokens、shared-kernel（含子路径）、测试里的 importOriginal 类型位、
//      ui 之外的 screens 源码引 `@sigla/bot` 必须零命中（规则只罩 src/ui/**）。
const UI_CONTEXT_RULE = "mobile-ui-entry/no-context-import-in-ui";
const UI_CONTEXT_DIR = path.join(MOBILE, "src/ui/primitives/__fixture-tmp-ui-context__");
const UI_CONTEXT_OUTSIDE_DIR = path.join(MOBILE, "src/screens/__fixture-tmp-ui-context__");
const UI_CONTEXT_POSITIVE_LINES = [
  ["静态 import context 包", 'import { BOT_AVATAR_COLORS } from "@sigla/bot/shell";'],
  ["type import context 包", 'import type { BotAvatar } from "@sigla/bot";'],
  ["export-from 业务包", 'export { BALANCE_MASK } from "@sigla/trade-settings";'],
  ["动态 import() 业务包", 'export const lazy = () => import("@sigla/asset-branding");'],
  ["require() 业务包", 'export const req = () => require("@sigla/perps");'],
];
{
  const probe = path.join(UI_CONTEXT_DIR, "UiContextProbe.ts");
  samples.set(probe, UI_CONTEXT_POSITIVE_LINES.map(([, code]) => code).join("\n") + "\n");
  const clean = path.join(UI_CONTEXT_DIR, "UiContextClean.ts");
  samples.set(
    clean,
    'import type { ButtonVariant } from "@sigla/design-tokens";\n' +
      'import { checksumAddress } from "@sigla/shared-kernel";\n' +
      'import type { Address } from "@sigla/shared-kernel/types";\n' +
      "export const used = [checksumAddress, null as unknown as ButtonVariant, null as unknown as Address];\n",
  );
  const cleanTest = path.join(UI_CONTEXT_DIR, "UiContextClean.test.ts");
  samples.set(
    cleanTest,
    'import { vi } from "vitest";\n\n' +
      'vi.mock("@sigla/trade-settings", async (importOriginal) => ({\n' +
      '  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),\n' +
      "}));\n",
  );
  const outside = path.join(UI_CONTEXT_OUTSIDE_DIR, "OutsideUiProbe.ts");
  samples.set(
    outside,
    'import type { BotAvatar } from "@sigla/bot";\nexport type A = BotAvatar;\n',
  );

  const hits = await lintMessagesByFile([probe, clean, cleanTest, outside]);
  const contextMessages = (file) =>
    (hits.get(file) ?? []).filter((m) => m.ruleId === UI_CONTEXT_RULE);
  UI_CONTEXT_POSITIVE_LINES.forEach(([label], i) => {
    const line = i + 1;
    record(
      `mobile ui 不依赖业务包闸必须报 error：${label}`,
      contextMessages(probe).some((m) => m.line === line && m.severity === 2),
      `第 ${line} 行 ${UI_CONTEXT_RULE} 未触发`,
    );
  });
  const sample = contextMessages(probe)[0]?.message ?? "";
  record(
    "mobile ui 不依赖业务包闸报错必须点名 ADR-0331 与修法（搬 screens / 经 platform）",
    sample.includes("ADR-0331") && sample.includes("src/screens/"),
    `报错文案缺 ADR / 修法：${sample.slice(0, 60)}`,
  );
  for (const [label, file] of [
    ["design-tokens / shared-kernel（含子路径）", clean],
    ["测试里 vi.mock + importOriginal 类型位", cleanTest],
    ["ui 之外的 screens 源码", outside],
  ]) {
    const found = contextMessages(file);
    record(
      `mobile ui 不依赖业务包闸阴性对照（${label}）必须零命中`,
      found.length === 0,
      `误报了：${found.map((m) => `L${m.line} ${m.message.slice(0, 30)}`).join(" | ")}`,
    );
  }
}

// ══ 服务端运行时只吃 `/server` 门（ADR-0083 D4 / SIGLA-1651）════════════════════════
//
// block 12a 的 scope 是 `SERVER_RUNTIME_FILES`。glob 只证「指着东西」，这里在每个 Worker 壳里
// 各造一份裸 `.` 门 import 必红、`/server` 门 import 必绿（虚拟路径，不落盘）。
const SERVER_GATE_MESSAGE = "服务端运行时禁 import context 的 `.` 门";
{
  const files = ["apps/server", "apps/bot"].map((shell) => {
    const dir = path.join(ROOT, shell, "src/__fixture-tmp__");
    const barrel = path.join(dir, "barrelImport.ts");
    const gate = path.join(dir, "serverGateImport.ts");
    samples.set(
      barrel,
      'import { PerpsInfoRepository } from "@sigla/perps";\n\nexport const repository = PerpsInfoRepository;\n',
    );
    samples.set(
      gate,
      'import { PerpsInfoRepository } from "@sigla/perps/server";\n\nexport const repository = PerpsInfoRepository;\n',
    );
    return { shell, barrel, gate };
  });
  const hits = await lintMessagesByFile(files.flatMap(({ barrel, gate }) => [barrel, gate]));
  const gateHits = (file) =>
    (hits.get(file) ?? []).filter(
      (m) => m.severity === 2 && m.message.includes(SERVER_GATE_MESSAGE),
    );
  for (const { shell, barrel, gate } of files) {
    record(
      `${shell} import context 的 \`.\` 门必须报 error`,
      gateHits(barrel).length > 0,
      "block 12a 未触发（SERVER_RUNTIME_FILES 没罩到这个壳？）",
    );
    record(
      `${shell} import \`@sigla/perps/server\` 阴性对照必须零命中`,
      gateHits(gate).length === 0,
      `误报了：${gateHits(gate)
        .map((m) => m.message.slice(0, 30))
        .join(" | ")}`,
    );
  }
}

// ══ web 字号 / 圆角闸的捕获率（SIGLA-1851 落闸，SIGLA-1860 收尾为全仓 error，ADR-0223 决策 8）══════════
//
// 守三件事：
//   ① 捕获率：越梯字号与越档圆角的每种真实形态各占一行，在罩面内任一目录逐行断言 **error**（severity 2）。
//   ② 营销面：落地页 / 分享卡目录字号规则静默、圆角规则照常。
//   ③ 不误伤：角色梯、四档、颜色类、对齐类、`rounded-[inherit]`、同心派生档必须零命中。
const WEB_SCALE_PREFIX = "web-design-scale/";
const WEB_SCALE_FONT = "web-design-scale/no-off-ramp-font-size-class";
const WEB_SCALE_RADIUS = "web-design-scale/no-off-scale-radius-class";
const WEB_SCALE_TMP = "__fixture-tmp-web-scale__";
const WEB_SCALE_ERROR_DIR = path.join(ROOT, "apps/web/src/pages/prediction", WEB_SCALE_TMP);
const WEB_SCALE_MARKETING_DIR = path.join(ROOT, WEB_TYPE_RAMP_MARKETING_DIRS[0], WEB_SCALE_TMP);

// [label, 规则, 源码行]——每行恰一处违规，行号即断言锚点。
const WEB_SCALE_POSITIVE_LINES = [
  ["任意值 px 字号 text-[13px]", WEB_SCALE_FONT, 'export const a = "text-[13px] text-foreground";'],
  ["半像素任意值 text-[12.5px]", WEB_SCALE_FONT, 'export const b = "text-[12.5px]";'],
  ["默认字号类 text-xs", WEB_SCALE_FONT, 'export const c = "font-medium text-xs";'],
  ["变体前缀 + 默认类 md:text-sm", WEB_SCALE_FONT, 'export const d = "md:text-sm";'],
  ["important + 行高修饰 !text-lg/6", WEB_SCALE_FONT, 'export const e = "!text-lg/6";'],
  ["迁移期别名 text-2xs", WEB_SCALE_FONT, 'export const f = "text-2xs";'],
  ["括号 CSS 变量字号 text-(length:--x)", WEB_SCALE_FONT, 'export const g = "text-(length:--x)";'],
  ["变体表常量", WEB_SCALE_FONT, 'export const SIZE = { sm: "text-base" } as const;'],
  [
    "模板串片段",
    WEB_SCALE_FONT,
    'export const t = (on: boolean) => `px-2 text-[11px] ${on ? "" : ""}`;',
  ],
  ["派生档 rounded-lg", WEB_SCALE_RADIUS, 'export const h = "border rounded-lg";'],
  ["任意值圆角 rounded-[10px]", WEB_SCALE_RADIUS, 'export const i = "rounded-[10px]";'],
  ["裸 rounded（0.25rem）", WEB_SCALE_RADIUS, 'export const j = "rounded px-1";'],
  ["方向前缀 rounded-t-xl", WEB_SCALE_RADIUS, 'export const k = "rounded-t-xl";'],
  ["变体前缀 hover:rounded-md", WEB_SCALE_RADIUS, 'export const l = "hover:rounded-md";'],
  ["括号 CSS 变量圆角 rounded-(--r)", WEB_SCALE_RADIUS, 'export const m = "rounded-(--r)";'],
  ["迁移期别名 rounded-overlay", WEB_SCALE_RADIUS, 'export const n = "rounded-overlay";'],
  [
    "任意值里套 shadcn 变量 rounded-[var(--radius-sm,6px)]",
    WEB_SCALE_RADIUS,
    'export const o = "rounded-[var(--radius-sm,6px)]";',
  ],
  ["方括号变体 [&>div]:rounded-md", WEB_SCALE_RADIUS, 'export const p = "[&>div]:rounded-md";'],
  [
    "任意值断点 min-[1024px]:rounded-lg",
    WEB_SCALE_RADIUS,
    'export const q = "min-[1024px]:rounded-lg";',
  ],
  ["方括号变体 [&_p]:text-[13px]", WEB_SCALE_FONT, 'export const r = "[&_p]:text-[13px]";'],
  [
    "data 变体 data-[state=open]:text-sm",
    WEB_SCALE_FONT,
    'export const u = "data-[state=open]:text-sm";',
  ],
  ["className 属性", WEB_SCALE_RADIUS, 'export const J = () => <span className="rounded-2xl" />;'],
];
const WEB_SCALE_PROBE = WEB_SCALE_POSITIVE_LINES.map(([, , code]) => code).join("\n") + "\n";
const WEB_SCALE_CLEAN =
  'export const ramp = "text-caption text-label text-body text-body-lg text-title text-title-lg text-headline text-display-sm text-display text-display-lg";\n' +
  'export const radii = "rounded-control rounded-container rounded-surface rounded-full rounded-none rounded-overlay-item rounded-[inherit] rounded-t-surface md:rounded-b-container";\n' +
  'export const others = "text-foreground text-right text-[#ff0000] text-[var(--x)] text-small [&>div]:rounded-control data-[state=open]:text-body";\n' +
  "export const J = () => <span className={`text-body ${ramp} rounded-control`} />;\n";

const hasTsSource = (dir) =>
  fs.existsSync(dir) &&
  fs.readdirSync(dir, { recursive: true }).some((f) => /\.(ts|tsx)$/.test(String(f)));

for (const dir of WEB_TYPE_RAMP_MARKETING_DIRS) {
  record(
    `web 字号闸营销面豁免条目 ${dir} 必须存在且含源码`,
    hasTsSource(path.join(ROOT, dir)),
    "目录不存在或无 ts / tsx——删 / 挪目录要同批改 WEB_TYPE_RAMP_MARKETING_DIRS",
  );
}
{
  const errorProbe = path.join(WEB_SCALE_ERROR_DIR, "WebScaleProbe.tsx");
  const marketingProbe = path.join(WEB_SCALE_MARKETING_DIR, "WebScaleProbe.tsx");
  const cleanProbe = path.join(WEB_SCALE_ERROR_DIR, "WebScaleClean.tsx");
  for (const file of [errorProbe, marketingProbe]) samples.set(file, WEB_SCALE_PROBE);
  samples.set(cleanProbe, WEB_SCALE_CLEAN);

  const hits = await lintMessagesByFile([errorProbe, marketingProbe, cleanProbe]);
  const scaleMessages = (file) =>
    (hits.get(file) ?? []).filter((m) => m.ruleId?.startsWith(WEB_SCALE_PREFIX));

  WEB_SCALE_POSITIVE_LINES.forEach(([label, rule], i) => {
    const line = i + 1;
    const at = (file, severity) =>
      scaleMessages(file).some(
        (m) => m.ruleId === rule && m.line === line && m.severity === severity,
      );
    record(
      `web 字号 / 圆角闸必须报 error：${label}`,
      at(errorProbe, 2),
      `第 ${line} 行 ${rule} 未以 error 触发`,
    );
  });
  // 闸报红时必须点名 ADR 与修法（与仓内其他闸同款提示）。
  for (const [rule, fix] of [
    [WEB_SCALE_FONT, "text-body"],
    [WEB_SCALE_RADIUS, "rounded-control"],
  ]) {
    const sample = scaleMessages(errorProbe).find((m) => m.ruleId === rule)?.message ?? "";
    record(
      `${rule} 报错必须点名 ADR-0223 与修法`,
      sample.includes("ADR-0223") && sample.includes(fix),
      `报错文案缺 ADR / 修法：${sample.slice(0, 60)}`,
    );
  }
  const marketing = scaleMessages(marketingProbe);
  record(
    "营销面目录字号规则必须静默",
    !marketing.some((m) => m.ruleId === WEB_SCALE_FONT),
    `字号规则仍触发 ${marketing.filter((m) => m.ruleId === WEB_SCALE_FONT).length} 处`,
  );
  record(
    "营销面目录圆角规则必须照常",
    marketing.some((m) => m.ruleId === WEB_SCALE_RADIUS),
    "圆角规则被一并关掉了",
  );
  const clean = scaleMessages(cleanProbe);
  record(
    "web 字号 / 圆角闸阴性对照（角色梯 / 四档 / 颜色类 / inherit / 同心派生）必须零命中",
    clean.length === 0,
    `误报了：${clean.map((m) => `L${m.line} ${m.message.slice(0, 30)}`).join(" | ")}`,
  );
}

// ══ 桌面执行器目录禁 fs / child_process（ADR-0265 §1，SIGLA-2248）════════════════════════════
// 执行器不碰模型给的路径或命令：三种违规形态（`node:` 前缀的 fs、裸 child_process、`require("fs/promises")`）
// 必须各红一处；只用 `node:net`（relay 的 Unix socket）的阴性对照必须零命中。
const EXECUTOR_TMP = path.join(ROOT, "apps/desktop/src/executor/__fixture-tmp-executor__");
const EXECUTOR_BAN = "执行器目录禁用 fs 与 child_process";
{
  const badProbe = path.join(EXECUTOR_TMP, "probeBad.ts");
  const cleanProbe = path.join(EXECUTOR_TMP, "probeClean.ts");
  samples.set(
    badProbe,
    'import { readFileSync } from "node:fs";\n' +
      'import { spawn } from "child_process";\n' +
      'export const fsp: unknown = require("fs/promises");\n' +
      "export const used = [readFileSync, spawn];\n",
  );
  samples.set(
    cleanProbe,
    'import { createServer } from "node:net";\n\nexport const relayServer = createServer;\n',
  );
  const byFile = await lintMessagesByFile([badProbe, cleanProbe]);
  const banned = (byFile.get(badProbe) ?? []).filter(
    (m) => m.severity === 2 && m.message.includes(EXECUTOR_BAN),
  );
  for (const line of [1, 2, 3])
    record(
      `执行器目录违规样本 L${line} 必须报 error`,
      banned.some((m) => m.line === line),
      `第 ${line} 行没被拦（命中行：${banned.map((m) => m.line).join(",") || "无"}）`,
    );
  const clean = (byFile.get(cleanProbe) ?? []).filter((m) => m.severity === 2);
  record(
    "执行器目录阴性对照（node:net）必须零 error",
    clean.length === 0,
    `误报了：${clean.map((m) => `L${m.line} ${m.ruleId}`).join(" | ")}`,
  );
}

// ══ 平台运行时收口三闸（ADR-0323 §3，SIG-108）══════════════════════════════════════════════
// 三条独立 ruleId（platform-runtime-gates/*），各一份必红样本 + 阴性对照（虚拟路径，不落盘）：
//   ① `numberFormatConfig.set` 在 package 里必红；壳 boot 里、测试文件里必绿。
//   ② Worker 可达面（真实存在的 `contexts/account/src/server.ts` 可达文件）import registry 必红；
//      同包 `headless/`（不在可达集）必绿——证明罩面是「可达集」而非整包。
//   ③ shared-kernel `export const X = new …` / `create…()` 必红；导出类 / 工厂、白名单 `wsTap` 必绿。
{
  const RULE = (name) => `platform-runtime-gates/${name}`;
  const hitsOf = (byFile, file, rule) =>
    (byFile.get(file) ?? []).filter((m) => m.severity === 2 && m.ruleId === RULE(rule));

  const NF =
    'import { numberFormatConfig } from "@sigla/shared-kernel";\n\nnumberFormatConfig.set("1.234,56");\n';
  const nfPackage = path.join(ROOT, "packages/trade-settings/src/__fixture-tmp__/probe.ts");
  const nfBoot = path.join(ROOT, "apps/web/src/boot/__fixture-tmp__probe.ts");
  const nfTest = path.join(ROOT, "packages/trade-settings/src/__fixture-tmp__/probe.test.ts");
  for (const f of [nfPackage, nfBoot, nfTest]) samples.set(f, NF);

  // ② 取真实可达集里的一个文件路径造样本（虚拟内容覆盖，不改盘）；可达集变了也不会指空。
  const reachable = serverReachableFiles().find((f) =>
    f.startsWith("contexts/account/src/domain/"),
  );
  const REG =
    'import { platformRuntimeSlot } from "@sigla/runtime-registry";\n\nexport const slot = platformRuntimeSlot;\n';
  const regServer = path.join(ROOT, reachable ?? "contexts/account/src/server.ts");
  const regHeadless = path.join(ROOT, "contexts/account/src/headless/__fixture-tmp__probe.ts");
  samples.set(regServer, REG);
  samples.set(regHeadless, REG);

  const kernelNew = path.join(ROOT, "packages/shared-kernel/src/__fixture-tmp__/probeNew.ts");
  const kernelCreate = path.join(ROOT, "packages/shared-kernel/src/__fixture-tmp__/probeCreate.ts");
  const kernelClean = path.join(ROOT, "packages/shared-kernel/src/__fixture-tmp__/probeClean.ts");
  const kernelLocalExport = path.join(
    ROOT,
    "packages/shared-kernel/src/__fixture-tmp__/probeLocal.ts",
  );
  const kernelDefault = path.join(
    ROOT,
    "packages/shared-kernel/src/__fixture-tmp__/probeDefault.ts",
  );
  const nfAlias = path.join(ROOT, "packages/trade-settings/src/__fixture-tmp__/probeAlias.ts");
  samples.set(kernelNew, "class Probe {}\n\nexport const probe = new Probe();\n");
  samples.set(
    kernelLocalExport,
    "class Probe {}\n\nconst probe = new Probe();\n\nexport { probe as kernelProbe };\n",
  );
  samples.set(kernelDefault, "class Probe {}\n\nexport default new Probe();\n");
  samples.set(
    nfAlias,
    'import { numberFormatConfig as nf } from "@sigla/shared-kernel";\n\nnf.set("1.234,56");\nconst { set } = nf;\nexport const write = set;\n',
  );
  samples.set(
    kernelCreate,
    "function createProbe() {\n  return { n: 1 };\n}\n\nexport const probe: { n: number } = createProbe();\n",
  );
  samples.set(
    kernelClean,
    "export class Probe {}\n\nexport function createProbe() {\n  return new Probe();\n}\n\nclass WsTap {}\nexport const wsTap = new WsTap();\n",
  );

  const byFile = await lintMessagesByFile([
    nfPackage,
    nfBoot,
    nfTest,
    regServer,
    regHeadless,
    kernelNew,
    kernelCreate,
    kernelClean,
    kernelLocalExport,
    kernelDefault,
    nfAlias,
  ]);
  record(
    "① package 里 numberFormatConfig.set 必须报 error",
    hitsOf(byFile, nfPackage, "number-format-set-in-boot").length > 0,
    "number-format-set-in-boot 未触发",
  );
  record(
    "① 别名 import 的 `.set` 与解构取写口都必须报 error（L3 / L4）",
    [3, 4].every((line) =>
      hitsOf(byFile, nfAlias, "number-format-set-in-boot").some((m) => m.line === line),
    ),
    `命中行：${
      hitsOf(byFile, nfAlias, "number-format-set-in-boot")
        .map((m) => m.line)
        .join(",") || "无"
    }`,
  );
  record(
    "③ shared-kernel `const x = new …; export { x }` 必须报 error",
    hitsOf(byFile, kernelLocalExport, "no-module-instance-export").length > 0,
    "no-module-instance-export 未触发（本地导出形态）",
  );
  record(
    "③ shared-kernel `export default new …` 必须报 error",
    hitsOf(byFile, kernelDefault, "no-module-instance-export").length > 0,
    "no-module-instance-export 未触发（default 形态）",
  );
  record(
    "① 壳 boot 里 numberFormatConfig.set 必须零命中",
    hitsOf(byFile, nfBoot, "number-format-set-in-boot").length === 0,
    "boot 被误咬",
  );
  record(
    "① 测试文件里 numberFormatConfig.set 必须零命中",
    hitsOf(byFile, nfTest, "number-format-set-in-boot").length === 0,
    "测试被误咬",
  );
  record(
    "② Worker 可达集内的 account 文件必须存在",
    reachable !== undefined,
    "serverReachableFiles 没走到 contexts/account/src/domain/（可达集算空了？）",
  );
  record(
    "② Worker 可达文件 import registry 必须报 error",
    hitsOf(byFile, regServer, "no-registry-in-server").length > 0,
    `no-registry-in-server 未触发（样本 ${reachable}）`,
  );
  record(
    "② 可达集外的 headless import registry 必须零命中",
    hitsOf(byFile, regHeadless, "no-registry-in-server").length === 0,
    "headless 被误咬（罩面不是可达集？）",
  );
  record(
    "③ shared-kernel `export const = new` 必须报 error",
    hitsOf(byFile, kernelNew, "no-module-instance-export").length > 0,
    "no-module-instance-export 未触发（new）",
  );
  record(
    "③ shared-kernel `export const = create…()` 必须报 error",
    hitsOf(byFile, kernelCreate, "no-module-instance-export").length > 0,
    "no-module-instance-export 未触发（create）",
  );
  record(
    "③ 类 / 工厂导出与白名单 wsTap 必须零命中",
    hitsOf(byFile, kernelClean, "no-module-instance-export").length === 0,
    `误报了：${hitsOf(byFile, kernelClean, "no-module-instance-export")
      .map((m) => `L${m.line}`)
      .join(",")}`,
  );
}

// ══ 壳不吃 `/server` 门（ADR-0323 §5 落地注，SIG-111）═════════════════════════════════════════
// 独立 ruleId `shell-no-server-gate/no-server-gate`：web / mobile 壳生产文件 import `@sigla/x/server`（静态 /
// 再导出 / 动态 import）必红；同内容在测试文件、apps/desktop 必绿；`/shell` 门必绿。
{
  const RULE = "shell-no-server-gate/no-server-gate";
  const hitsOf = (byFile, file) =>
    (byFile.get(file) ?? []).filter((m) => m.severity === 2 && m.ruleId === RULE);
  const SERVER =
    'import { builderFeeField } from "@sigla/account/server";\nexport { userApiError } from "@sigla/users/server";\nexport const lazy = () => import("@sigla/wallet/server");\nexport const field = builderFeeField;\n';
  const SHELL =
    'import { builderFeeField } from "@sigla/account/shell";\n\nexport const field = builderFeeField;\n';
  const webProd = path.join(ROOT, "apps/web/src/__fixture-tmp__/probeServer.ts");
  const mobileProd = path.join(ROOT, "apps/mobile/src/__fixture-tmp__/probeServer.ts");
  const webTest = path.join(ROOT, "apps/web/src/__fixture-tmp__/probeServer.test.ts");
  const desktop = path.join(ROOT, "apps/desktop/src/__fixture-tmp__/probeServer.ts");
  const webShell = path.join(ROOT, "apps/web/src/__fixture-tmp__/probeShell.ts");
  for (const f of [webProd, mobileProd, webTest, desktop]) samples.set(f, SERVER);
  samples.set(webShell, SHELL);
  const byFile = await lintMessagesByFile([webProd, mobileProd, webTest, desktop, webShell]);
  record(
    "web 壳生产文件 import / 再导出 / 动态 import `/server` 三处都必须报 error（L1 / L2 / L3）",
    [1, 2, 3].every((line) => hitsOf(byFile, webProd).some((m) => m.line === line)),
    `命中行：${
      hitsOf(byFile, webProd)
        .map((m) => m.line)
        .join(",") || "无"
    }`,
  );
  record(
    "mobile 壳生产文件 import `/server` 必须报 error",
    hitsOf(byFile, mobileProd).length > 0,
    "shell-no-server-gate 未触发",
  );
  for (const [label, file] of [
    ["壳测试文件", webTest],
    ["apps/desktop", desktop],
    ["`/shell` 门", webShell],
  ])
    record(
      `${label} 阴性对照必须零 ${RULE}`,
      hitsOf(byFile, file).length === 0,
      `误报了：${hitsOf(byFile, file)
        .map((m) => `L${m.line}`)
        .join(",")}`,
    );
}

// ── 两壳收敛（ADR-0331 §2 §4，SIG-150）：壳内 ×100 单位换算 + context 非 headless 层 lingui ────────
// 独立 ruleId `shell-convergence/*`。×100 闸自带 baseline 额度：先用 `SHELL_PERCENT_UNIT_BASELINE=off` 验「全报」，
// 再切一份临时 baseline 验「额度内放行 / 超额报错 / 低于额度报过期」，全程不碰真实 baseline。
{
  const PERCENT = "shell-convergence/no-percent-unit-math";
  const LINGUI = "shell-convergence/no-lingui-outside-headless";
  const hitsOf = (byFile, file, ruleId) =>
    (byFile.get(file) ?? []).filter((m) => m.severity === 2 && m.ruleId === ruleId);
  const MATH =
    'import { safeBN } from "@sigla/shared-kernel";\n\nexport const a = (r: string) => safeBN(r).times(100);\nexport const b = (r: string) => safeBN(r).multipliedBy(100);\nexport const c = (p: string) => safeBN(p).div(100);\nexport const d = (n: number) => n * 100;\n';
  const CLEAN =
    'import { formatRatioPercent } from "@sigla/shared-kernel";\n\nexport const e = (r: string) => formatRatioPercent(r, 2);\nexport const f = (n: number) => n * 10;\n';
  const webProd = path.join(ROOT, "apps/web/src/__fixture-tmp__/probePercent.ts");
  const mobileProd = path.join(ROOT, "apps/mobile/src/__fixture-tmp__/probePercent.ts");
  const mobileApp = path.join(ROOT, "apps/mobile/app/__fixture-tmp__/probePercent.ts");
  const webTest = path.join(ROOT, "apps/web/src/__fixture-tmp__/probePercent.test.ts");
  const clean = path.join(ROOT, "apps/web/src/__fixture-tmp__/probePercentClean.ts");
  const context = path.join(ROOT, "contexts/perps/src/domain/__fixture-tmp__/probePercent.ts");
  for (const f of [webProd, mobileProd, mobileApp, webTest, context]) samples.set(f, MATH);
  samples.set(clean, CLEAN);

  const priorBaseline = process.env.SHELL_PERCENT_UNIT_BASELINE;
  process.env.SHELL_PERCENT_UNIT_BASELINE = "off";
  const byFile = await lintMessagesByFile([
    webProd,
    mobileProd,
    mobileApp,
    webTest,
    clean,
    context,
  ]);
  record(
    "web 壳新增 `.times(100)` / `.multipliedBy(100)` / `.div(100)` / `* 100` 四处都必须报红",
    [3, 4, 5, 6].every((line) => hitsOf(byFile, webProd, PERCENT).some((m) => m.line === line)),
    `命中行：${
      hitsOf(byFile, webProd, PERCENT)
        .map((m) => m.line)
        .join(",") || "无"
    }`,
  );
  record(
    "mobile `src/**` 与 `app/**` 新增 ×100 都必须报红",
    hitsOf(byFile, mobileProd, PERCENT).length === 4 &&
      hitsOf(byFile, mobileApp, PERCENT).length === 4,
    "shell-convergence/no-percent-unit-math 在 mobile 未触发",
  );
  for (const [label, file] of [
    ["壳测试文件", webTest],
    ["context（不在壳罩面）", context],
    ["`formatRatioPercent` 与 `* 10` 合规写法", clean],
  ])
    record(
      `${label} 阴性对照必须零 ${PERCENT}`,
      hitsOf(byFile, file, PERCENT).length === 0,
      `误报了：${hitsOf(byFile, file, PERCENT)
        .map((m) => `L${m.line}`)
        .join(",")}`,
    );

  // 额度逻辑：临时 baseline 给 webProd 冻 3 处（共 4 处）→ 只报第 4 处；给 5 处 → 报「baseline 过期」。
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shell-percent-baseline-"));
  try {
    const writeBaseline = (n) => {
      const file = path.join(tmpDir, `baseline-${n}.json`);
      fs.writeFileSync(
        file,
        JSON.stringify({ violations: { "apps/web/src/__fixture-tmp__/probePercent.ts": n } }),
      );
      return file;
    };
    process.env.SHELL_PERCENT_UNIT_BASELINE = writeBaseline(3);
    const within = hitsOf(await lintMessagesByFile([webProd]), webProd, PERCENT);
    record(
      "baseline 额度 3 / 实有 4：只报超出的第 4 处（存量放行，新增即红）",
      within.length === 1 && within[0].line === 6,
      `命中行：${within.map((m) => m.line).join(",") || "无"}`,
    );
    process.env.SHELL_PERCENT_UNIT_BASELINE = writeBaseline(5);
    const stale = hitsOf(await lintMessagesByFile([webProd]), webProd, PERCENT);
    record(
      "baseline 额度 5 / 实有 4：报「baseline 过期」（删了违规不删 baseline 行必红）",
      stale.length === 1 && stale[0].message.includes("baseline 过期"),
      `命中：${stale.map((m) => m.message).join("|") || "无"}`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (priorBaseline === undefined) delete process.env.SHELL_PERCENT_UNIT_BASELINE;
    else process.env.SHELL_PERCENT_UNIT_BASELINE = priorBaseline;
  }

  // lingui 边界：domain / application / infrastructure / index.ts / server.ts 红；headless 与壳绿。
  const LINGUI_SRC =
    'import { msg } from "@lingui/core/macro";\nimport type { I18n } from "@lingui/core";\nexport { t } from "@lingui/react";\nexport const lazy = () => import("@lingui/react/macro");\nexport const m = msg`x`;\nexport type T = I18n;\n';
  const layers = {
    domain: path.join(ROOT, "contexts/bot/src/domain/__fixture-tmp__/probeLingui.ts"),
    application: path.join(ROOT, "contexts/bot/src/application/__fixture-tmp__/probeLingui.ts"),
    infrastructure: path.join(
      ROOT,
      "contexts/bot/src/infrastructure/__fixture-tmp__/probeLingui.ts",
    ),
    index: path.join(ROOT, "contexts/bot/src/index.ts"),
    server: path.join(ROOT, "contexts/bot/src/server.ts"),
  };
  const headless = path.join(ROOT, "contexts/bot/src/headless/__fixture-tmp__/probeLingui.ts");
  const shellFile = path.join(ROOT, "apps/web/src/__fixture-tmp__/probeLingui.ts");
  const pushRender = path.join(
    ROOT,
    "contexts/notifications/src/domain/__fixture-tmp__/probeLingui.ts",
  );
  for (const f of [...Object.values(layers), headless, shellFile, pushRender])
    samples.set(f, LINGUI_SRC);
  const linguiByFile = await lintMessagesByFile([
    ...Object.values(layers),
    headless,
    shellFile,
    pushRender,
  ]);
  record(
    "domain 里 import / 再导出 / 动态 import `@lingui/*` 四处都必须报红（L1–L4）",
    [1, 2, 3, 4].every((line) =>
      hitsOf(linguiByFile, layers.domain, LINGUI).some((m) => m.line === line),
    ),
    `命中行：${
      hitsOf(linguiByFile, layers.domain, LINGUI)
        .map((m) => m.line)
        .join(",") || "无"
    }`,
  );
  for (const layer of ["application", "infrastructure", "index", "server"])
    record(
      `${layer} 层 import \`@lingui/*\` 必须报红`,
      hitsOf(linguiByFile, layers[layer], LINGUI).length > 0,
      `${LINGUI} 在 ${layer} 未触发`,
    );
  for (const [label, file] of [
    ["context `headless/`", headless],
    ["壳", shellFile],
    ["notifications domain（服务端渲染推送的唯一豁免）", pushRender],
  ])
    record(
      `${label} 阴性对照必须零 ${LINGUI}`,
      hitsOf(linguiByFile, file, LINGUI).length === 0,
      `误报了：${hitsOf(linguiByFile, file, LINGUI)
        .map((m) => `L${m.line}`)
        .join(",")}`,
    );
}

// ══ 契约门依赖闸（ADR-0319 §1，SIG-73）══════════════════════════════════════════════════════════
// 独立 ruleId `contract-boundary/contract-boundary`（SIG-77 起 error）：`contexts/<ctx>/src/contract/**` import 领域相对路径 /
// 别的 context 的 `/server` / contract-kit 的 `/hono` 必报；zod、contract-kit `.` 门、别的 `/contract`、树内相对路径必不报；
// contract 树外的文件同样内容不报。
{
  const RULE = "contract-boundary/contract-boundary";
  const hitsOf = (byFile, file) =>
    (byFile.get(file) ?? []).filter((m) => m.severity === 2 && m.ruleId === RULE);
  const BAD =
    'import type { VerifiedSession } from "../domain/user.types";\nexport { verifySession } from "@sigla/users/server";\nexport const lazy = () => import("@sigla/contract-kit/hono");\nexport type { VerifiedSession };\n';
  const GOOD =
    'import { defineEndpoint } from "@sigla/contract-kit";\nimport { z } from "zod";\nimport type { SessionRpcContract } from "@sigla/users/contract";\nimport { USER_API_BASE } from "./base";\n\nexport const probe = { defineEndpoint, z, USER_API_BASE };\nexport type { SessionRpcContract };\n';
  const bad = path.join(ROOT, "contexts/users/src/contract/__fixtureBad.ts");
  const good = path.join(ROOT, "contexts/users/src/contract/__fixtureGood.ts");
  const outside = path.join(ROOT, "contexts/users/src/application/__fixtureOutside.ts");
  samples.set(bad, BAD);
  samples.set(good, GOOD);
  samples.set(outside, BAD);
  const byFile = await lintMessagesByFile([bad, good, outside]);
  record(
    "contract 树 import 领域相对路径 / `/server` / contract-kit `/hono` 三处都必须报（L1 / L2 / L3）",
    [1, 2, 3].every((line) => hitsOf(byFile, bad).some((m) => m.line === line)),
    `命中行：${
      hitsOf(byFile, bad)
        .map((m) => m.line)
        .join(",") || "无"
    }`,
  );
  for (const [label, file] of [
    ["zod / contract-kit `.` 门 / 其它 `/contract` / 树内相对路径", good],
    ["contract 树外的文件", outside],
  ])
    record(
      `${label} 阴性对照必须零 ${RULE}`,
      hitsOf(byFile, file).length === 0,
      `误报了：${hitsOf(byFile, file)
        .map((m) => `L${m.line}`)
        .join(",")}`,
    );
}

// 清理后必须回到绿——否则说明样本残留污染了工作树。
const after = probe("__never__");
record("清理后探针必须回绿", !after.red, "临时样本可能有残留");

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(`\n❌ 目录纪律护栏捕获率异常（${failures.length}/${checks.length} 项失败）：\n`);
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "\n护栏「指着东西」（arch-glob-coverage 绿）不等于「咬得动」。\n" +
      "规则逻辑改动后必须让本探针重新变绿，否则护栏是哑的。\n",
  );
  process.exit(1);
}

console.log(
  `\n✅ 目录纪律护栏捕获率 OK：${checks.length}/${checks.length} 项（含 1 项阴性对照）。`,
);
