#!/usr/bin/env node
// Berth → Sigo 组件完整性审计（SIGO-22）。
//
// 遍历 Berth 源仓库的 web uikit、widgets 与 mobile ui 生产文件，核对 Sigo 是否
// 有对应实现、公开导出，或已在 EXCLUSIONS 中登记业务 / 品牌 / 开发工具排除理由。
// 用法：node tooling/design-system/audit.mjs [--source <berth 仓库>] [--json]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const sourceIndex = args.indexOf("--source");
const SOURCE = sourceIndex >= 0 ? args[sourceIndex + 1] : process.env.BERTH_SOURCE;
const JSON_OUT = args.includes("--json");

if (!SOURCE || !existsSync(join(SOURCE, "packages/uikit/src"))) {
  console.error("用法：node tooling/design-system/audit.mjs --source <berth 仓库路径>");
  process.exit(2);
}

const WEB_LAYERS = ["ui", "patterns", "chart", "motion", "hooks", "lib"];
const MOBILE_LAYERS = ["foundation", "primitives", "patterns", "infra", "trading"];

/** 业务 / 品牌 / 开发工具 / 应用装配排除：源项 → 理由。 */
const WEB_EXCLUSIONS = {
  "ui/asset-avatar": "资产符号与涨跌配色，Berth 业务",
  "ui/buy-sell-button": "买入 / 卖出交易动作，父票排除业务组件",
  "ui/hold-button": "依赖 @sigla/trade-settings 长按确认；mobile 通用长按已另建",
  "ui/locale-provider": "i18n 文案注入应用装配",
  "ui/logo-loading": "Berth 品牌加载件",
  "ui/side-badge": "BUY / SELL / LONG / SHORT 交易徽标",
  "patterns/templates": "Storybook 组合示例，不是组件",
  chart: "图表件无壳层消费者，SIGO-91 移除（含 recharts 依赖与 chart-* token）",
  "ui/chart": "recharts 容器无壳层消费者，SIGO-91 移除",
  "patterns/stat-tile": "统计格无壳层消费者，SIGO-91 随图表件移除",
};

/** 重命名 / 合并：源项 → Sigo 相对路径。 */
const WEB_ALIASES = {
  "motion/tokens.generated": "motion/tokens",
};

/** widgets 业务 / 应用装配排除：源项前缀 → 理由。 */
const WIDGETS_EXCLUSIONS = {
  "buy-sell-toggle": "买入 / 卖出方向切换，Berth 交易业务",
  chat: "web 聊天组件依赖 Berth @sigla/chat-kernel AST；Sigo web 无聊天消费面，mobile 通用件已单独迁入",
  "order-book": "盘口 / 成交深度，Berth 交易业务",
  tradingview: "TradingView 图表集成，Berth 行情业务",
  MarketStatCell: "行情统计单元格，Berth 交易业务",
};

/** widgets 通用组件 → Sigo 相对路径（含层前缀，复用 web 检查）。 */
const WIDGETS_TARGETS = {
  "ratio-slider/RatioSlider": "ui/ratio-slider",
};

/** SIGO-91：图表 / 地址 / 统计件在 Sigo 壳里没有消费者，整组移除。 */
const REMOVED_BY_SIGO_91 = "图表 / 地址 / 统计件无壳层消费者，SIGO-91 移除";

/** mobile 公开导出名排除（源 index.ts 的符号）。 */
const MOBILE_EXPORT_EXCLUSIONS = {
  PercentSlider: REMOVED_BY_SIGO_91,
  PERCENT_NOTCHES: REMOVED_BY_SIGO_91,
  clampPercent: REMOVED_BY_SIGO_91,
  notchInBand: REMOVED_BY_SIGO_91,
  positionToPercent: REMOVED_BY_SIGO_91,
  snapToNotch: REMOVED_BY_SIGO_91,
  Stat: REMOVED_BY_SIGO_91,
  StatSize: REMOVED_BY_SIGO_91,
  StatTone: REMOVED_BY_SIGO_91,
  StatVariant: REMOVED_BY_SIGO_91,
  CopyableAddress: REMOVED_BY_SIGO_91,
  checksumAddress: REMOVED_BY_SIGO_91,
  shortAddress: REMOVED_BY_SIGO_91,
  Blockie: REMOVED_BY_SIGO_91,
  AreaCurve: REMOVED_BY_SIGO_91,
  areaCurvePoints: REMOVED_BY_SIGO_91,
  pointsToAreaPath: REMOVED_BY_SIGO_91,
  pointsToPolyline: REMOVED_BY_SIGO_91,
  CurvePoint: REMOVED_BY_SIGO_91,
  Sparkline: REMOVED_BY_SIGO_91,
  ScrubCrosshair: REMOVED_BY_SIGO_91,
  ScrubDot: REMOVED_BY_SIGO_91,
  ScrubReadout: REMOVED_BY_SIGO_91,
  ScrubTimestamp: REMOVED_BY_SIGO_91,
  ScrubTrack: REMOVED_BY_SIGO_91,
  ScrubTrackPoint: REMOVED_BY_SIGO_91,
  useChartScrubGesture: REMOVED_BY_SIGO_91,
  NO_HIT: REMOVED_BY_SIGO_91,
  hitTestPlotX: REMOVED_BY_SIGO_91,
  nearestPointIndexByX: REMOVED_BY_SIGO_91,
  scrubValueAt: REMOVED_BY_SIGO_91,
  stackReadoutY: REMOVED_BY_SIGO_91,
  stackReadoutYByAnchor: REMOVED_BY_SIGO_91,
  ScrubPlotBox: REMOVED_BY_SIGO_91,
  ScrubPoint: REMOVED_BY_SIGO_91,
  ScrubStackLimits: REMOVED_BY_SIGO_91,
  fixedColors: "固定业务色板（奖牌 / 网络 / 币种 / 预测），Sigo 无对应业务",
  SignedTone: "涨跌方向 tone 词表，已改为通用状态色",
  MarketListEmpty: "已改名 ListEmpty 迁入",
  TradeIcon: "Berth 交易导航图标，Sigo 用自己的图标",
  NavIconProps: "仅 TradeIcon 使用",
  ArrowPair: "涨跌方向箭头对，交易业务",
  CandlePreview: "涨跌配色蜡烛预览，交易业务",
  ChangeBadge: "行情涨跌幅徽标，交易业务",
  ChangeBadgeTone: "行情涨跌幅徽标类型",
  Coin: "币种图标，资产业务",
  ChatAssetCard: "聊天资产卡（持仓 / 挂单 / 行情），交易业务",
  SignedText: "盈亏 / 涨跌符号色，交易业务",
  SignedTextSize: "盈亏 / 涨跌符号色类型",
  SideToggle: "买卖方向切换，交易业务",
  useLongPressCopyAddress: "账户地址业务；通用 useCopy 已迁入",
  PUSH_HEADER_BASE_OPTIONS: "expo-router 原生导航头，Sigo 无导航栈",
  useHeaderOverlap: "测量原生导航头遮挡，Sigo 两端 in-page JS 页头",
};

/** mobile 路径排除（目录 / 文件相对 apps/mobile/src/ui）。 */
const MOBILE_PATH_EXCLUSIONS = {
  "gallery-kit": "组件 Gallery 开发工具，不进产品",
  gallery: "Gallery 页面开发工具，不进产品",
  testing: "测试替身开发工具，不进产品",
  "foundation/fixedColors": "固定业务色板，Sigo 无对应业务",
  "infra/use-long-press-copy-address": "账户地址业务；通用 useCopy 已迁入",
  "infra/screen/headerOverlap": "原生导航头遮挡测量，Sigo 无导航栈",
  "primitives/nav-icons": "Berth 交易导航图标，Sigo 用自己的图标",
  "trading/arrow-pair": "涨跌方向箭头对，交易业务",
  "trading/candle-preview": "涨跌配色蜡烛预览，交易业务",
  "trading/change-badge": "行情涨跌幅徽标，交易业务",
  "trading/chat-asset-card": "聊天资产卡（持仓 / 挂单 / 行情），交易业务",
  "trading/coin": "币种图标，资产业务",
  "trading/side-toggle": "买卖方向切换，交易业务",
  "trading/signed-text": "盈亏 / 涨跌符号色，交易业务",
  "infra/sheet/nativeSheetFake": "原生 sheet 测试替身，不进产品",
  "infra/pull-refresh-control/pullRefreshTestUtils": "组件测试工具，不进产品",
  "patterns/choice-sheet/choiceSheetTestFake": "组件测试替身，不进产品",
  "patterns/skeleton-list/skeletonListTestFake": "组件测试替身，不进产品",
  "primitives/area-curve": REMOVED_BY_SIGO_91,
  "primitives/blockie": REMOVED_BY_SIGO_91,
  "primitives/chart-scrub-layer": REMOVED_BY_SIGO_91,
  "primitives/copyable-address": REMOVED_BY_SIGO_91,
  "primitives/percent-slider": REMOVED_BY_SIGO_91,
  "primitives/sparkline": REMOVED_BY_SIGO_91,
  "trading/stat": REMOVED_BY_SIGO_91,
};

/** mobile 路径别名：源 → Sigo。 */
const MOBILE_PATH_ALIASES = {
  "primitives/market-list-empty/MarketListEmpty": "primitives/list-empty/ListEmpty",
};

/** 平台后缀文件允许用无后缀基实现替代。 */
const PLATFORM_SUFFIXES = [".ios", ".android", ".native", ".web"];

function walk(dir, base = dir) {
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith(".") && entry.name !== "node_modules")
    .sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, base));
    else files.push(relative(base, full).replaceAll("\\", "/"));
  }
  return files;
}

function isProductionSource(path) {
  return (
    /\.(ts|tsx)$/.test(path) &&
    !path.endsWith(".d.ts") &&
    !/\.(test|spec|gallery|card)\.tsx?$/.test(path) &&
    !/(^|\/)(index|testing)\.tsx?$/.test(path)
  );
}

function read(path) {
  return readFileSync(path, "utf8");
}

function exportNames(text) {
  const names = new Set();
  for (const match of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of match[1].split(",")) {
      const cleaned = part.trim().replace(/^type\s+/, "");
      const name = cleaned
        .split(/\s+as\s+/)
        .pop()
        ?.trim();
      if (name) names.add(name);
    }
  }
  for (const match of text.matchAll(
    /export\s+(?:declare\s+)?(?:const|function|interface|type|class)\s+([A-Za-z0-9_]+)/g,
  )) {
    names.add(match[1]);
  }
  return names;
}

function webExclusion(item) {
  for (const [prefix, reason] of Object.entries(WEB_EXCLUSIONS)) {
    if (item === prefix || item.startsWith(`${prefix}/`)) return reason;
  }
  return undefined;
}

function webResult(item) {
  const reason = webExclusion(item);
  if (reason) return { status: "excluded", reason };
  const target = WEB_ALIASES[item] ?? item;
  const [layer, name] = target.split("/");
  const dir = layer === "ui" ? join(ROOT, "apps/web/src/ui") : join(ROOT, "apps/web/src/ui", layer);
  const candidates = [
    join(dir, `${name}.tsx`),
    join(dir, `${name}.ts`),
    join(dir, name, "index.tsx"),
    join(dir, name, "index.ts"),
  ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) return { status: "missing", target };
  return { status: "migrated", target };
}

function webExported(item) {
  const target = WEB_ALIASES[item] ?? item;
  const [layer, name] = target.split("/");
  if (layer === "ui") {
    const index = read(join(ROOT, "apps/web/src/ui/index.ts"));
    return (
      index.includes(`"./${name}.js"`) ||
      index.includes(`from "./${name}.js"`) ||
      index.includes(`"./${name}/index.js"`) ||
      index.includes(`from "./${name}/index.js"`)
    );
  }
  if (layer === "patterns") {
    return read(join(ROOT, "apps/web/src/ui/patterns/index.ts")).includes(`"./${name}.js"`);
  }
  if (layer === "chart" || layer === "motion") {
    return read(join(ROOT, "apps/web/src/ui", layer, "index.ts")).includes(`"./${name}.js"`);
  }
  if (layer === "hooks" || layer === "lib") {
    return read(join(ROOT, "apps/web/src/ui/index.ts")).includes(`/${layer}/${name}.js"`);
  }
  return false;
}

const webItems = [];
for (const layer of WEB_LAYERS) {
  const dir = join(SOURCE, "packages/uikit/src", layer);
  for (const file of walk(dir)) {
    if (!isProductionSource(file)) continue;
    const item = `${layer}/${file.replace(/\.tsx?$/, "")}`;
    webItems.push({ item, ...webResult(item), exported: webExported(item) });
  }
}

function widgetsResult(item) {
  const key = item.replace(/\.tsx?$/, "");
  for (const [prefix, reason] of Object.entries(WIDGETS_EXCLUSIONS)) {
    if (key === prefix || key.startsWith(`${prefix}/`)) {
      return { status: "excluded", reason };
    }
  }
  const target = WIDGETS_TARGETS[key];
  if (!target) return { status: "missing", target: key };
  return { ...webResult(target), target, exported: webExported(target) };
}

const widgetsItems = [];
for (const file of walk(join(SOURCE, "packages/widgets/src"))) {
  if (!isProductionSource(file)) continue;
  widgetsItems.push({ item: file.replace(/\.tsx?$/, ""), ...widgetsResult(file) });
}

const mobileRoot = join(SOURCE, "apps/mobile/src/ui");
const herdMobileRoot = join(ROOT, "apps/mobile/src/ui");
const mobileIndex = read(join(herdMobileRoot, "index.ts"));
const mobileExports = exportNames(mobileIndex);

function mobilePathResult(path) {
  const extMatch = /\.(tsx?|d\.ts)$/.exec(path);
  if (!extMatch) return existsSync(join(herdMobileRoot, path));
  const stem = path.slice(0, -extMatch[0].length);
  const ext = extMatch[0];
  const candidates = [`${stem}${ext}`];
  for (const suffix of PLATFORM_SUFFIXES) {
    if (stem.endsWith(suffix)) candidates.push(`${stem.slice(0, -suffix.length)}${ext}`);
  }
  candidates.push(`${stem}.tsx`, `${stem}.ts`);
  return candidates.some((candidate) => existsSync(join(herdMobileRoot, candidate)));
}

function mobileExclusion(key) {
  for (const [prefix, reason] of Object.entries(MOBILE_PATH_EXCLUSIONS)) {
    if (key === prefix || key.startsWith(`${prefix}/`)) return reason;
  }
  return undefined;
}

function mobileAlias(item) {
  for (const [prefix, targetPrefix] of Object.entries(MOBILE_PATH_ALIASES)) {
    if (item === prefix || item.startsWith(prefix)) {
      return `${targetPrefix}${item.slice(prefix.length)}`;
    }
  }
  return item;
}

const mobileItems = [];
for (const layer of MOBILE_LAYERS) {
  const dir = join(mobileRoot, layer);
  if (!existsSync(dir)) continue;
  const paths = walk(dir).filter(isProductionSource);
  for (const path of paths) {
    const item = `${layer}/${path}`;
    const key = item.replace(/\.(tsx?|d\.ts)$/, "");
    const target = mobileAlias(item);
    const aliasUsed = target !== item;
    const reason = aliasUsed ? undefined : mobileExclusion(key);
    if (reason) mobileItems.push({ item, status: "excluded", reason });
    else {
      mobileItems.push({
        item,
        status: mobilePathResult(target) ? "migrated" : "missing",
        target,
      });
    }
  }
}

const berthExports = exportNames(read(join(mobileRoot, "index.ts")));
const missingExports = [...berthExports].filter(
  (name) => !mobileExports.has(name) && !MOBILE_EXPORT_EXCLUSIONS[name],
);
const undocumentedExports = [...berthExports].filter(
  (name) => MOBILE_EXPORT_EXCLUSIONS[name] && mobileExports.has(name),
);
const unusedExportExclusions = Object.keys(MOBILE_EXPORT_EXCLUSIONS).filter(
  (name) => !berthExports.has(name),
);
const excludedExportNames = [...berthExports].filter((name) => MOBILE_EXPORT_EXCLUSIONS[name]);

const webMissing = webItems.filter(
  (entry) => entry.status === "missing" || (entry.status === "migrated" && !entry.exported),
);
const widgetsMissing = widgetsItems.filter(
  (entry) => entry.status === "missing" || (entry.status === "migrated" && !entry.exported),
);
const mobileMissing = mobileItems.filter((entry) => entry.status === "missing");

const summary = {
  source: SOURCE,
  web: {
    total: webItems.length,
    migrated: webItems.filter((entry) => entry.status === "migrated").length,
    excluded: webItems.filter((entry) => entry.status === "excluded").length,
    missing: webMissing.length,
  },
  widgets: {
    total: widgetsItems.length,
    migrated: widgetsItems.filter((entry) => entry.status === "migrated").length,
    excluded: widgetsItems.filter((entry) => entry.status === "excluded").length,
    missing: widgetsMissing.length,
  },
  mobile: {
    total: mobileItems.length,
    migrated: mobileItems.filter((entry) => entry.status === "migrated").length,
    excluded: mobileItems.filter((entry) => entry.status === "excluded").length,
    missing: mobileMissing.length,
    publicExports: berthExports.size,
    migratedExports: berthExports.size - excludedExportNames.length,
    excludedExports: excludedExportNames.length,
    undocumented: missingExports.length,
  },
};

if (JSON_OUT) {
  console.log(
    JSON.stringify(
      {
        summary,
        webMissing,
        widgetsMissing,
        mobileMissing,
        missingExports,
        undocumentedExports,
        unusedExportExclusions,
      },
      null,
      2,
    ),
  );
} else {
  console.log(
    `web ${summary.web.total} 项：已迁入 ${summary.web.migrated} / 排除 ${summary.web.excluded} / 缺口 ${summary.web.missing}`,
  );
  console.log(
    `widgets ${summary.widgets.total} 项：已迁入 ${summary.widgets.migrated} / 排除 ${summary.widgets.excluded} / 缺口 ${summary.widgets.missing}`,
  );
  console.log(
    `mobile ${summary.mobile.total} 项：已迁入 ${summary.mobile.migrated} / 排除 ${summary.mobile.excluded} / 缺口 ${summary.mobile.missing}`,
  );
  console.log(
    `mobile 公开导出 ${summary.mobile.publicExports} 个：已覆盖 ${summary.mobile.migratedExports} / 登记排除 ${summary.mobile.excludedExports} / 缺口 ${summary.mobile.undocumented}`,
  );
  for (const entry of webMissing) console.log(`  缺口 web ${entry.item} → ${entry.target ?? ""}`);
  for (const entry of widgetsMissing)
    console.log(`  缺口 widgets ${entry.item} → ${entry.target ?? ""}`);
  for (const entry of mobileMissing)
    console.log(`  缺口 mobile ${entry.item} → ${entry.target ?? ""}`);
  for (const name of missingExports) console.log(`  缺口 mobile export ${name}`);
  for (const name of undocumentedExports)
    console.log(`  多余排除 ${name}：Sigo 已导出，应删除排除项`);
  for (const name of unusedExportExclusions)
    console.log(`  多余排除 ${name}：源仓库未导出该名字，应删除排除项`);
}

process.exit(
  webMissing.length +
    widgetsMissing.length +
    mobileMissing.length +
    missingExports.length +
    undocumentedExports.length +
    unusedExportExclusions.length >
    0
    ? 1
    : 0,
);
