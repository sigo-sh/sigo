// mobile-screen.mjs — apps/mobile 屏根必须走 `Screen` 原语（ADR-0195 决策 3）。
//
// 屏型（plain / grouped）是作用域：`Screen` 声明它，`bg-background` / `bg-card` / `useThemeColors()` 在子树里
// 按屏型取值（plain 白底灰面板、grouped 灰底白卡）。手写 `<View className="flex-1 bg-background">` 当屏根，
// 屏型就没人声明，grouped 屏会静默退回 plain 的配色——这条闸把它变成结构上不可复发。
//
// 射程：`src/screens/**` 与 `app/**` 里，className 静态串同时含 `flex-1` 与 `bg-background` 的 JSX 属性
// （屏根的写法）。吸顶头部 / 吸底操作条这类非根部件只写 `bg-background`、不带 `flex-1`，不咬；
// 自己就声明作用域的 `ThemeScope`（Gallery 预览画布）不咬。
// 罩面不含测试文件（测试替身不是屏）；`src/ui/**` 不在罩面（`Screen` 自己就在那里）。

const ADR = "ADR-0195";

function classTokens(node) {
  const value = node.value;
  if (!value) return null;
  if (value.type === "Literal" && typeof value.value === "string") return value.value.split(/\s+/);
  if (value.type === "JSXExpressionContainer") {
    const expr = value.expression;
    if (expr.type === "Literal" && typeof expr.value === "string") return expr.value.split(/\s+/);
    if (expr.type === "TemplateLiteral") {
      return expr.quasis.flatMap((q) => (q.value.cooked ?? q.value.raw).split(/\s+/));
    }
  }
  return null;
}

const noHandRolledScreenRoot = {
  meta: {
    type: "problem",
    docs: { description: "apps/mobile 屏根走 Screen 原语声明屏型，不手写 flex-1 bg-background 根" },
    schema: [],
    messages: {
      root: `屏根不手写 \`flex-1 bg-background\`（${ADR} 决策 3）：用 \`<Screen surface="plain" | "grouped">\`（从 ui 入口取）声明屏型——plain = 交易 / 行情 / 列表 / 聊天 / 钱包流程，grouped = 设置 / 账户 / 表单。底色、卡片面随屏型作用域自动取值。SafeAreaView 根保留，外面包一层 Screen。`,
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name?.name !== "className") return;
        if (node.parent?.name?.name === "ThemeScope") return;
        const tokens = classTokens(node);
        if (tokens?.includes("flex-1") && tokens.includes("bg-background")) {
          context.report({ node, messageId: "root" });
        }
      },
    };
  },
};

export const mobileScreen = {
  rules: { "no-hand-rolled-screen-root": noHandRolledScreenRoot },
};
