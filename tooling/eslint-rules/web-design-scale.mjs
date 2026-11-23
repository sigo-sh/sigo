// web-design-scale.mjs — web 字号只准来自角色梯、圆角只准来自四档（ADR-0223 决策 8，SIGLA-1851，父票 SIGLA-1848）。
//
// 罩面 = `apps/web` / `packages/widgets` / `packages/uikit` 的 `src/**`（测试文件除外），见 eslint.config.mjs 对应块。
// 迁移期的「先 warn、按目录升 error」清单已在收尾票（SIGLA-1860）删除：罩面内一律 error，零白名单
// （同 ADR-0186）。单行例外走带理由的 `eslint-disable-next-line`；营销面目录是常设豁免（见下）。
//
// 两条独立 ruleId（理由同 mobile-type-ramp：`no-restricted-syntax` 在本仓被多块整体覆写，独立插件不受块序影响）：
//
//   ① `no-off-ramp-font-size-class`——任意值字号 `text-[13px]` / `text-[length:…]` / `text-(length:--x)`、
//      Tailwind 默认字号类 `text-xs` … `text-9xl`、迁移期别名 `text-2xs`。出口是角色梯 `text-caption` … `text-display-lg`。
//   ② `no-off-scale-radius-class`——任意值圆角 `rounded-[10px]` / `rounded-(--x)`、shadcn `--radius` 派生档与 Tailwind
//      默认档 `rounded` / `rounded-xs` … `rounded-4xl`（含方向前缀 `rounded-t-lg` / `rounded-tl-sm` …）、迁移期别名
//      `rounded-overlay` / `rounded-overlay-panel`。出口是四档 `rounded-control` / `-container` / `-surface` / `-full`
//      （`rounded-none`、`rounded-[inherit]`、同心派生的 `rounded-overlay-item` 放行）。
//
// 射程同 mobile 字号闸：**全部字符串字面量与模板串片段**，不只 `className` 属性——变体表、`cn(...)` 实参、三元分支
// 都是真实存量形态。CSS 文件里的 `@apply` 不在 ESLint 射程。

import { ARBITRARY_FONT_SIZE, REM_SIZE } from "./mobile-type-ramp.mjs";

const ADR = "ADR-0223";
const ADR_PATH = "docs/adr/0223-web-design-system-coherence-roles-patterns-templates.md";

/**
 * 营销面豁免字号规则（ADR-0223 决策 1「营销面不受本梯约束」）：落地页的流体展示标题（`text-[clamp(…)]`）与
 * 导出成位图的分享卡 artwork（`font-sigla-sans`）。**常设名单**，不随迁移收尾删除；圆角规则对它们照常生效。
 * 只登记目录，`scripts/arch-rule-fixtures.mjs` 逐条对账存在性。
 */
export const WEB_TYPE_RAMP_MARKETING_DIRS = [
  "apps/web/src/pages/landing",
  "apps/web/src/account/components/account-activity/performance-share",
];

/** 罩面：三包的运行时源码；测试文件里的类名多是断言实参，不在射程。 */
export const WEB_DESIGN_SCALE_FILES = [
  "apps/web/src/**/*.{ts,tsx}",
  "packages/widgets/src/**/*.{ts,tsx}",
  "packages/uikit/src/**/*.{ts,tsx}",
];
export const WEB_DESIGN_SCALE_IGNORES = ["**/*.{test,spec}.{ts,tsx}", "**/__tests__/**"];

const TYPE_FIX =
  "改用角色梯：`text-caption`(11) · `text-label`(12) · `text-body`(13，默认 UI 文字) · `text-body-lg`(14) · " +
  "`text-title`(16) · `text-title-lg`(18) · `text-headline`(20) · `text-display-sm`(24) · `text-display`(30) · " +
  "`text-display-lg`(36)。按值机械落档：≤11 → caption；11.5–12.5 → label；13–13.5 → body；14–14.5 → body-lg；" +
  "15–16 → title；17–18 → title-lg；19–22 → headline；24–26 → display-sm；28–30 → display；34–36 → display-lg" +
  "（若角色明显是正文，按角色改 body，不按值）。层内层级靠字重 / 颜色，不靠半档字号。";

const RADIUS_FIX =
  "改用四档：`rounded-control`(6，按钮 / 输入 / chip / segmented 轨 / tag) · `rounded-container`(10，卡片 / 分组卡 / " +
  "菜单与 select 浮层) · `rounded-surface`(12，弹窗 / 面板型浮层 / AppShell 内容面板) · `rounded-full`(胶囊)。" +
  "嵌套块走同心：内 = 外 − 内边距（`concentricRadius`，菜单行即 `rounded-overlay-item`）。方向前缀照用：`rounded-t-surface`。";

const UPGRADE_NOTE = `缺档要新增 → 改 packages/design-tokens 并重新生成，别在调用点写数（${ADR}，${ADR_PATH}）。`;

/**
 * 一个类名 token 剥掉「变体前缀 + important」后的 utility：`md:hover:!text-sm` → `text-sm`。
 * 变体本身可带方括号（`[&>div]:` / `min-[1024px]:` / `data-[state=open]:`），任意值里也可能含 `:`
 * （`text-[length:12px]`），故取**方括号 / 圆括号之外**的最后一个 `:` 作切点。
 */
function utilityOf(token) {
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < token.length; i++) {
    const ch = token[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ":" && depth === 0) cut = i + 1;
  }
  return token.slice(cut).replace(/^!/, "").replace(/!$/, "");
}

/** 字号类：任意值 / 括号 CSS 变量（`length:` 提示）/ 默认 rem 档 / `text-2xs`；可带 `/行高` 修饰。 */
const FONT_SIZE_CLASS = new RegExp(
  `^text-(?:\\[([^\\]]+)\\]|\\((length:[^)]+)\\)|(${REM_SIZE}|2xs))(?:/\\S+)?$`,
);

/** 圆角类：可带方向前缀；尺寸段缺省即 Tailwind 的 `rounded`（0.25rem）。 */
const RADIUS_CLASS =
  /^rounded(?:-(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|es|ee))?(?:-(\[[^\]]+\]|\([^)]+\)|[a-z0-9-]+))?$/;

/** 四档 + 胶囊 + 无圆角 + 同心派生的菜单行；`[inherit]` 是继承父级，不是取值。 */
const ON_SCALE_RADIUS = new Set([
  "control",
  "container",
  "surface",
  "full",
  "none",
  "overlay-item",
  "[inherit]",
]);

export function findOffRampFontSizeClasses(text) {
  const hits = [];
  for (const token of text.split(/\s+/)) {
    if (!token.includes("text-")) continue;
    const m = FONT_SIZE_CLASS.exec(utilityOf(token));
    if (m === null) continue;
    const [, arbitrary, paren, named] = m;
    if (named !== undefined || paren !== undefined || ARBITRARY_FONT_SIZE.test(arbitrary))
      hits.push(token);
  }
  return hits;
}

export function findOffScaleRadiusClasses(text) {
  const hits = [];
  for (const token of text.split(/\s+/)) {
    if (!token.includes("rounded")) continue;
    const m = RADIUS_CLASS.exec(utilityOf(token));
    if (m === null) continue;
    const size = m[1];
    if (size === undefined || !ON_SCALE_RADIUS.has(size)) hits.push(token);
  }
  return hits;
}

/** 字符串字面量 + 模板串片段都扫；插值处的半个类名（`rounded-${x}`）分不出档位，不在射程。 */
function classStringRule({ description, messageId, message, find }) {
  return {
    meta: {
      type: "problem",
      docs: { description },
      schema: [],
      messages: { [messageId]: message },
    },
    create(context) {
      const check = (node, text) => {
        for (const token of find(text)) context.report({ node, messageId, data: { token } });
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
}

export const webDesignScale = {
  rules: {
    "no-off-ramp-font-size-class": classStringRule({
      description: "web 禁任意值字号、Tailwind 默认字号类与 text-2xs，字号只准来自角色梯",
      messageId: "offRamp",
      message: `web 禁用越梯字号类 \`{{token}}\`（${ADR} 决策 1 / 8）：任意值与默认档让同一角色在各屏漂成 11 / 12 / 12.5 / 13 / 13.5。${TYPE_FIX}${UPGRADE_NOTE}`,
      find: findOffRampFontSizeClasses,
    }),
    "no-off-scale-radius-class": classStringRule({
      description: "web 禁任意值圆角与 rounded-sm/md/lg/xl/2xl 等派生档，圆角只准来自四档",
      messageId: "offScale",
      message: `web 禁用越档圆角类 \`{{token}}\`（${ADR} 决策 4 / 8）：任意值与 shadcn 派生档让圆角漂成十余种。${RADIUS_FIX}${UPGRADE_NOTE}`,
      find: findOffScaleRadiusClasses,
    }),
  },
};
