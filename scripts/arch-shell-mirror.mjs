#!/usr/bin/env node
// 两壳同名镜像文件闸（ADR-0331 §1，SIG-150）。
//
// 规则：`apps/web/src/**` 与 `apps/mobile/{src,app}/**` 里出现同 basename 的非测试 `.ts` 即红。
// 两壳共用的非 JSX 逻辑（视图模型 / 表单校验 / 事件分类 / 文案表）一律进所属 context 的 `headless/`，
// 不再各写一份靠注释「同 web / 镜像 web」同步。`.tsx` 不查：渲染器两壳同名是正常的。
//
// 排除：`*.test.ts` / `*.spec.ts` / `*.d.ts` / `*.gen.ts` / `*.gallery.ts` / `*.stories.ts`。
// 豁免：平台适配件白名单（两壳实现本来就不同），逐条写理由，cap = 20。
//
// 存量冻结在 `scripts/arch-shell-mirror.baseline.json`（按 basename 列），双向棘轮：
//   - 新增同名文件（不在白名单也不在 baseline）→ 红；
//   - 删了违规（两边不再同名）而 baseline 行还在 → 红「baseline 过期」，逼着同步收紧；
//   - `--update-baseline` 只许减不许增。
// 各域批次清零后，收尾票删本脚本的 baseline 机制（ADR-0331 §7）。
//
// 用法：node scripts/arch-shell-mirror.mjs [--update-baseline | --self-test]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_ROOTS = ["apps/web/src"];
const MOBILE_ROOTS = ["apps/mobile/src", "apps/mobile/app"];
const BASELINE_PATH = path.join(ROOT, "scripts/arch-shell-mirror.baseline.json");
const WHITELIST_CAP = 20;
const EXCLUDED_DIRS = new Set(["node_modules", ".expo", "dist", "build", ".vite"]);
const EXCLUDED_SUFFIX = /\.(test|spec|gen|gallery|stories)\.ts$|\.d\.ts$/;

/**
 * 平台适配件白名单：basename → 理由。两壳实现本来就不同，同名是约定而非复制。
 * cap 20；加一条要写清「为什么两边实现必然不同」，能抽进 context `headless/` 的不算平台适配件。
 */
export const PLATFORM_WHITELIST = {
  "index.ts": "目录 barrel：每个目录各有一份，basename 相同不代表内容镜像",
  "platformRuntime.ts":
    "boot 期把本壳的 signer / storage / transport 绑进 runtime-registry，两壳平台件不同",
  "localeStore.ts":
    "locale 偏好持久化：web 走 localStorage + 远程语言包，mobile 走 kvStore + 原生语言",
  "scopedFavoritesStorage.ts":
    "收藏的本机存储适配：web localStorage、mobile kvStore，仅存储后端不同",
  "useFundsAccountSources.ts":
    "出入金读源端口装配：把 perps / portfolio / spot 三家读 hook 的结果塞进 funds 的 `FundsAccountSources` 端口。" +
    "funds 不依赖这三个 context（funds CONTEXT.md：横向 context 不互引、读 hook 不得经 registry 注入），装配只能落在壳；零规则，规则全在 funds",
  "useUnitWithdrawSpotAsset.ts":
    "Unit 提现 spot token 装配：接 `@sigla/spot` 两条读后交给 funds/shell 的 `resolveUnitWithdrawSpotAssetState`。" +
    "funds 不依赖 spot（funds CONTEXT.md「HyperCore Spot 结构适配」），跨 context 装配只能落在壳；解析与就绪态规则在 funds",
  "identity.ts":
    "asset logo 查询键绑定本壳 boot 期的 `platformRuntime` 实例（命令式取当前网络，非 hook 调用点遍布 ui 原语）；web 另含 market logo 投影。" +
    "mobile `src/ui` 禁 import `@sigla/asset-branding`（ADR-0331 §5），只能经 `platform/asset-branding` 中转",
  "useAssetLogo.ts":
    "asset logo manifest 查询 hook：mobile `src/ui/trading/coin/Coin.tsx` 禁 import `@sigla/asset-branding`（ADR-0331 §5），" +
    "只能经本壳 `platform/asset-branding` 中转；两壳各绑自己的 queryClient，逻辑只是薄薄一层 `useQuery`",
  // —— bot 组合根（SIG-51，ADR-0363）——
  "threadCards.ts":
    "线程卡片注册表装配：把核心与各能力 context（connectors / execution-target / strategy / skills …）登记的卡片 kind 拼成一份。" +
    "核心不依赖能力 context（ADR-0327 §1 规则二），跨 context 拼装只能落在组合根，两壳各拼一份；解码与去重规则在 `@sigla/agent-tooling`",
  "proposalCards.ts":
    "确认卡提案列表装配：核心画像 + routines + connectors 的提案卡按审批索引合流。能力 context 互不依赖、核心不依赖它们（ADR-0327 §1），" +
    "装配只能落在壳；每家卡的解析规则在各自 context",
  "useRoutineGrantWriter.ts":
    "Routine 自动下单授权写口装配：把 `@sigla/trade-execution` 的授权写 hook 交给 routines 的保存流程。routines 不依赖交易侧" +
    "（ADR-0327 §1 规则三），装配只能落在壳；开 / 调高只手机的规则在执行环境",
  // —— 社交与用户批（SIG-159）——
  "publicUserSource.ts":
    "公开用户读源绑定：web 用 `window.location.origin` 兜底 + 同源 createUserApi，mobile 用 `platformRuntime.api` + 原生 userApiProvider；" +
    "只是把 `{ apiOrigin, api }` 递给 `@sigla/users` 的读 hook，零规则（54 个调用点按 `PublicUserSource` 契约消费）",
  "recentTradersStore.ts":
    "「最近看过」的存储后端绑定：web localStorage + storage 事件多标签页同步，mobile kvStore 异步单门；" +
    "水合 / 去重合并 / 写回 / Clear 的状态机已下沉 `@sigla/unified-search` 的 `createRecentTradersStore`，本文件只接 `RecentTradersStorage` 端口",
  "useConversationList.ts":
    "统一会话列表装配：把 `@sigla/bot` 与 `@sigla/social` 两个 context 的摘要流交给 `conversation-store` 合并。" +
    "social 不依赖 bot（CONTEXT-MAP：横向 context 不互引），跨 context 装配只能落在壳；合并排序规则在 conversation-store",
  "useDmPeer.ts":
    "私信对方资料绑定：规则（名字兜底 / 注销判定）已在 `@sigla/social` 的 `useDmPeerProfile`，本文件只绑本壳的 `publicUserSource()`（平台装配，见 publicUserSource.ts 条目）",
  "useDmRequestReputation.ts":
    "消息请求信誉装配：把 users 公开资料 / perps 账户价值 / portfolio 30 日成交三家读 hook 的结果拼成卡片数据。" +
    "social 不依赖 perps / portfolio，跨 context 装配只能落在壳；档位规则在 `@sigla/social` 的 `accountValueTierOf`，区间汇总在 portfolio",
  "useOpenTrader.ts":
    "「打开交易员」的唯一导航动作：web 走 TanStack Router + 本地化路径（并含 href / 成交行菜单端口），mobile 走 expo-router，路由适配必然不同",
  "usePublicUserSharing.ts":
    "分享主页链接：链接由 `@sigla/users` 的 `publicUserProfileLink` 算，动作是平台原生能力——web 走 `navigator.share` / Clipboard + 行内反馈，mobile 走 `useLinkSharing`（原生分享 sheet + toast）",
  "useAccountActivityPreferences.ts":
    "账户活动偏好的存储绑定：形状 / 默认值 / 版本校验 / 恢复规则已在 `@sigla/portfolio` 平台中立契约里两壳共用；" +
    "本文件只剩接存储——web 同步读 localStorage + persist 三档 + effect 回写修复，mobile 读 kvStore 同步档喂 React Query（ADR-0125 决策 3），读写模型本来就不同",
  "sentry.ts":
    "各壳唯一的 Sentry 接线点（ADR-0317）：web 接 `@sigla/observability/browser` + vite 构建期 DSN / 桌面 release，" +
    "mobile 接 `@sigla/observability/react-native` + expo-application 原生版本号；脱敏 / 采样 / 用户绑定规则已在 `@sigla/observability`，两壳 SDK 与构建期常量必然不同",
};

/** 只看非测试 `.ts`：`.tsx` 渲染器两壳同名是正常的。 */
export function isMirrorCandidate(fileName) {
  return fileName.endsWith(".ts") && !EXCLUDED_SUFFIX.test(fileName);
}

function walk(relativeRoot, out) {
  const absoluteRoot = path.join(ROOT, relativeRoot);
  if (!fs.existsSync(absoluteRoot)) return;
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name)) visit(path.join(directory, entry.name));
      } else if (isMirrorCandidate(entry.name)) {
        out.push(path.relative(ROOT, path.join(directory, entry.name)));
      }
    }
  };
  visit(absoluteRoot);
}

/** 纯函数：两边文件清单 → 同名违规 basename 列表（已去掉白名单，升序）。 */
export function findMirrors(webFiles, mobileFiles, whitelist = PLATFORM_WHITELIST) {
  const names = (files) =>
    new Set(files.map((file) => path.posix.basename(file)).filter(isMirrorCandidate));
  const mobile = names(mobileFiles);
  return [...names(webFiles)]
    .filter((name) => mobile.has(name) && !(name in whitelist))
    .sort((a, b) => a.localeCompare(b));
}

/** 白名单自检：条数、理由非空。 */
export function validateWhitelist(whitelist = PLATFORM_WHITELIST) {
  const failures = [];
  const entries = Object.entries(whitelist);
  if (entries.length > WHITELIST_CAP)
    failures.push(`平台适配件白名单 ${entries.length} 条，超过 cap ${WHITELIST_CAP}`);
  for (const [name, reason] of entries)
    if (typeof reason !== "string" || reason.trim().length < 8)
      failures.push(`白名单 ${name} 缺理由`);
  return failures;
}

/** 棘轮对账：current 里有而 baseline 没有 → regressions；baseline 有而 current 没有 → stale。 */
export function compareBaseline(current, baseline) {
  const before = new Set(baseline);
  const after = new Set(current);
  return {
    regressions: current.filter((name) => !before.has(name)),
    stale: baseline.filter((name) => !after.has(name)),
  };
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) return null;
  const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  if (!Array.isArray(parsed) || parsed.some((name) => typeof name !== "string"))
    throw new Error(`${path.relative(ROOT, BASELINE_PATH)} 必须是 basename 字符串列表`);
  return parsed;
}

function scan() {
  const web = [];
  const mobile = [];
  for (const root of WEB_ROOTS) walk(root, web);
  for (const root of MOBILE_ROOTS) walk(root, mobile);
  return { web, mobile, names: findMirrors(web, mobile) };
}

function printGuide() {
  console.error(
    [
      "",
      "规则（ADR-0331 §1）：两壳共用的非 JSX 逻辑进所属 context 的 `headless/`，壳只留 JSX 与平台适配。",
      "修法：把同名 `.ts` 的逻辑下沉成 `contexts/<ctx>/src/headless/` 的 `use<面>Model` / 纯函数，两壳各 import；",
      "      确属平台适配件（两壳实现必然不同）→ 在 `scripts/arch-shell-mirror.mjs` 的 PLATFORM_WHITELIST 加一条带理由（cap 20）。",
      "baseline：`scripts/arch-shell-mirror.baseline.json` 只许减不许增；删了违规后跑 `pnpm arch:shell-mirror --update-baseline`。",
    ].join("\n"),
  );
}

function run(update) {
  const whitelistFailures = validateWhitelist();
  if (whitelistFailures.length > 0) {
    console.error(`同名镜像闸白名单不合规：\n- ${whitelistFailures.join("\n- ")}`);
    process.exitCode = 1;
    return;
  }
  const { web, mobile, names } = scan();
  if (web.length === 0 || mobile.length === 0) {
    console.error("同名镜像闸已失活：apps/web/src 或 apps/mobile/{src,app} 一个 .ts 都没扫到");
    process.exitCode = 1;
    return;
  }
  const baseline = loadBaseline();
  if (update) {
    const { regressions } =
      baseline === null ? { regressions: [] } : compareBaseline(names, baseline);
    if (regressions.length > 0) {
      console.error(
        `baseline 只许减不许增，这些同名是新增的，先修再更新：\n- ${regressions.join("\n- ")}`,
      );
      process.exitCode = 1;
      return;
    }
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(names, null, 2)}\n`);
    process.stdout.write(`✓ 同名镜像 baseline 已更新：${names.length} 个名字\n`);
    return;
  }
  if (baseline === null) {
    console.error(
      `baseline 不存在：${path.relative(ROOT, BASELINE_PATH)}，落闸时跑一次 --update-baseline 冻存量`,
    );
    process.exitCode = 1;
    return;
  }
  const { regressions, stale } = compareBaseline(names, baseline);
  if (regressions.length > 0 || stale.length > 0) {
    const lines = [];
    if (regressions.length > 0)
      lines.push("新增同名非测试 `.ts`（两壳各一份）：", ...regressions.map((name) => `- ${name}`));
    if (stale.length > 0)
      lines.push(
        "baseline 过期（这些名字已不再同名，baseline 必须同步收紧）：",
        ...stale.map((name) => `- ${name}`),
        "跑 `pnpm arch:shell-mirror --update-baseline`。",
      );
    console.error(`两壳同名镜像闸失败：\n${lines.join("\n")}`);
    printGuide();
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `✓ 两壳同名镜像：web ${web.length} / mobile ${mobile.length} 个 .ts，baseline 内 ${names.length} 个存量名字（无新增），白名单 ${Object.keys(PLATFORM_WHITELIST).length}/${WHITELIST_CAP}\n`,
  );
}

function selfTest() {
  const webFiles = [
    "apps/web/src/pages/bot/botAvatarGeometry.ts",
    "apps/web/src/pages/bot/BotAvatar.tsx",
    "apps/web/src/boot/platformRuntime.ts",
    "apps/web/src/pages/bot/solo.ts",
  ];
  const mobileFiles = [
    "apps/mobile/src/screens/bot/botAvatarGeometry.ts",
    "apps/mobile/src/screens/bot/BotAvatar.tsx",
    "apps/mobile/src/boot/platformRuntime.ts",
    "apps/mobile/app/other.ts",
  ];
  const mirrors = findMirrors(webFiles, mobileFiles);
  const cases = [
    ["同名 .ts 报红", mirrors.includes("botAvatarGeometry.ts"), true],
    ["同名 .tsx 不查", mirrors.includes("BotAvatar.tsx"), false],
    ["白名单平台件放行", mirrors.includes("platformRuntime.ts"), false],
    ["单边文件不算", mirrors.includes("solo.ts") || mirrors.includes("other.ts"), false],
    [
      "新增同名 → regressions",
      compareBaseline(["a.ts", "b.ts"], ["a.ts"]).regressions.join(),
      "b.ts",
    ],
    [
      "删违规不删 baseline 行 → stale",
      compareBaseline(["a.ts"], ["a.ts", "b.ts"]).stale.join(),
      "b.ts",
    ],
    ["baseline 与现状一致 → 全空", compareBaseline(["a.ts"], ["a.ts"]).regressions.length, 0],
    ["白名单缺理由 → 报红", validateWhitelist({ "x.ts": "" }).length > 0, true],
    [
      "白名单超 cap → 报红",
      validateWhitelist(
        Object.fromEntries(
          Array.from({ length: WHITELIST_CAP + 1 }, (_, i) => [`f${i}.ts`, "平台适配理由说明"]),
        ),
      ).length > 0,
      true,
    ],
    [
      "测试 / d.ts / gen 后缀被排除",
      ["x.test.ts", "x.d.ts", "x.gen.ts", "x.gallery.ts", "x.stories.ts", "x.spec.ts"].every((n) =>
        EXCLUDED_SUFFIX.test(n),
      ),
      true,
    ],
  ];
  const bad = cases.filter(([, actual, expected]) => actual !== expected);
  for (const [label, actual, expected] of bad)
    console.error(`✗ ${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  if (bad.length > 0) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`✓ 同名镜像闸自检 ${cases.length}/${cases.length}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else run(process.argv.includes("--update-baseline"));
}
