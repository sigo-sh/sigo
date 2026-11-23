// mobile-gutter.mjs — apps/mobile 页边距只准走 `gutter` token（SIGLA-1772，父票 SIGLA-1758）。
//
// 稿里页边距恒为 16pt；`inlineRem = 14`（ADR-0121，不改）下 `px-4` / `mx-4` / `p-4` 渲染成 14pt，系统性差 2pt。
// 页边距统一写 `px-gutter` / `mx-gutter` / `-mx-gutter` / `p-gutter`（tailwind `spacing.gutter = 16px`）。
//
// 一条规则 `no-raw-page-margin`，咬两类写法（组件内部 padding，如卡片 `px-4 py-3.5`，按稿取值、不在射程）：
//   ① 横向外边距 `mx-4` / `-mx-4` / `mx-[16px]`——外边距本质是布局边距，没有「组件内部」的合法形态；
//   ② 页边距载体上的 `px-4` / `p-4` / `px-[16px]` / `p-[16px]`——载体 = JSX 属性
//      `contentContainerClassName` / `tabsClassName`（滚动内容区与 tab 条的边距）。
// 罩面 = `apps/mobile/**`，零白名单。

const ADR = "SIGLA-1772";

const MARGIN_RE = /(?:^|[:!\s])-?mx-(?:4|\[16px\])(?:!|$)/;
const PADDING_RE = /(?:^|[:!\s])(?:px|p)-(?:4|\[16px\])(?:!|$)/;
const CARRIER_ATTRS = new Set(["contentContainerClassName", "tabsClassName"]);

const tokens = (text) => text.split(/\s+/).filter(Boolean);

function inCarrierAttribute(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === "JSXAttribute") {
      return p.name.type === "JSXIdentifier" && CARRIER_ATTRS.has(p.name.name);
    }
    if (p.type === "Program") return false;
  }
  return false;
}

const noRawPageMargin = {
  meta: {
    type: "problem",
    docs: { description: "apps/mobile 页边距只准走 gutter token（px-gutter / mx-gutter）" },
    schema: [],
    messages: {
      raw: `apps/mobile 页边距禁写 \`{{token}}\`（${ADR}）：inlineRem = 14 下 \`-4\` 档渲染成 14pt，稿里页边距是 16pt。改用 \`px-gutter\` / \`mx-gutter\` / \`-mx-gutter\` / \`p-gutter\`（tailwind spacing.gutter = 16px）；组件内部 padding（卡片 / 行内）不是页边距，按稿取值，不受本闸约束。`,
    },
  },
  create(context) {
    const check = (node, text) => {
      for (const token of tokens(text)) {
        if (MARGIN_RE.test(token) || (PADDING_RE.test(token) && inCarrierAttribute(node))) {
          context.report({ node, messageId: "raw", data: { token } });
        }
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

export const mobileGutter = {
  rules: { "no-raw-page-margin": noRawPageMargin },
};
