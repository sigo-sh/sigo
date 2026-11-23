// quote-format-gate.mjs — 金额舍位手搓闸（SIGLA-735，裁定依据 ADR-0132 决策 5）。
//
// 病灶是 API 形状不是某一处写错：rounding 曾是「可选参数 + FLOOR 默认值」，
// 「这个数该往哪边舍」这个语义决策被降级成「每个 callsite 自己记得传」，
// 已漏过三次（SIGLA-224 / 725 / 726，全是同一个模具：建了正确的门、下一个 callsite 没走门）。
// ADR-0132 把 quote 金额展示收敛成 kernel 四门 + 二装饰；**收敛是一次性动作，长回来是持续压力**——
// 手上有个 BigNumber、想让它变成两位小数，最短路径永远是 `.toFixed(2)`。
//
// 增长率有实测：SIGLA-727 开票时全仓 `toFixed(N)` 是 114、裸 `ROUND_*` 是 40；
// 到 ADR-0132 定稿分别涨到 216 / 62。不上闸就会继续长。
//
// 两条规则（拆成两个 ruleId 而非一条，理由同 wallet-custody：红绿环要能精确断言是**哪条**咬的）：
//   - no-manual-quote-rounding：`.toFixed(<数字字面量>)` / `.toFormat(<数字字面量>)`
//   - no-bare-rounding-mode：裸 `BigNumber.ROUND_*`
// 第三条 no-raw-number-grouping（SIGLA-1038 / ADR-0168）管的是**分隔符**不是舍位：门面外禁
// `.toFormat(...)` / `Intl.NumberFormat`，共用同一份 baseline 与红绿环（见下方规则体）。
//
// 为什么是本地插件而不是 `no-restricted-syntax`：该 key 在本仓已被四处覆写（flat config 同 key
// 后者**整体替换**前者），且本闸要的是「按路径白名单 + 按 baseline 逐条豁免存量」，
// 选择器表达不了后者。
//
// 🔴 **baseline 是本闸能立刻上 error 的唯一原因**：落地时全仓约 300 处存量（ADR-0132 决策 5），
// 迁移分在 SIGLA-736~740 五张票里慢慢摊。baseline 冻结存量 → 新增即 error → **止血立刻生效**。
// 选 baseline 而非「先 warn 后 error」：warn 在本仓不是硬护栏，CI 不红 = 新 callsite 照样长。
//
// baseline 的形状与生命周期见 scripts/quote-format-gate-baseline.mjs（双向棘轮：只准减、
// 减了要同批更新、加行即红）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");

// 白名单与 baseline 的锚点：仓库根由本文件位置推出，**不用 `context.cwd`**——`pnpm lint` 是 turbo
// 逐包跑的，cwd 会是 `apps/web` 之类，拿它算相对路径会让白名单在部分调用方式下静默失效。
const REPO_ROOT = toPosix(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));

/** baseline 落点。导出供 scripts/ 侧共用同一事实源，避免两处各写一份路径后漂移。 */
export const QUOTE_FORMAT_GATE_BASELINE_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "quote-format-gate.baseline.json",
);

// 合法手搓舍位的落点（相对仓库根，支持 `*` 单段 / `**` 跨段通配）。
//
// 逐条都有判据，不是「这目录看着像基建」：
// - kernel money/：四门 + formatPercent 的**实现本体**，闸禁的正是「在别处重写它」。
// - contexts/<ctx>/src/domain/：合法金融算术层——szDecimals / tick / 5 sig figs 这些**领域不变量**
//   住这儿，按 ADR-0102 不上浮 kernel（该层实测仅 6 处 toFixed(N)）。
// - contexts/<ctx>/src/venues/<venue>/calculators/：venue 专属的领域计算（ADR-0320 §1 `venues/hl`，SIG-87 从
//   trade-execution 的 `domain/calculators/write/` 拆出）——与上一条同一层，只是按 venue 分目录。
// - apps/web/e2e/：差分快照工具按定义就要手搓定长字符串去和官方 DOM 逐位比。
// - 测试：夹具造期望值不是展示决策。
const DEFAULT_ALLOW = [
  "packages/shared-kernel/src/money/**",
  "contexts/*/src/domain/**",
  "contexts/*/src/venues/*/calculators/**",
  "apps/web/e2e/**",
  "**/*.test.ts",
  "**/*.test.tsx",
  "**/tests/**",
];

/** 手搓定长小数的两个方法名。`toFormat` 是 BigNumber 的「带千分位版 toFixed」，同一件事。 */
const FIXED_DECIMAL_METHODS = new Set(["toFixed", "toFormat"]);

/** `BigNumber.ROUND_*` 常量名。不锚定对象名——`BN.ROUND_FLOOR` 这类别名同样是裸选方向。 */
const ROUNDING_MODE_RE = /^ROUND_[A-Z_]+$/;

/** 两条规则共用的修法指引（报错文案照本仓既有闸：规则 + 修法 + ADR 路径）。 */
const FIX_GUIDE =
  "修法：按**意图**选 @sigla/shared-kernel 的门（`.` 门导出，零可选参数）——" +
  "镜像权威值（margin / PnL / notional / liq / 行情头 / 成交额）走 `formatOfficialQuote`（HALF_UP）；" +
  "容量上限（available / withdrawable / max size）走 `formatCapacityQuote`（FLOOR）；" +
  "进 wire 的数及其确认框预览（orderValue / estimatedFee / margin delta）走 `formatWireQuote`（FLOOR）；" +
  "输入框失焦回填走 `formatInputQuote`（FLOOR，无千分位）。" +
  "千分位与带号是正交装饰（`withThousands` / `withQuoteSign`），不进门名。" +
  "这个数**不是钱**（百分比 / ROE / 资金费率 / 杠杆 / 权重）→ 走 `formatPercent(value, decimals)`；" +
  "价格 / 数量按 tick / szDecimals 舍位 → 留在该 context 的 `domain/`（本闸白名单内）。" +
  "确实都不是 → `// eslint-disable-next-line <rule> -- <理由>`（本仓 require-description 已强制带理由）。" +
  "裁定见 docs/adr/0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md。";

/** 把 glob 编成正则：`**` 跨段、`*` 单段，其余字面。导出供棘轮脚本共用（两份实现必漂）。 */
export function globToRegExp(pattern) {
  // 分段编译：`**` → `.*`、`*` → `[^/]*`，其余片段按字面转义（避免 `.` 被当通配）。
  const body = pattern
    .split(/(\*\*|\*)/)
    .map((piece) => {
      if (piece === "**") return ".*";
      if (piece === "*") return "[^/]*";
      return piece.replace(/[.+^${}()|[\]\\?]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${body}$`);
}

const ALLOW_MATCHERS = DEFAULT_ALLOW.map(globToRegExp);

/** 文件是否落在白名单内，按仓库根锚定。 */
function isAllowed(filename) {
  const rel = toPosix(path.relative(REPO_ROOT, filename));
  // 跑到仓库外（`..` 开头 / 绝对路径）一律不豁免——白名单指的是仓库里那几个确定位置。
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  return ALLOW_MATCHERS.some((re) => re.test(rel));
}

/**
 * baseline：`{ violations: { "<相对路径>": { "<规则名>::<指纹>": <条数> } } }`。
 *
 * 指纹刻意**不含行号也不含接收者**（`toFixed(2)` 而非 `price.toFixed(2)`）：行号随无关改动整体漂移、
 * 接收者随重命名变，两者都会让 baseline 在零迁移的 PR 里假红。代价是同文件内同形态的多处命中
 * 只按**条数**冻结——删一处 `toFixed(2)` 又添一处 `toFixed(2)` 抓不到，那是刻意规避不是最短路径，交 review。
 *
 * 环境变量 `QUOTE_FORMAT_GATE_BASELINE` 两种取值，都是给闸自己的探针用的：
 * - `off`：报出**全部**命中。棘轮靠它拿全量真值，否则「当前状态」会被 baseline 自己遮住、棘轮成了自证。
 * - 一个路径：改读该 baseline。红绿环靠它验「额度用尽即报」——否则要验这条就得去改真实存量文件
 *   或真实 baseline，把**真·壳源码**推上被误 commit 的风险（peer wallet-custody-fixtures 只造临时文件）。
 */
function readBaseline(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")).violations ?? {};
  } catch {
    // baseline 缺失 / 损坏 → 当空集：存量全报（响亮），而不是静默全放（哑闸）。
    return {};
  }
}

/** 按 baseline 文件路径缓存：每个 lint 文件取一次 env，红绿环在同一进程里切 env 也生效。 */
const baselineCache = new Map();

function loadBaseline() {
  const override = process.env.QUOTE_FORMAT_GATE_BASELINE;
  if (override === "off") return {};
  const file = override ? path.resolve(override) : QUOTE_FORMAT_GATE_BASELINE_PATH;
  if (!baselineCache.has(file)) baselineCache.set(file, readBaseline(file));
  return baselineCache.get(file);
}

/** 取本文件在 baseline 里的额度表。 */
function baselineFor(filename) {
  return loadBaseline()[toPosix(path.relative(REPO_ROOT, filename))] ?? {};
}

/**
 * 造一个「前 N 条走 baseline 额度、第 N+1 条起报错」的报告器。
 *
 * ESLint 对同一文件的遍历是源码顺序且每文件新建一次 `create`，故按出现序消耗额度是确定的。
 */
function createReporter(context, ruleName) {
  const quota = baselineFor(context.filename ?? context.getFilename());
  const used = new Map();
  return (node, fingerprint, messageId, data) => {
    const key = `${ruleName}::${fingerprint}`;
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    if (count <= (quota[key] ?? 0)) return;
    context.report({ node, messageId, data });
  };
}

/** 剥掉可选链外壳：`x?.toFixed(2)` 在 ESTree 里是 ChainExpression(CallExpression)。 */
function unchain(node) {
  return node?.type === "ChainExpression" ? node.expression : node;
}

/** 非负整数字面量（`toFixed(2)` 的那个 2）。 */
function digitsLiteral(node) {
  return node?.type === "Literal" && typeof node.value === "number" ? node.value : null;
}

const noManualQuoteRounding = {
  meta: {
    type: "problem",
    docs: {
      description:
        "禁手搓定长小数（`.toFixed(N)` / `.toFormat(N)`）：金额展示的舍位方向归 kernel 四门，无量纲值归 formatPercent",
    },
    schema: [],
    messages: {
      manualRounding:
        "禁手搓 `.{{method}}({{digits}})`（ADR-0132 决策 5）：" +
        "「这个数该往哪边舍」是**语义决策**，写在 callsite 就等于每个人各判一次——" +
        "portfolio 的 `formatUsd` 吃 HALF_UP、trade 页吃 FLOOR，同一个 `marginUsed` 两页曾经不一致。" +
        FIX_GUIDE,
    },
  },
  create(context) {
    if (isAllowed(context.filename ?? context.getFilename())) return {};
    const report = createReporter(context, "no-manual-quote-rounding");

    return {
      CallExpression(node) {
        const callee = unchain(node.callee);
        if (callee?.type !== "MemberExpression") return;
        const name = callee.computed
          ? callee.property.type === "Literal"
            ? callee.property.value
            : null
          : callee.property.type === "Identifier"
            ? callee.property.name
            : null;
        if (typeof name !== "string" || !FIXED_DECIMAL_METHODS.has(name)) return;
        // 只咬「位数是数字字面量」这一形状。`toFixed()`（不舍位、取全精度）与 `toFixed(dp)`
        // （位数来自变量）都不是在 callsite 做方向决策；咬它们只会逼人放宽白名单。
        const digits = digitsLiteral(node.arguments[0]);
        if (digits === null) return;
        report(node, `${name}(${digits})`, "manualRounding", { method: name, digits });
      },
    };
  },
};

const noBareRoundingMode = {
  meta: {
    type: "problem",
    docs: {
      description: "禁裸用 `BigNumber.ROUND_*`：舍位方向由具名的门表达，不由 callsite 现挑",
    },
    schema: [],
    messages: {
      bareRoundingMode:
        "禁裸用 `{{mode}}`（ADR-0132 决策 5）：方向该进**符号名**（读代码就看出语义对不对），" +
        "不该是 callsite 现挑的一个常量——三次差一分事故（SIGLA-224 / 725 / 726）没人主动选过方向，都是忘了传。" +
        FIX_GUIDE,
    },
  },
  create(context) {
    if (isAllowed(context.filename ?? context.getFilename())) return {};
    const report = createReporter(context, "no-bare-rounding-mode");

    return {
      MemberExpression(node) {
        if (node.computed || node.property.type !== "Identifier") return;
        if (!ROUNDING_MODE_RE.test(node.property.name)) return;
        report(node, node.property.name, "bareRoundingMode", { mode: node.property.name });
      },
    };
  },
};

// 第三条（SIGLA-1038 / ADR-0168）：数字分组 / 小数点是**用户偏好**，展示一律经 kernel 数字门面
// `withThousands`（canonical 串 → 偏好分隔符）。`.toFormat(...)` 与 `Intl.NumberFormat` 是门面外
// 自带分隔符的两条最短路径——前者恒逗号千分位，后者跟语言走——不拦就会重演「同一 App、不同页、
// 不同千分位」。`toLocaleString` 不拦：语法上分不清 Date 与 number，交 review。
//
// 白名单只有门面本体 + e2e + 测试（**不含** contexts domain：domain 可以合法舍位，但分隔符同样归门面）。
const GROUPING_ALLOW = [
  "packages/shared-kernel/src/number/**",
  "apps/web/e2e/**",
  "**/*.test.ts",
  "**/*.test.tsx",
  "**/tests/**",
].map(globToRegExp);

const noRawNumberGrouping = {
  meta: {
    type: "problem",
    docs: {
      description:
        "禁门面外自带分隔符的数字格式化（`.toFormat(...)` / `Intl.NumberFormat`）：分隔符是用户偏好，归 kernel 数字门面",
    },
    schema: [],
    messages: {
      rawGrouping:
        "禁门面外的 `{{form}}`（ADR-0168）：千分位与小数点是**用户偏好**（Number Formatting 四档），" +
        "callsite 自带分隔符会让这一处无视偏好。修法：先得到 canonical 串（`.toFixed(...)` 或 kernel 四门 / " +
        "`formatPercent`），再套 `withThousands(...)`；必须用 Intl 保住语言后缀（如 compact `Tsd.`）时，" +
        "产物过 `relocalizeIntlNumber(formatted, locale)` 并带理由 disable。" +
        "裁定见 docs/adr/0168-number-format-is-a-user-preference-behind-one-kernel-facade.md。",
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    const rel = toPosix(path.relative(REPO_ROOT, filename));
    if (!rel.startsWith("..") && GROUPING_ALLOW.some((re) => re.test(rel))) return {};
    const report = createReporter(context, "no-raw-number-grouping");

    /** `Intl.NumberFormat`（不论 new 还是直调）。 */
    function isIntlNumberFormat(callee) {
      return (
        callee?.type === "MemberExpression" &&
        !callee.computed &&
        callee.object.type === "Identifier" &&
        callee.object.name === "Intl" &&
        callee.property.type === "Identifier" &&
        callee.property.name === "NumberFormat"
      );
    }

    return {
      CallExpression(node) {
        const callee = unchain(node.callee);
        if (isIntlNumberFormat(callee)) {
          report(node, "Intl.NumberFormat", "rawGrouping", { form: "Intl.NumberFormat" });
          return;
        }
        if (
          callee?.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier" &&
          callee.property.name === "toFormat"
        ) {
          report(node, "toFormat", "rawGrouping", { form: ".toFormat(...)" });
        }
      },
      NewExpression(node) {
        if (isIntlNumberFormat(node.callee)) {
          report(node, "Intl.NumberFormat", "rawGrouping", { form: "Intl.NumberFormat" });
        }
      },
    };
  },
};

/** `.toFixed(...)` 调用（穿透可选链）。两条展示闸共用的判据。 */
function isToFixed(expression) {
  const node = unchain(expression);
  if (node?.type !== "CallExpression") return false;
  const callee = unchain(node.callee);
  return (
    callee?.type === "MemberExpression" &&
    (callee.computed
      ? callee.property.type === "Literal" && callee.property.value === "toFixed"
      : callee.property.type === "Identifier" && callee.property.name === "toFixed")
  );
}

/** CSS 几何值 / gradient：几何量继续保留 canonical 小数点，两条展示闸共用的判据。 */
function isCssValue(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "JSXAttribute") return parent.name.name === "style";
    if (parent.type === "Property" && !parent.computed) {
      const key = parent.key.type === "Identifier" ? parent.key.name : parent.key.value;
      if (
        ["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "flexBasis"].includes(
          key,
        )
      )
        return true;
    }
    if (parent.type === "Statement" || parent.type === "ReturnStatement") break;
  }
  return (
    node.type === "TemplateLiteral" &&
    /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/u.test(node.quasis[0].value.cooked ?? "")
  );
}

// SIGLA-1188：只拦直接拼百分号的展示出口；CSS 值继续保留 canonical 小数点。
const noRawPercentDisplay = {
  meta: {
    type: "problem",
    docs: { description: "百分比展示必须经数字偏好门面；CSS 百分比保持 canonical" },
    schema: [],
    messages: {
      rawPercent:
        "百分比展示不能直接拼 `.toFixed(...)` 与 `%`（ADR-0168）。" +
        "修法：用 `withThousands(formatPercent(value, digits))`，比率先在 BigNumber 内乘100。" +
        "独立 CSS offset helper 用带明确 CSS 理由的单行 disable。" +
        "裁定见 docs/adr/0168-number-format-is-a-user-preference-behind-one-kernel-facade.md。",
    },
  },
  create(context) {
    const rel = toPosix(path.relative(REPO_ROOT, context.filename ?? context.getFilename()));
    if (GROUPING_ALLOW.some((re) => re.test(rel))) return {};

    return {
      TemplateLiteral(node) {
        if (isCssValue(node)) return;
        node.expressions.forEach((expression, index) => {
          if (isToFixed(expression) && node.quasis[index + 1].value.cooked?.startsWith("%")) {
            context.report({ node: expression, messageId: "rawPercent" });
          }
        });
      },
      JSXExpressionContainer(node) {
        if (!isToFixed(node.expression) || isCssValue(node)) return;
        const children =
          node.parent.type === "JSXElement" || node.parent.type === "JSXFragment"
            ? node.parent.children
            : [];
        const next = children[children.indexOf(node) + 1];
        if (next?.type === "JSXText" && next.value.trimStart().startsWith("%")) {
          context.report({ node: node.expression, messageId: "rawPercent" });
        }
      },
    };
  },
};

/** `withThousands(...)` 调用（穿透可选链）。 */
function isWithThousandsCall(node) {
  const n = unchain(node);
  return (
    n?.type === "CallExpression" &&
    n.callee.type === "Identifier" &&
    n.callee.name === "withThousands"
  );
}

/**
 * 在 `root` 子树里找所有未经 `withThousands` 包裹的 `.toFixed(...)` 调用。
 *
 * 遇到 `withThousands(...)` 整支剪掉（它的参数允许裸 `toFixed`，那正是出口）；
 * 遇到嵌套的 `TemplateLiteral` / `JSXExpressionContainer` 也剪掉——那两类节点各自有自己的
 * visitor，会被 ESLint 单独访问一次，这里继续下钻只会把同一处命中报两遍。
 */
function findBareToFixed(root, results) {
  if (!root || typeof root !== "object" || typeof root.type !== "string") return;
  if (isWithThousandsCall(root)) return;
  if (isToFixed(root)) {
    results.push(root);
    return;
  }
  if (root.type === "TemplateLiteral" || root.type === "JSXExpressionContainer") return;
  for (const key of Object.keys(root)) {
    if (key === "parent") continue;
    const value = root[key];
    if (Array.isArray(value)) {
      for (const child of value) findBareToFixed(child, results);
    } else {
      findBareToFixed(value, results);
    }
  }
}

// SIGLA-1279：千分位闸（no-raw-number-grouping）管的是「callsite 自带分隔符」，
// 本条管的是「callsite 根本没套分隔符门面」——`${x.toFixed(2)}` 单独看没有自带分隔符
// （产物就是裸 `1234.56`），但同样没经 `withThousands`，切到 `1.234,56` 档后原样印出来。
// ADR-0168「后果」节曾把这类残余判给 review；该票把它机器化。
const noBareToFixedDisplay = {
  meta: {
    type: "problem",
    docs: {
      description:
        "展示文本（模板串插值 / JSX 子节点）里的 `.toFixed(...)` 必须经 `withThousands` 包裹",
    },
    schema: [],
    messages: {
      bareToFixedDisplay:
        "展示位的 `.toFixed(...)` 没套 `withThousands`（SIGLA-1279 / ADR-0168）：" +
        "千分位与小数点是用户偏好，裸 `toFixed` 产物恒为 `.` 小数点无分组，切到非默认档后这一处会跟同屏其它数字不一致。" +
        "修法：`withThousands(x.toFixed(digits))`。回填输入框 / Max 按钮的值不是展示（不进模板串/JSX 子节点），" +
        "不受本规则管——保持 canonical 不变。CSS 几何值 / 确实不是展示用途 → 带理由的 " +
        "`// eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- <理由>`。" +
        "裁定见 docs/adr/0168-number-format-is-a-user-preference-behind-one-kernel-facade.md。",
    },
  },
  create(context) {
    const rel = toPosix(path.relative(REPO_ROOT, context.filename ?? context.getFilename()));
    if (GROUPING_ALLOW.some((re) => re.test(rel))) return {};

    function reportAll(root) {
      const hits = [];
      findBareToFixed(root, hits);
      for (const hit of hits) context.report({ node: hit, messageId: "bareToFixedDisplay" });
    }

    return {
      TemplateLiteral(node) {
        if (isCssValue(node)) return;
        for (const expression of node.expressions) reportAll(expression);
      },
      JSXExpressionContainer(node) {
        if (node.parent.type !== "JSXElement" && node.parent.type !== "JSXFragment") return;
        if (isCssValue(node)) return;
        reportAll(node.expression);
      },
    };
  },
};

// 从 ESLint 报出的 message 反解指纹（baseline 棘轮用：ESLint 的 JSON 输出只给 message，不给 data）。
// 与两条 message 模板**同住一个文件**是刻意的——改文案的人会在下面立刻看到要跟着改的正则。
// 反解失败时调用方必须 fail-closed（抛错），否则会静默产出一份空 baseline，闸当场变哑。
const FINGERPRINT_PATTERNS = {
  "no-manual-quote-rounding": /^禁手搓 `\.(toFixed|toFormat)\((\d+)\)`/u,
  "no-bare-rounding-mode": /^禁裸用 `(ROUND_[A-Z_]+)`/u,
  "no-raw-number-grouping": /^禁门面外的 `(?:\.(toFormat)\(\.\.\.\)|(Intl\.NumberFormat))`/u,
};

/** `no-manual-quote-rounding` + 报错文案 → `toFixed(2)`；无法反解返回 null。 */
export function fingerprintFromMessage(ruleName, message) {
  const matched = FINGERPRINT_PATTERNS[ruleName]?.exec(message);
  if (!matched) return null;
  if (ruleName === "no-manual-quote-rounding") return `${matched[1]}(${matched[2]})`;
  if (ruleName === "no-raw-number-grouping") return matched[1] ?? matched[2];
  return matched[1];
}

export const quoteFormatGate = {
  rules: {
    "no-manual-quote-rounding": noManualQuoteRounding,
    "no-bare-rounding-mode": noBareRoundingMode,
    "no-raw-number-grouping": noRawNumberGrouping,
    "no-raw-percent-display": noRawPercentDisplay,
    "no-bare-tofixed-display": noBareToFixedDisplay,
  },
};
