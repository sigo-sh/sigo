// mobile-color.mjs — apps/mobile 禁 hex 颜色字面量（ADR-0185 决策 6，SIGLA-1606，父票 SIGLA-1582）。
//
// 颜色只准来自两处色源：主题 token（`packages/design-tokens` 生成进 `palette.generated.ts`，经
// `useThemeColors()` / tailwind 语义类消费）与不随主题翻转的固定色（`ui/foundation/fixedColors.ts`）。
// 就地写 `"#0A0C0D"` / `bg-[#fff]` 让颜色来源不可追溯，light / dark 一切换就露馅——这条闸把它变成结构上不可复发。
//
// 射程：任意字符串字面量 / 模板串片段里的
//   · 整串就是 hex 颜色：`"#fff"` · `"#0A0C0D"` · `"#00000080"`（RN style / 图标 color / SVG 属性）
//   · 串中带字母的 hex：`"0 0 4px #0a0c0d"`（boxShadow）· `"1px solid #fff"` · `shadow-[0_0_2px_#fff]` · SVG XML 里的 `fill="#abc"`
//   · 串中纯数字的 hex 只在「色值语境」咬——紧跟 `[ ( _ : , = " '` 之后：`bg-[#123]` · `border-[color:#000]` · `fill="#000"`；
//     行文里空格后的 `#123`（`Order #123` / `issue #9845`）分不出是色值还是编号，不咬
// 不在射程：注释（行文里引一个色值做说明是合法的）· `rgb()` / `rgba()`（hex 是票面口径）· 数字字面量色 `0xff0000ff`（本仓零用法）。
//
// 文件级放行，**名单写死在本模块**、不进 eslint.config 的 ignores——豁免面由 `arch:rule-fixtures` 逐条对账，
// 加一个文件就得改这里并说清属于哪一类：
//   ① 色源（不是豁免，是颜色该住的地方）：`palette.generated.ts` · `ui/foundation/fixedColors.ts`
//   ② 具名豁免两类（ADR-0185 决策 6，原地注释原因）：
//      · 二维码——必须恒「近黑 on 纯白」才能稳定识别：`ui/primitives/qr-card/QrCard.tsx`
//      · 主题加载前渲染的兜底面——那时主题 / Provider 可能都还不存在：`RootErrorFallback.tsx` · `AppLockGate.tsx`
// 行内 `eslint-disable` 不是豁免通道：它会在本模块名单之外多出第二份真相，review 见到即打回。
//
// 罩面 = `apps/mobile/{src,app}/**` 的运行时源码；测试文件（`*.test.*` / `__mocks__/`）不在罩面——
// 测试替身里的 `useThemeColors: () => ({ text3: "#6b7280" })` 是假数据，不是界面颜色。
// `scripts/` 的出图脚本（SVG / Android vector 生成器）是构建工具、不进运行时，同样不在罩面。见 eslint.config.mjs 对应块。

const ADR = "ADR-0185";

/** 色源：颜色本该住的地方（不计入豁免）。路径相对 apps/mobile。 */
export const HEX_COLOR_SOURCES = [
  "src/platform/theme/palette.generated.ts",
  "src/ui/foundation/fixedColors.ts",
];

/** 具名豁免：类别 → 文件（路径相对 apps/mobile）。只准这两类。 */
export const HEX_NAMED_EXEMPTIONS = {
  "qr-code": ["src/ui/primitives/qr-card/QrCard.tsx"],
  "pre-theme-fallback": [
    "src/platform/errors/RootErrorFallback.tsx",
    "src/platform/app-lock/AppLockGate.tsx",
  ],
};

const ALLOWED_FILES = [...HEX_COLOR_SOURCES, ...Object.values(HEX_NAMED_EXEMPTIONS).flat()];

const HEX = "#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})";
const WHOLE_HEX = new RegExp(`^\\s*${HEX}\\s*$`);
/** 串中 hex：前不接词字符 / `#` / `&`（排除 `&#123;` 实体与 `##`），后不接词字符 / `-`。 */
const EMBEDDED_HEX = new RegExp(`(?<![\\w#&])(${HEX})(?![\\w-])`, "g");
/** 纯数字 hex 只在色值语境里算（前一字符）：类名任意值 / 函数参数 / 下划线空格 / CSS 属性 / 属性赋值。 */
const COLOR_CONTEXT_BEFORE = /[[(_:,="']/;

function isAllowedFile(filename) {
  const normalized = filename.split("\\").join("/");
  return ALLOWED_FILES.some((rel) => normalized.endsWith(`/apps/mobile/${rel}`));
}

/** 返回字符串里的 hex 颜色（原样，供报错点名）。 */
function findHexColors(text) {
  if (WHOLE_HEX.test(text)) return [text.trim()];
  const hits = [];
  for (const match of text.matchAll(EMBEDDED_HEX)) {
    const value = match[1];
    const before = text[match.index - 1] ?? "";
    if (/[a-f]/i.test(value) || COLOR_CONTEXT_BEFORE.test(before)) hits.push(value);
  }
  return hits;
}

const noHexColorLiteral = {
  meta: {
    type: "problem",
    docs: {
      description:
        "apps/mobile 禁 hex 颜色字面量，颜色只准来自主题 token 或 ui/foundation/fixedColors",
    },
    schema: [],
    messages: {
      hex: `apps/mobile 禁 hex 颜色字面量 \`{{value}}\`（${ADR} 决策 6）：颜色来源要可追溯。随主题的颜色走 \`useThemeColors()\` / tailwind 语义类（\`bg-card\` / \`text-muted-foreground\` …，缺档改 packages/design-tokens 再生成）；不随主题翻转的品牌 / 装饰色加进 \`fixedColors\`（apps/mobile/src/ui/foundation/fixedColors.ts，从 ui 入口取）；二维码走 \`QrCard\`。具名豁免只有二维码与主题加载前的兜底面两类，名单在 tooling/eslint-rules/mobile-color.mjs。`,
    },
  },
  create(context) {
    if (isAllowedFile(context.filename)) return {};
    const check = (node, text) => {
      for (const value of findHexColors(text)) {
        context.report({ node, messageId: "hex", data: { value } });
      }
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};

export const mobileColor = {
  rules: { "no-hex-color-literal": noHexColorLiteral },
};
