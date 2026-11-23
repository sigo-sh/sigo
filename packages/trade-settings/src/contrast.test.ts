// 合一对比度闸（ADR-0184 决策 4）：每个 mode × 每个声明了 `contrast` 的 token × 它的承载面。
// 涨跌类（`runtime` 槽）经本包遍历三档 × 冷暖；`outcome-*` 这类非 runtime 槽恒取默认档。
// 取代 uikit `theme-contrast.test.ts`、trade-settings `on-fill-contrast.test.ts` 与 mobile
// `palette.test.ts` 的颜色断言（SIGLA-1576）。闸住涨跌 hex 的拥有者（本包）而非 design-tokens：
// design-tokens 被 uikit 依赖，它再反向依赖本包会成 turbo 环（SIG-53）。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import {
  COLOR_TOKENS,
  CONTRAST_MIN,
  DISABLED_FILL_ALPHA,
  MODES,
  parseColor,
  type ColorToken,
  type ContrastRequirement,
  type ContrastRole,
  type ContrastWaiver,
  type Mode,
  type Rgba,
  type Scheme,
  type Surface,
  type TradeResolver,
} from "@sigla/design-tokens";
import {
  BASE_SCOPE,
  composite,
  contrastRatio,
  isInGamut,
  isScoped,
  scopeLabel,
  SCOPES,
  tokenColor,
  tokenLiteral,
  withAlpha,
  type Scope,
  type TradeResolverFor,
} from "@sigla/design-tokens/testing";

import { resolveFillTones, resolveTradeColorProperties, tradeTextTonesTable } from "./colors";
import {
  COLOR_PREFERENCES,
  UP_TONES,
  type ColorPreference,
  type UpTone,
} from "./store/tradeSettingsSchema";

const TEXT_TONES = tradeTextTonesTable();

function tradeResolver(preference: ColorPreference, upTone: UpTone, scheme: Scheme): TradeResolver {
  const fill = resolveFillTones(preference, upTone);
  const props = resolveTradeColorProperties(preference, upTone, scheme);
  return (source) => {
    switch (source) {
      case "long":
        return TEXT_TONES[preference][upTone][scheme].long;
      case "short":
        return TEXT_TONES[preference][upTone][scheme].short;
      case "long-fill":
        return fill.long;
      case "short-fill":
        return fill.short;
      case "long-wash":
        return props["--long-wash"];
      case "short-wash":
        return props["--short-wash"];
    }
  };
}

const COMBOS = COLOR_PREFERENCES.flatMap((preference) =>
  UP_TONES.map((upTone) => ({ preference, upTone })),
);

const schemeOf = (mode: Mode): Scheme => (mode.endsWith("dark") ? "dark" : "light");
const platformOf = (mode: Mode) => (mode.startsWith("web") ? "web" : "mobile");

/** 3 档 × 2 冷暖 × 2 明暗的解析器只建一次（ADR-0366 后两档同值，仍保留双下标形状）。 */
const RESOLVERS = new Map(
  (["dark", "light"] as const).flatMap((scheme) =>
    COMBOS.map(({ preference, upTone }) => [
      `${scheme}/${preference}/${upTone}`,
      tradeResolver(preference, upTone, scheme),
    ]),
  ),
);

function resolverFor(mode: Mode, preference: ColorPreference, upTone: UpTone): TradeResolverFor {
  const scheme = schemeOf(mode);
  const runtime = RESOLVERS.get(`${scheme}/${preference}/${upTone}`)!;
  const fallback = RESOLVERS.get(`${scheme}/classic/cool`)!;
  return (token) => (token.runtime ? runtime : fallback);
}

function surfaceColor(
  surface: Surface,
  mode: Mode,
  tradeFor: TradeResolverFor,
  scope: Scope,
): Rgba | undefined {
  const raw =
    typeof surface === "string"
      ? tokenColor(surface, mode, tradeFor, scope)
      : (() => {
          const over = tokenColor(surface.over, mode, tradeFor, scope);
          const tint = tokenColor(surface.tint, mode, tradeFor, scope);
          if (!over || !tint) return undefined;
          return composite(
            surface.alpha === undefined ? tint : withAlpha(tint, surface.alpha),
            over,
          );
        })();
  if (!raw || raw.alpha === 1) return raw;
  // 半透明面落在所在屏型的页底上
  const page = tokenColor("background", mode, tradeFor, scope);
  return page && composite(raw, page);
}

const surfaceLabel = (surface: Surface) =>
  typeof surface === "string"
    ? surface
    : `${surface.tint}${surface.alpha === undefined ? "" : `/${Math.round(surface.alpha * 100)}`} over ${surface.over}`;

/**
 * 某承载面在哪些作用域下要量：落在有作用域覆写的面上（grouped 屏的 background / card、sheet 里的面），
 * 或半透明面叠在会被覆写的页底上时，mobile 把四个作用域都量一遍（ADR-0195 决策 6）；其余面各作用域同值，
 * 只量 base，免得矩阵翻倍。
 */
function scopesFor(surface: Surface, mode: Mode): readonly Scope[] {
  if (!mode.startsWith("mobile")) return [BASE_SCOPE];
  const ground = typeof surface === "string" ? surface : surface.over;
  const translucent =
    (tokenColor(ground, mode, resolverFor(mode, "classic", "cool"))?.alpha ?? 1) < 1;
  return isScoped(ground) || (translucent && isScoped("background")) ? SCOPES : [BASE_SCOPE];
}

interface Case {
  readonly label: string;
  readonly key: string;
  readonly platform: "web" | "mobile";
  readonly token: string;
  readonly role: ContrastRole;
  readonly ratio: number;
  readonly threshold: number;
  readonly waiver?: ContrastWaiver | undefined;
}

const tokenEntries = Object.entries(COLOR_TOKENS) as [string, ColorToken][];

/** 被至少一个 mode 实际量到的 `token#要求序号#承载面`——声明了却永远量不到 = 写错了名字或壳。 */
const evaluated = new Set<string>();

function casesFor(name: string, index: number, requirement: ContrastRequirement): Case[] {
  const threshold = Math.max(CONTRAST_MIN[requirement.role ?? "text"], requirement.min ?? 0);
  const modes = MODES.filter(
    (mode) => !requirement.platform || platformOf(mode) === requirement.platform,
  );
  return modes.flatMap((mode) =>
    requirement.on.flatMap((surface) =>
      scopesFor(surface, mode).flatMap((scope) =>
        casesAt(name, index, requirement, mode, surface, scope, threshold),
      ),
    ),
  );
}

function casesAt(
  name: string,
  index: number,
  requirement: ContrastRequirement,
  mode: Mode,
  surface: Surface,
  scope: Scope,
  threshold: number,
): Case[] {
  const key = `${name}#${index}#${surfaceLabel(surface)}`;
  const ratios = COMBOS.flatMap(({ preference, upTone }) => {
    const tradeFor = resolverFor(mode, preference, upTone);
    const fg = tokenColor(name, mode, tradeFor, scope);
    const bg = surfaceColor(surface, mode, tradeFor, scope);
    if (!fg || !bg) return [];
    const ratio = contrastRatio(fg.alpha === 1 ? fg : composite(fg, bg), bg);
    return [{ combo: `${preference}/${upTone}`, ratio }];
  });
  if (ratios.length === 0) return [];
  evaluated.add(key);
  const waiver =
    requirement.contrastWaiver &&
    (!requirement.contrastWaiver.modes || requirement.contrastWaiver.modes.includes(mode))
      ? requirement.contrastWaiver
      : undefined;
  const base = `${mode}${scope === BASE_SCOPE ? "" : ` (${scopeLabel(scope)})`} ${name} on ${surfaceLabel(surface)}`;
  const varies = new Set(ratios.map((r) => r.ratio.toFixed(6))).size > 1;
  const shown = varies ? ratios : ratios.slice(0, 1);
  return shown.map(({ combo, ratio }) => ({
    label: varies ? `${base} [${combo}]` : base,
    platform: platformOf(mode),
    token: name,
    role: requirement.role ?? "text",
    key: `${mode}|${scopeLabel(scope)}|${key}`,
    ratio,
    threshold,
    waiver,
  }));
}

const CASES = tokenEntries.flatMap(([name, token]) =>
  (token.contrast ?? []).flatMap((requirement, index) => casesFor(name, index, requirement)),
);

const declaredPairs = tokenEntries.flatMap(([name, token]) =>
  (token.contrast ?? []).flatMap((requirement, index) =>
    requirement.on.map((surface) => `${name}#${index}#${surfaceLabel(surface)}`),
  ),
);

const show = (ratio: number) => ratio.toFixed(2);

describe("对比度闸（每 mode × 文字类 token × 承载面）", () => {
  it.each(CASES.filter((c) => !c.waiver))("$label ≥ $threshold", ({ ratio, threshold }) => {
    expect(ratio, `实测 ${show(ratio)}`).toBeGreaterThanOrEqual(threshold);
  });

  it.each(CASES.filter((c) => c.waiver))("$label 有豁免，仍守下限", ({ ratio, waiver }) => {
    expect(ratio, waiver!.reason).toBeGreaterThanOrEqual(waiver!.min);
  });

  it("豁免不过期：被豁免的 pair 至少有一组确实不达标（达标了就删 waiver）", () => {
    const byKey = new Map<string, Case[]>();
    for (const c of CASES.filter((item) => item.waiver)) {
      byKey.set(c.key, [...(byKey.get(c.key) ?? []), c]);
    }
    const stale = [...byKey].filter(([, cases]) => cases.every((c) => c.ratio >= c.threshold));
    expect(stale.map(([key]) => key)).toEqual([]);
  });

  it("每条声明的承载面至少在一个 mode 下被量到（拼错 token 名 / 壳写反会在这里红）", () => {
    expect(declaredPairs.filter((pair) => !evaluated.has(pair))).toEqual([]);
  });

  it("声明了对比度的 token，其 oklch 值都在 sRGB 色域内（各浏览器 gamut mapping 不一）", () => {
    // SIGLA-1579：warning / info（及 ring=info）light 档降 chroma 进域后，声明了对比度的
    // oklch token 不得再出 sRGB——浏览器 gamut mapping 各家不一，闸按实值量。
    const outOfGamut = tokenEntries
      .filter(([, token]) => token.contrast)
      .flatMap(([name]) =>
        MODES.flatMap((mode) => {
          const literal = tokenLiteral(name, mode, resolverFor(mode, "classic", "cool"));
          if (!literal?.startsWith("oklch(")) return [];
          return isInGamut(parseColor(literal, () => "transparent")) ? [] : [`${mode} ${name}`];
        }),
      );
    expect(outOfGamut).toEqual([]);
  });
});

describe("覆盖面（旧闸的矩阵在这里仍完整）", () => {
  const count = (token: string, platform: "web" | "mobile", role: ContrastRole = "text") =>
    CASES.filter((c) => c.token === token && c.platform === platform && c.role === role).length;

  // 主题 × 配色档 × 冷暖 × 涨跌：2 × 3 × 2 × 2 = 24（原 trade-settings on-fill-contrast.test.ts）
  it("web on-fill 对实心涨跌填充：24 组", () => {
    expect(count("on-fill", "web")).toBe(2 * COMBOS.length * 2);
  });

  // 禁用态再 × 两个承载面（card / background）
  it("web on-fill 禁用态：48 组", () => {
    expect(count("on-fill", "web", "disabled")).toBe(2 * COMBOS.length * 2 * 2);
  });

  // 原 mobile palette.test.ts「涨跌配色 12 组矩阵」：onFill 对 longFill / shortFill
  it("mobile on-fill 对填充口径：24 组", () => {
    expect(count("on-fill", "mobile")).toBe(2 * COMBOS.length * 2);
  });

  // ADR-0223 决策 2：muted-foreground 在 web 四级面与三档 fill 叠四级面上都要量到（不豁免）
  it("web muted-foreground：四级面 + 三档 fill × 四级面，两档各 16 组", () => {
    const faces = ["background", "card", "modal", "popover"];
    const surfaces = [
      ...faces,
      ...["fill", "fill-2", "fill-3"].flatMap((fill) =>
        faces.map((face) => `${fill} over ${face}`),
      ),
    ];
    for (const mode of ["web-dark", "web-light"]) {
      const measured = new Set(
        CASES.filter(
          (c) => c.token === "muted-foreground" && !c.waiver && c.label.startsWith(`${mode} `),
        ).map((c) => c.label.replace(`${mode} muted-foreground on `, "")),
      );
      expect(
        surfaces.filter((surface) => !measured.has(surface)),
        mode,
      ).toEqual([]);
    }
  });

  // SIG-152 起实心涨跌填充收进 Button 的 `solidFill(token)`，buy / sell 两个 variant 共用这一份
  it("禁用填充透明度与 uikit Button 的 buy / sell 实心填充源码一致", () => {
    const source = readFileSync(
      createRequire(import.meta.url).resolve("../../uikit/src/ui/button.tsx"),
      "utf8",
    );
    const alphas = [...source.matchAll(/disabled:bg-\(--\$\{token\}\)\/(\d+)/g)].map(
      (m) => Number(m[1]) / 100,
    );
    expect(alphas).toEqual([DISABLED_FILL_ALPHA]);
    expect(source).toMatch(/\bbuy: solidFill\("long"\)/);
    expect(source).toMatch(/\bsell: solidFill\("short"\)/);
  });
});
