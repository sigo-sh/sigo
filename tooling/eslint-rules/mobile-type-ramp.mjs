// mobile-type-ramp.mjs — apps/mobile 字号只准来自阶梯（ADR-0186 决策 2，SIGLA-1588，父票 SIGLA-1582）。
//
// 阶梯（`text-caption` … `text-display-lg`）由 `packages/design-tokens` 的 MOBILE_TYPE_RAMP 生成进 mobile
// tailwind；SIGLA-1584 ~ 1587 已把存量 1075 处任意值字号 + 121 处 rem 字号类 + 22 处 style 数字字号一次迁完。
// 迁移是一次性动作，**长回来是持续压力**：照着旧稿 / 别的壳抄一个 `text-[13px]` 永远是最短路径。
// 这条闸把「字号只能来自阶梯」从约定变成结构上不可复发——**零白名单、不设基线**。
//
// 两条独立 ruleId（不进 `no-restricted-syntax`：那个 key 在本仓被 12m / 12b 等多块整体覆写，
// 塞进去就得跟着每块重列，挪块即静默丢失；独立插件不受块序影响）：
//
//   ① `no-off-ramp-font-size-class`——任意字符串字面量 / 模板串片段里出现的
//      · 任意值字号：`text-[13px]` · `text-[0.8rem]` · `text-[length:…]` · `text-[calc(…)]`（含 `/行高` 修饰）
//      · rem 字号类：`text-xs` · `text-sm` · `text-base` · `text-lg` · `text-xl` · `text-2xl` … `text-9xl`
//      ——`inlineRem = 14` 下 rem 类渲染成设计意图的 0.875 倍（ADR-0121 决策 4），是这次漂移的另一半。
//      射程刻意是**全部字符串**而不只 `className` 属性：变体表（`const SIZE = { sm: "text-[12px]" }`）、
//      `cn(...)` 实参、三元分支都是真实存量形态，只认属性会漏掉一半。颜色类 `text-[#…]` / `text-[rgb(…)]`
//      不在本闸射程（hex 另有闸）。
//
//   ② `no-numeric-font-size`——RN style 对象 `fontSize: 13` 与 JSX 属性 `fontSize={13}` / `fontSize="13"`
//      写数字字面量（含三元 / 兜底 / TS 断言 / 解构默认值里的字面量分支）。这是 `text-[13px]` 换个语法的同一件事：读生成器同源的 `typeRamp.<档>.size`。
//      计算字号（盘口按列宽降档、`ProbGauge` 等比缩放）与分享卡 artwork 的具名常量不是字面量，天然不咬——
//      ADR-0186「例外」一节要求的正是「具名常量 + 注明原因」，字面量本身没有合法形态。
//
// 罩面 = `apps/mobile/**`（src / app / 根配置 / 测试一视同仁），见 eslint.config.mjs 对应块。

const ADR = "ADR-0186";

const FIX_GUIDANCE =
  `改用阶梯档：\`text-caption\`(11) · \`text-label\`(12) · \`text-body\`(14) · \`text-title\`(16) · ` +
  `\`text-title-lg\`(18) · \`text-headline\`(20) · \`text-display-sm\`(24) · \`text-display\`(30) · ` +
  `\`text-display-lg\`(36)。旧值 → 新档的取整映射见 docs/adr/0186-mobile-type-ramp-in-design-tokens-zero-arbitrary-font-size.md「映射」一节；` +
  `层内层级靠字重 / 颜色区分，不靠半档字号。缺档要新增 → 改 packages/design-tokens 的 MOBILE_TYPE_RAMP 并重新生成，别在调用点写数（${ADR}）。`;

/** rem 字号类的尺寸名（Tailwind 默认 fontSize 档全集）。 */
export const REM_SIZE = "xs|sm|base|lg|xl|[2-9]xl";

/**
 * 一个类名 token 里的字号类：前面只能是串首、变体前缀的 `:` 或 important 的 `!`；
 * 后面可带 `/行高` 修饰与尾置 `!`，然后必须到 token 尾——`text-small` / `text-smooth` 之类不咬。
 */
const FONT_SIZE_CLASS = new RegExp(`(?:^|[:!])text-(?:\\[([^\\]]+)\\]|(${REM_SIZE}))(?:/\\S+)?!?$`);

/**
 * 任意值里属于「字号」的那些：数字开头的长度（任意单位 / 无单位——颜色值没有以数字开头的形态）、
 * 字号类的类型提示（`length:` / `absolute-size:` / `relative-size:` / `percentage:`）、CSS 数学函数。
 */
export const ARBITRARY_FONT_SIZE =
  /^(?:(?:length|absolute-size|relative-size|percentage):.*|-?(?:\d+\.?\d*|\.\d+)[a-z%]*|(?:calc|clamp|min|max)\(.*)$/;

/**
 * 模板串里「插值 + 单位」拼出来的任意值字号：`` `text-[${n}px]` ``——前一段以 `text-[` 收尾、
 * 后一段以单位 + `]` 开头。只认这一形：裸 `` `text-${x}` `` 分不出字号 / 颜色 / 对齐，且 NativeWind
 * 按源码静态扫类名，动态拼的类本来就不编译（写了即无效），不在本闸射程。
 */
const DYNAMIC_ARBITRARY_TAIL = /(?:^|[\s:!])text-\[$/;
const DYNAMIC_ARBITRARY_HEAD = /^[a-z%]+\]/;

/** 返回字符串里每个越梯字号类 token（原样，供报错点名）。 */
function findOffRampClasses(text) {
  const hits = [];
  for (const token of text.split(/\s+/)) {
    if (!token.includes("text-")) continue;
    const m = FONT_SIZE_CLASS.exec(token);
    if (m === null) continue;
    const [, arbitrary, rem] = m;
    if (rem !== undefined || ARBITRARY_FONT_SIZE.test(arbitrary)) hits.push(token);
  }
  return hits;
}

const noOffRampFontSizeClass = {
  meta: {
    type: "problem",
    docs: {
      description:
        "apps/mobile 禁任意值字号（text-[Npx]）与 rem 字号类（text-xs …），字号只准来自阶梯",
    },
    schema: [],
    messages: {
      offRamp: `apps/mobile 禁用越梯字号类 \`{{token}}\`（${ADR} 决策 2，零白名单）：任意值字号让同一角色在各屏漂成 11 / 12 / 13 / 13.5；rem 字号类在 inlineRem = 14 下被缩成 0.875 倍。${FIX_GUIDANCE}`,
    },
  },
  create(context) {
    const check = (node, text) => {
      for (const token of findOffRampClasses(text)) {
        context.report({ node, messageId: "offRamp", data: { token } });
      }
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        const text = node.value.cooked ?? node.value.raw;
        check(node, text);
        const quasis = node.parent?.quasis ?? [];
        const next = quasis[quasis.indexOf(node) + 1];
        if (next && DYNAMIC_ARBITRARY_TAIL.test(text)) {
          const nextText = next.value.cooked ?? next.value.raw;
          if (DYNAMIC_ARBITRARY_HEAD.test(nextText)) {
            context.report({
              node,
              messageId: "offRamp",
              data: { token: "text-[${…}" + nextText.split(/\s/)[0] },
            });
          }
        }
      },
    };
  },
};

/** TS 只改类型不改值的外壳：`13 as number` / `13 satisfies number` / `x!`。 */
const TS_VALUE_WRAPPERS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
]);

/**
 * 能求值成字面量字号的表达式：`13` / `-13` / `"13"` / `"0.8rem"`（SVG 属性常写字符串），以及它们
 * 藏在三元 / `??` `||` 兜底 / TS 断言 / 解构默认值（`{ fontSize = 12 }`）里的形态——任一分支是字面量即咬。
 * 计算字号（`Math.max(…)` / `size * 0.3`）是调用 / 运算，不在此列。
 */
function hasLiteralFontSize(node) {
  if (!node) return false;
  switch (node.type) {
    case "Literal":
      return (
        typeof node.value === "number" ||
        (typeof node.value === "string" &&
          /^\s*-?(?:\d+\.?\d*|\.\d+)\s*[a-z%]*\s*$/i.test(node.value))
      );
    case "UnaryExpression":
      return node.operator === "-" && hasLiteralFontSize(node.argument);
    case "ConditionalExpression":
      return hasLiteralFontSize(node.consequent) || hasLiteralFontSize(node.alternate);
    case "LogicalExpression":
      return hasLiteralFontSize(node.left) || hasLiteralFontSize(node.right);
    case "AssignmentPattern":
      return hasLiteralFontSize(node.right);
    default:
      return TS_VALUE_WRAPPERS.has(node.type) && hasLiteralFontSize(node.expression);
  }
}

const isFontSizeKey = (key) =>
  (key?.type === "Identifier" && key.name === "fontSize") ||
  (key?.type === "Literal" && key.value === "fontSize");

const noNumericFontSize = {
  meta: {
    type: "problem",
    docs: {
      description: "apps/mobile 禁 fontSize 写数字字面量，读 typeRamp.<档>.size",
    },
    schema: [],
    messages: {
      numeric: `apps/mobile 禁 \`fontSize\` 写数字字面量（${ADR} 决策 2，零白名单）：这是 \`text-[Npx]\` 换个语法。RN style / SVG 属性要数字字号就读生成器同源常量 \`typeRamp.<档>.size\`（apps/mobile/src/platform/theme/typeRamp.generated.ts）；算出来的字号（自适应降档 / 等比缩放）基准取阶梯；分享卡这类导出成位图的 artwork 用具名常量并注明原因。${FIX_GUIDANCE}`,
    },
  },
  create(context) {
    return {
      Property(node) {
        if (isFontSizeKey(node.key) && hasLiteralFontSize(node.value)) {
          context.report({ node: node.value, messageId: "numeric" });
        }
      },
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "fontSize") return;
        const value =
          node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value;
        if (hasLiteralFontSize(value)) context.report({ node, messageId: "numeric" });
      },
    };
  },
};

export const mobileTypeRamp = {
  rules: {
    "no-off-ramp-font-size-class": noOffRampFontSizeClass,
    "no-numeric-font-size": noNumericFontSize,
  },
};
