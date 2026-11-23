import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * 颜色 token 总表 —— 真相源 = packages/uikit/src/styles/theme.css（ADR-0056 shadcn 语义槽）。
 *
 * 形态（本 story 的三条硬约定）：
 *   1. 单列跟随全局 Theme toolbar：不自己管主题，值随 documentElement 的 .dark class 实时解析。
 *      切上方 toolbar 的 Dark/Light 看另一主题（新系统主题模型 = 整档 .dark class，无法同屏两主题）。
 *   2. 展示 raw `--*` 语义槽（真相源）；不展示 `--color-*` Tailwind 桥接名（值相同）。
 *   3. drift 校验兜底：枚举 :root/.dark 实际定义的 token 与下方清单 diff，
 *      「CSS 有表没列」/「表列 CSS 没有」都在顶部红字报警 —— 根治 story 随 theme.css 改动静默过时。
 */

type TokenGroup = {
  label: string;
  tokens: string[];
};

// 展示清单：按 shadcn 自然类别分组。新增 token 只需补进此表，drift 校验会盯着两边同步。
const TOKEN_GROUPS: TokenGroup[] = [
  {
    label: "base（shadcn 语义槽）",
    tokens: [
      "--background",
      "--foreground",
      "--card",
      "--card-foreground",
      "--popover",
      "--popover-foreground",
      "--primary",
      "--primary-foreground",
      "--secondary",
      "--secondary-foreground",
      "--muted",
      "--muted-foreground",
      "--accent",
      "--accent-foreground",
      "--destructive",
      "--destructive-foreground",
      "--border",
      "--input",
      "--ring",
    ],
  },
  {
    label: "namespace 扩展（shadcn 无槽，见 ADR-0056 决策 #6）",
    tokens: [
      "--tooltip",
      "--tooltip-foreground",
      "--success",
      "--warning",
      "--info",
      "--overlay-border", // 浮层内分隔线（ADR-0056 Addendum）：浮层根局部覆写 --border
    ],
  },
  {
    label: "trading（交易涨跌，hex：交易员肌肉记忆认色）",
    tokens: ["--long", "--short", "--long-wash", "--short-wash", "--chart-cursor-fill"],
  },
  {
    label: "chart",
    tokens: ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5"],
  },
  {
    label: "sidebar",
    tokens: [
      "--sidebar",
      "--sidebar-foreground",
      "--sidebar-primary",
      "--sidebar-primary-foreground",
      "--sidebar-accent",
      "--sidebar-accent-foreground",
      "--sidebar-border",
      "--sidebar-ring",
    ],
  },
];

// drift 校验只盯「随主题变的语义色槽」。桥接名 / 非色 token 排除。
const DRIFT_IGNORE_PREFIXES = ["--color-", "--shadow-", "--elevation-"];
const DRIFT_IGNORE_EXACT = new Set(["--radius"]);

// selector 命中 :root / .dark（按逗号拆，容忍 `:root, :host` 之类组合选择器）。
function selectorTargetsTheme(selectorText: string): boolean {
  return selectorText.split(",").some((s) => {
    const sel = s.trim();
    return sel === ":root" || sel === ".dark";
  });
}

// 递归收集 :root / .dark 里定义的自定义属性；钻进 @layer / @media 等 grouping rule。
function collectFromRules(rules: CSSRuleList, found: Set<string>): void {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSStyleRule) {
      if (!selectorTargetsTheme(rule.selectorText)) continue;
      const { style } = rule;
      for (let i = 0; i < style.length; i++) {
        const prop = style[i];
        if (!prop || !prop.startsWith("--")) continue;
        if (DRIFT_IGNORE_EXACT.has(prop)) continue;
        if (DRIFT_IGNORE_PREFIXES.some((p) => prop.startsWith(p))) continue;
        found.add(prop);
      }
    } else if ("cssRules" in rule) {
      // @layer / @media / @supports 等 grouping rule：钻进去（Tailwind v4 可能把 :root 包进 @layer）
      collectFromRules((rule as CSSGroupingRule).cssRules, found);
    }
  }
}

// 枚举 :root / .dark 里实际定义的自定义属性（跨 sheet，跳过跨源 sheet）。
function collectDefinedTokens(): Set<string> {
  const found = new Set<string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // 跨源 sheet 读 cssRules 会抛 SecurityError
    }
    collectFromRules(rules, found);
  }
  return found;
}

type Drift = { stale: string[]; missing: string[] };

function computeDrift(): Drift {
  const declared = new Set(TOKEN_GROUPS.flatMap((g) => g.tokens));
  const defined = collectDefinedTokens();
  return {
    stale: [...declared].filter((t) => !defined.has(t)).sort(), // 表列了但 theme.css 已无
    missing: [...defined].filter((t) => !declared.has(t)).sort(), // theme.css 有但表没展示
  };
}

function getTokenName(token: string) {
  return token.replace(/^--/, "");
}

// getComputedStyle 对未注册的自定义属性返回 author 原文（oklch / hex / rgba 原样）。
// rgba 带半透明时补个百分比提示，其余照原样。
function describeValue(raw: string): string {
  const value = raw.trim();
  const alphaMatch = value.match(/^rgba\([^)]*,\s*([\d.]+)\s*\)$/);
  if (alphaMatch && Number(alphaMatch[1]) < 1) {
    return `${value} · ${Math.round(Number(alphaMatch[1]) * 100)}%`;
  }
  return value;
}

// 棋盘格：半透明 swatch 落在其上才能看出透明度。
const CHECKER = "repeating-conic-gradient(oklch(0.6 0 0) 0 25%, transparent 0 50%) 0 0 / 10px 10px";

function ColorSwatch({ token }: { token: string }) {
  return (
    <span
      className="border-border/50 inline-block size-5 shrink-0 overflow-hidden rounded"
      style={{ backgroundImage: CHECKER }}
    >
      {/* var() 直接交浏览器渲染 → 原生支持 oklch、随当前主题作用域解析 */}
      <span className="block size-full" style={{ background: `var(${token})` }} />
    </span>
  );
}

// 主题切换由全局 decorator 改 documentElement.classList 触发；观察它以重算解析值。
function useThemeVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setVersion((v) => v + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return version;
}

function ColorTokenTable() {
  // 全局 toolbar 切主题 → MutationObserver bump version → 本组件重渲染 →
  // 下面 render 期重新读 computed style（外部系统只读、幂等，故不进 state，避免 setState-in-effect）。
  const version = useThemeVersion();
  void version; // 显式声明依赖：version 变即重算

  const cs = getComputedStyle(document.documentElement);
  const groups = TOKEN_GROUPS.map((g) => ({
    label: g.label,
    rows: g.tokens.map((token) => ({ token, value: cs.getPropertyValue(token).trim() })),
  }));
  const drift = computeDrift();

  const inSync = drift.stale.length === 0 && drift.missing.length === 0;

  return (
    <div className="w-full max-w-3xl">
      {/* drift 报警 */}
      {inSync ? (
        <div className="text-success mb-4 text-xs">✓ 与 theme.css 同步</div>
      ) : (
        <div className="mb-4 space-y-1 text-xs">
          {drift.stale.length > 0 && (
            <div className="border-destructive/50 text-destructive rounded border px-3 py-2">
              表内 {drift.stale.length} 个 token 在 theme.css 已不存在（应从本表删除）：
              <span className="font-mono"> {drift.stale.join(", ")}</span>
            </div>
          )}
          {drift.missing.length > 0 && (
            <div className="border-warning/50 text-warning rounded border px-3 py-2">
              theme.css 有 {drift.missing.length} 个 token 未在本表展示（应补进 TOKEN_GROUPS）：
              <span className="font-mono"> {drift.missing.join(", ")}</span>
            </div>
          )}
        </div>
      )}

      {/* 表头 */}
      <div className="border-border text-muted-foreground grid grid-cols-[1fr_auto] gap-4 border-b px-3 py-2 text-xs font-semibold">
        <div>Name</div>
        <div>Value</div>
      </div>

      {/* 分组 */}
      {groups.map((group) => (
        <div key={group.label}>
          <div className="text-foreground px-3 pt-5 pb-2 text-sm font-semibold">{group.label}</div>
          {group.rows.map((row) => (
            <div
              key={row.token}
              className="border-border/60 grid grid-cols-[1fr_auto] items-center gap-4 border-b px-3 py-2"
            >
              <span className="text-foreground truncate font-mono text-xs">
                {getTokenName(row.token)}
              </span>
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground truncate text-right font-mono text-xs">
                  {row.value ? describeValue(row.value) : "—"}
                </span>
                <ColorSwatch token={row.token} />
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const meta: Meta = {
  title: "Colors",
  parameters: {
    layout: "fullscreen",
    docs: {
      source: { code: "// Color tokens 真相源：packages/uikit/src/styles/theme.css（ADR-0056）" },
    },
  },
};

export default meta;
type Story = StoryObj;

export const Color: Story = {
  render: () => (
    <div>
      <h1 className="text-foreground mb-1 text-lg font-semibold">Color tokens</h1>
      <p className="text-muted-foreground mb-6 text-xs">
        真相源 theme.css（ADR-0056）· 切上方 Theme toolbar 看 Dark / Light
      </p>
      <ColorTokenTable />
    </div>
  ),
};
