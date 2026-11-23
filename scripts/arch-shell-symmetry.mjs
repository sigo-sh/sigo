#!/usr/bin/env node
// 两壳功能目录对称闸（ADR-0331 §3，SIG-150）。
//
// 桶名不动：web `pages/` ↔ mobile `screens/`。同构的是桶**以下**的功能树，两层：
//   L1  `pages/<面>/` ↔ `screens/<面>/` 一级目录；
//   L2  两边都有的面下的二级目录。
// 只在一壳存在的面进 SINGLE_SHELL_WHITELIST 并写理由；其余不对称存量冻在
// `scripts/arch-shell-symmetry.baseline.json`（条目形如 `L1 web-only funding`、`L2 mobile-only bot/policy`），
// 双向棘轮：新增不对称 → 红；改名 / 补齐后 baseline 行还在 → 红「baseline 过期」。
// 本票只出表与闸，不改名；改名归各域批次（ADR-0331 §7），每批清掉该域的 baseline 行。
//
// ── 功能目录名对照表（ADR-0331 §3 判据：① web URL 与 mobile deeplink 共有首段 → ② 产品面名 → ③ 列给大佬）──
// 两边都不是准绳：目标名不等于任何一壳的现名。「列给大佬」项见 SIG-150 收尾 comment。
//
//   现状（壳 · 目录）                    目标名                判据
//   web funding  ↔ mobile transfer       funding               ② 产品面名 Funding（context `funds`）；两壳无共有 URL 首段（web 是弹窗）
//   web users    ↔ mobile traders        users + traders       ① 两壳 URL 首段都同时有 `users` 与 `traders`；
//                                                              web `users/` 内含 TraderPage 须拆出 `traders/`，mobile 的 users 屏并入 `users/`
//   web referrals ↔ mobile more/referrals  referrals            ① 两壳首段 `referrals`；mobile 自 `more/` 升一级
//   web join                              join                  ① 两壳首段 `join`（mobile `app/join/[code]`）；mobile 新建 `screens/join/`
//   mobile chart                          trade/chart（SIG-156 已迁） ② web 图表在 `trade/chart`；mobile `/chart` 是 trade 面的全屏图表，并入 trade 二级
//   mobile outcome-detail                 trade/outcome（SIG-156 已迁）         ② web 在 `trade/outcome`；outcome 属交易面
//   mobile history                        portfolio/activity（SIG-157 已迁）  ② 产品面名；web 账本现名即目标名
//   mobile explore                        earn + leaderboard（SIG-159 已迁） 大佬授权代拍：Explore 壳解散，Leaderboard 升一级与 web 同名，Earn / Vaults / Staking 子 tab 壳并入 earn/
//   web earn   ↔ mobile explore/earn      earn/{lend,vaults,staking}（SIG-157 已迁）  ② 产品面名 Earn；mobile 自 explore 提出 earn/，Vaults / Staking / Lend 三子面同名
//   web leaderboard                       leaderboard（SIG-159 已迁）  mobile 新增一级 `/leaderboard`
//   web api-wallets                       单壳面（SIG-158 已登记）
//   web pair-download ↔ mobile app/pair   列给大佬              ③ 首段 `pair` 共有，但 web 是桌面下载引导页、mobile 是扫码配对，是否同一面待裁
//   mobile account                        列给大佬              ③ web 账户管理在 settings 与弹窗，无一级面
//   mobile more                           解散                  ① 其下各屏按 deeplink 首段升一级（referrals / notifications / funding-comparison…）
//   mobile wallet / desktop-approval      单壳面（见白名单）     原生钱包创建备份 / 桌面节点手机审批没有 web 对应
//
// 用法：node scripts/arch-shell-symmetry.mjs [--update-baseline | --self-test]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_PAGES = "apps/web/src/pages";
const MOBILE_SCREENS = "apps/mobile/src/screens";
const BASELINE_PATH = path.join(ROOT, "scripts/arch-shell-symmetry.baseline.json");

/**
 * 单壳面白名单：条目键同 baseline 行（`L1 web-only landing`），值是理由。
 * 理由必须是「该面在另一壳**不该**存在」，而不是「还没做」——后者进 baseline。
 */
export const SINGLE_SHELL_WHITELIST = {
  "L1 web-only landing": "官网落地页（营销 / SEO），mobile 是原生 App 无落地页",
  "L1 mobile-only dev": "mobile 开发期诊断屏（hl-drop / key-vault / ui gallery），不随产品发布",
  "L1 mobile-only navigation": "mobile 的原生导航结构件（tab / stack 装配），web 由 routes/ 承担",
  "L1 mobile-only wallet":
    "mobile 自托管钱包的创建 / 备份 / 导入原生流程，web 用外部钱包与 Privy 无对应",
  "L1 mobile-only desktop-approval": "手机端审批桌面节点请求，web 本身就是桌面侧，无对应",
  // —— 资金与账户批（SIG-158）——
  "L1 web-only api-wallets":
    "API 钱包（Agent Wallet）管理只在桌面 web 上做：命名 agent 的授权 / 撤销是桌面交易终端的高级设置，mobile 的 Agent 由 App 自动代管、不暴露管理面",
  "L1 web-only pair-download":
    "桌面端配对下载引导页（引导用户装桌面节点）；mobile 是配对的扫码一侧（`app/pair`），没有「下载桌面端」这个场景",
  "L2 mobile-only funding/receive":
    "mobile 原生收款屏（地址二维码 / 分享）；web 的收款内容在 deposit 弹窗里，不单立面",
  "L2 mobile-only settings/account":
    "mobile 账户管理（账户详情 / 切换 / 添加 / 配对 / 设备 / 资料）是 settings 下的原生屏组；web 的同功能住 `account/` 桶与 SettingsPage 分区、弹窗（ADR-0053）",
  "L2 mobile-only users/testing": "mobile 公开用户屏的测试 harness 目录，不是产品面",
  // —— trade 面二级（SIG-156）：两壳交易页的装配形态本来不同，下列目录在另一壳不该存在 ——
  "L2 web-only trade/bot-dock":
    "web 宽屏交易页侧栏内嵌 Bot 面板；mobile 的 Bot 是独立 tab，交易页不内嵌",
  "L2 web-only trade/document-title": "浏览器标签标题同步（SEO + 实时标题），原生 App 没有文档标题",
  "L2 web-only trade/layout":
    "web 响应式布局树（断点 / 面板拖拽 / 1000 mode seam）；mobile 靠原生导航与 sheet，没有布局树",
  "L2 web-only trade/routing":
    "trade URL ↔ store 适配；mobile 走 deeplink，落在 platform/deeplink，没有 URL 解析面",
  "L2 web-only trade/transport-health":
    "web 传输层健康条（WS 断流提示）的渲染；mobile 的同类提示走 platform/realtime 的原生 toast",
  "L2 web-only trade/market-selector":
    "web 的市场选择器是交易页内的弹层；mobile 的 picker 是跨屏的 sheet，落壳级 platform/market-picker",
  "L2 mobile-only trade/market-redirect":
    "原生路由重定向屏（deeplink 落点 → 具体交易面）；web 的同类职责由 routing 的 URL 解析承担",
  "L2 mobile-only trade/input-gate":
    "原生数字键盘的键入期闸底座（含 tick 量化器）；web 同职责是 pages 根的单文件 numericAdmissionGate，不成面",
  "L2 mobile-only trade/positions":
    "mobile 把持仓 / 挂单动作做成交易页内的面；web 同功能住 `account/` 桶（交易页与 Portfolio 共用面板，ADR-0053）",
  "L2 mobile-only trade/cancel-all":
    "mobile 的全部撤单 sheet 内部件；web 同功能住 `account/` 桶的账户活动面板",
  "L2 mobile-only trade/leverage":
    "mobile 杠杆 sheet 内部件；web 同功能住 `account/` 桶的杠杆弹窗（account-activity/leverage）",
  "L2 mobile-only trade/chase":
    "mobile 追价生命周期的常驻 runtime（挂 root layout）；web 的对应装配在根布局的 chase-lifecycle，不属 trade 面",
  // —— portfolio 面二级（SIG-157）：mobile 把账户子视图做成独立屏，web 是同页卡片 / 弹窗或住 account/ 桶 ——
  "L2 mobile-only portfolio/account-summary":
    "mobile 账户摘要是 Portfolio 内的独立子屏；web 同内容是 Header 与 overview 卡片，账户活动面板住 `account/` 桶（ADR-0053）",
  "L2 mobile-only portfolio/assets":
    "mobile 资产列表 + 详情 sheet + Core 转账是 Portfolio 内的子视图；web 资产表在 `account/` 桶的账户活动面板，转账走 funding 弹窗",
  "L2 mobile-only portfolio/fees":
    "mobile 费率 / 档位是独立 push 屏；web 是 overview 内的 FeesCard + FeeDialog 弹窗，不成目录",
  // —— 预测市场与策略批（SIG-160）——
  "L2 web-only prediction/deposit":
    "Polymarket 充值弹窗体：mobile 预测市场首版刻意全只读（SIGLA-544 决策 1，下单与资金动作是签名活路径，须独立 testnet QA 才上生产），没有充值面",
  "L2 web-only prediction/mine":
    "My Predictions（持仓 / 挂单 / 历史 / 提现）是账户下单面；mobile 预测市场只读，无该面（同 prediction/deposit）",
  "L2 mobile-only strategies/live-start":
    "开实盘流程只在手机上做（web 文案「To trade real funds, go live from your phone」）：实盘启动要手机端 user presence 签名与 Bot 委托确认，web 只开模拟",
  "L2 web-only portfolio/testing":
    "web 页面测试夹具（i18n 激活 / DOM mock）；mobile 的渲染器夹具在壳级 test-kit，不按面放",
};

function subdirs(relativeDir) {
  const absolute = path.join(ROOT, relativeDir);
  if (!fs.existsSync(absolute)) return null;
  return fs
    .readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

/** 纯函数：两棵目录树（Map<一级, 二级[]>）→ 不对称条目（已去掉白名单，升序）。 */
export function findAsymmetry(web, mobile, whitelist = SINGLE_SHELL_WHITELIST) {
  const entries = [];
  for (const face of web.keys()) if (!mobile.has(face)) entries.push(`L1 web-only ${face}`);
  for (const face of mobile.keys()) if (!web.has(face)) entries.push(`L1 mobile-only ${face}`);
  for (const [face, webChildren] of web) {
    const mobileChildren = mobile.get(face);
    if (!mobileChildren) continue;
    for (const child of webChildren)
      if (!mobileChildren.includes(child)) entries.push(`L2 web-only ${face}/${child}`);
    for (const child of mobileChildren)
      if (!webChildren.includes(child)) entries.push(`L2 mobile-only ${face}/${child}`);
  }
  return entries.filter((entry) => !(entry in whitelist)).sort((a, b) => a.localeCompare(b));
}

export function validateWhitelist(whitelist = SINGLE_SHELL_WHITELIST) {
  return Object.entries(whitelist)
    .filter(([, reason]) => typeof reason !== "string" || reason.trim().length < 8)
    .map(([key]) => `单壳面白名单 ${key} 缺理由`);
}

export function compareBaseline(current, baseline) {
  const before = new Set(baseline);
  const after = new Set(current);
  return {
    regressions: current.filter((entry) => !before.has(entry)),
    stale: baseline.filter((entry) => !after.has(entry)),
  };
}

function readTree(root) {
  const faces = subdirs(root);
  if (faces === null) return null;
  return new Map(faces.map((face) => [face, subdirs(path.join(root, face)) ?? []]));
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) return null;
  const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string"))
    throw new Error(`${path.relative(ROOT, BASELINE_PATH)} 必须是条目字符串列表`);
  return parsed;
}

function printGuide() {
  console.error(
    [
      "",
      "规则（ADR-0331 §3）：`pages/<面>/` 与 `screens/<面>/` 一级目录同构，两边都有的面下二级目录也同构。",
      "目标名见 `scripts/arch-shell-symmetry.mjs` 头注的功能目录名对照表（① URL/deeplink 共有首段 → ② 产品面名 → ③ 列给大佬）。",
      "修法：新面两壳同名同建；确属单壳面 → 在 SINGLE_SHELL_WHITELIST 加一条带理由（理由是「另一壳不该有」，不是「还没做」）。",
      "baseline：`scripts/arch-shell-symmetry.baseline.json` 只许减不许增；改名 / 补齐后跑 `pnpm arch:shell-symmetry --update-baseline`。",
    ].join("\n"),
  );
}

function run(update) {
  const whitelistFailures = validateWhitelist();
  if (whitelistFailures.length > 0) {
    console.error(`对称闸白名单不合规：\n- ${whitelistFailures.join("\n- ")}`);
    process.exitCode = 1;
    return;
  }
  const web = readTree(WEB_PAGES);
  const mobile = readTree(MOBILE_SCREENS);
  if (!web || !mobile || web.size === 0 || mobile.size === 0) {
    console.error(`功能目录对称闸已失活：${WEB_PAGES} 或 ${MOBILE_SCREENS} 不存在 / 为空`);
    process.exitCode = 1;
    return;
  }
  const entries = findAsymmetry(web, mobile);
  const baseline = loadBaseline();
  if (update) {
    const { regressions } =
      baseline === null ? { regressions: [] } : compareBaseline(entries, baseline);
    if (regressions.length > 0) {
      console.error(
        `baseline 只许减不许增，这些不对称是新增的，先修再更新：\n- ${regressions.join("\n- ")}`,
      );
      process.exitCode = 1;
      return;
    }
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(entries, null, 2)}\n`);
    process.stdout.write(`✓ 功能目录对称 baseline 已更新：${entries.length} 条\n`);
    return;
  }
  if (baseline === null) {
    console.error(
      `baseline 不存在：${path.relative(ROOT, BASELINE_PATH)}，落闸时跑一次 --update-baseline 冻存量`,
    );
    process.exitCode = 1;
    return;
  }
  const { regressions, stale } = compareBaseline(entries, baseline);
  if (regressions.length > 0 || stale.length > 0) {
    const lines = [];
    if (regressions.length > 0)
      lines.push(
        "新增不对称（一壳有、另一壳没有的功能目录）：",
        ...regressions.map((e) => `- ${e}`),
      );
    if (stale.length > 0)
      lines.push(
        "baseline 过期（这些不对称已消除，baseline 必须同步收紧）：",
        ...stale.map((e) => `- ${e}`),
        "跑 `pnpm arch:shell-symmetry --update-baseline`。",
      );
    console.error(`两壳功能目录对称闸失败：\n${lines.join("\n")}`);
    printGuide();
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `✓ 两壳功能目录对称：web ${web.size} 面 / mobile ${mobile.size} 面，baseline 内 ${entries.length} 条存量不对称（无新增），单壳白名单 ${Object.keys(SINGLE_SHELL_WHITELIST).length} 条\n`,
  );
}

function selfTest() {
  const web = new Map([
    ["trade", ["chart", "spot"]],
    ["funding", []],
    ["landing", []],
  ]);
  const mobile = new Map([
    ["trade", ["chart", "ladder"]],
    ["transfer", []],
    ["dev", []],
  ]);
  const found = findAsymmetry(web, mobile);
  const cases = [
    ["一级不对称（web 独有）报红", found.includes("L1 web-only funding"), true],
    ["一级不对称（mobile 独有）报红", found.includes("L1 mobile-only transfer"), true],
    [
      "二级不对称报红",
      found.includes("L2 web-only trade/spot") && found.includes("L2 mobile-only trade/ladder"),
      true,
    ],
    ["两边都有的二级不报", found.some((e) => e.endsWith("trade/chart")), false],
    [
      "白名单单壳面放行",
      found.includes("L1 web-only landing") || found.includes("L1 mobile-only dev"),
      false,
    ],
    [
      "新增不对称 → regressions",
      compareBaseline(["L1 web-only a", "L1 web-only b"], ["L1 web-only a"]).regressions.join(),
      "L1 web-only b",
    ],
    [
      "补齐后 baseline 行还在 → stale",
      compareBaseline([], ["L1 web-only a"]).stale.join(),
      "L1 web-only a",
    ],
    ["白名单缺理由报红", validateWhitelist({ "L1 web-only x": "" }).length > 0, true],
  ];
  const bad = cases.filter(([, actual, expected]) => actual !== expected);
  for (const [label, actual, expected] of bad)
    console.error(`✗ ${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  if (bad.length > 0) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`✓ 功能目录对称闸自检 ${cases.length}/${cases.length}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else run(process.argv.includes("--update-baseline"));
}
