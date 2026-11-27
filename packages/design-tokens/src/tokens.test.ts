import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { test } from "vitest";

import { renderBoardStylesheets } from "./board.ts";
import { BRAND_ACCENT } from "./brand.ts";
import { composite, contrastRatio, isInGamut, parseColor, type Rgba, withAlpha } from "./color.ts";
import { CONTRAST_MIN, type Surface } from "./contrast.ts";
import { renderWebThemeCss } from "./css.ts";
import { renderMobileThemeArtifacts } from "./mobile.ts";
import { MODES, isAbsent, platformOf, type Mode } from "./modes.ts";
import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from "./motion.ts";
import { TERMINAL_SCHEMES } from "./primitives.ts";
import { tokenColor, tokenLiteral } from "./resolve.ts";
import {
  ELEVATION,
  IOS_METRICS,
  MOBILE_TYPE_RAMP,
  RADIUS,
  WEB_DENSITY,
  WEB_LAYOUT,
  WEB_RADIUS,
  WEB_TYPE_RAMP,
  webRadiusDeclarations,
} from "./rules.ts";
import { COLOR_TOKENS, type ColorToken } from "./semantic.ts";
import { terminalPalette, terminalPaletteName } from "./terminal.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const TOKENS = COLOR_TOKENS as Readonly<Record<string, ColorToken>>;

function color(name: string, mode: Mode): Rgba {
  const value = tokenColor(name, mode);
  assert.ok(value, `${mode} ${name}`);
  return value;
}

/** 承载面落成不透明色：token 面叠在 background 上（面本身可能半透明）；合成面先叠 tint。 */
function surfaceColor(surface: Surface, mode: Mode): Rgba | undefined {
  const base = tokenColor("background", mode);
  if (!base) return undefined;
  if (typeof surface === "string") {
    const fill = tokenColor(surface, mode);
    return fill && composite(fill, base);
  }
  const over = tokenColor(surface.over, mode);
  const tint = tokenColor(surface.tint, mode);
  if (!over || !tint) return undefined;
  return composite(withAlpha(tint, surface.alpha ?? 1), composite(over, base));
}

function ratio(foreground: string, background: string, mode: Mode): number {
  const bg = surfaceColor(background, mode);
  assert.ok(bg, `${mode} ${background}`);
  return contrastRatio(composite(color(foreground, mode), bg), bg);
}

test("mode 是 web / ios / android × dark / light 六档", () => {
  assert.equal(MODES.length, 6);
  assert.deepEqual([...new Set(MODES.map(platformOf))], ["web", "ios", "android"]);
});

test("每个 token 六档齐全，absent 必须写理由", () => {
  for (const [name, token] of Object.entries(TOKENS)) {
    assert.deepEqual(Object.keys(token.values).sort(), [...MODES].sort(), name);
    for (const value of Object.values(token.values)) {
      if (isAbsent(value)) assert.ok(value.absent.length > 0, name);
    }
  }
  for (const [name, values] of Object.entries(ELEVATION)) {
    assert.deepEqual(Object.keys(values).sort(), [...MODES].sort(), name);
  }
});

test("关键槽取画板值", () => {
  assert.equal(tokenLiteral("accent", "web-dark"), "#8B93FF");
  assert.equal(tokenLiteral("accent", "web-light"), "#4F57D9");
  assert.equal(tokenLiteral("background", "web-dark"), "#0B0B0D");
  assert.equal(tokenLiteral("background", "web-light"), "#FFFFFF");
  assert.equal(tokenLiteral("status-attention", "web-dark"), "#F2A33A");
  assert.equal(tokenLiteral("status-attention", "ios-dark"), "#FF9F0A");
  assert.equal(tokenLiteral("status-attention", "android-dark"), "#FFB86B");
  assert.equal(tokenLiteral("accent", "android-dark"), "#BCC2FF");
  assert.equal(tokenLiteral("background", "ios-dark"), "#000000");
  assert.equal(tokenLiteral("background", "ios-light"), "#FFFFFF");
  assert.equal(tokenLiteral("ring", "web-dark"), "var(--accent)");
  assert.equal(BRAND_ACCENT.light, "#4F57D9");
});

test("卡片方案 token 取 MainCards 画板值，web 与 mobile 都产出", () => {
  // 期望值抄自 docs/design/README.md「窗格卡片」与 Foundations 画板，不从源码推导。
  const expected: Record<string, readonly [dark: string, light: string]> = {
    ground: ["#0A0A0C", "#EDEDF0"],
    "card-dim": ["#16161B", "#F6F6F8"],
    "seg-bg": ["rgba(255,255,255,0.05)", "rgba(0,0,0,0.05)"],
    "seg-on": ["#2A2A32", "#FFFFFF"],
    "needs-ring": ["rgba(242,163,58,0.45)", "rgba(180,83,9,0.32)"],
  };
  for (const [name, [dark, light]] of Object.entries(expected)) {
    for (const platform of ["web", "android"] as const) {
      assert.equal(tokenLiteral(name, `${platform}-dark`), dark, `${platform} ${name}`);
      assert.equal(tokenLiteral(name, `${platform}-light`), light, `${platform} ${name}`);
    }
    assert.ok(tokenLiteral(name, "ios-dark"), `ios ${name}`);
  }
  assert.equal(tokenLiteral("card", "web-dark"), "#1D1D23");
  assert.equal(tokenLiteral("card", "web-light"), "#FFFFFF");
  assert.equal(tokenLiteral("text-3", "web-dark"), "#8B8B95");
  assert.equal(tokenLiteral("text-3", "web-light"), "#5F5F69");
  assert.equal(
    ELEVATION.lift["web-dark"],
    "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)",
  );
  assert.equal(ELEVATION.rest["web-light"], "0 0 0 1px rgba(0, 0, 0, 0.06)");
  for (const mode of ["ios-dark", "android-light"] as const) {
    assert.ok(ELEVATION.lift[mode], mode);
    assert.ok(ELEVATION.rest[mode], mode);
  }
});

test("迁移期别名与图表槽不再回到词表", () => {
  const names = new Set<string>(Object.keys(COLOR_TOKENS));
  const removed = /^(info|working|success|warning|sidebar-.+|chart-.+)$/;
  assert.deepEqual(
    [...names].filter((name) => removed.test(name)),
    [],
  );
});

test("平台专用槽只在本平台产出", () => {
  for (const name of ["glass", "glass-edge", "glass-highlight", "badge"]) {
    for (const mode of MODES) {
      const present = tokenLiteral(name, mode) !== undefined;
      assert.equal(present, platformOf(mode) === "ios", `${mode} ${name}`);
    }
  }
  for (const name of ["pane-focus-ring", "pane-focus-head", "hover", "popover"]) {
    for (const mode of MODES) {
      assert.equal(tokenLiteral(name, mode) !== undefined, platformOf(mode) === "web", name);
    }
  }
});

test("每个有值的槽都能求值且落在 sRGB 色域内", () => {
  const outOfGamut = MODES.flatMap((mode) =>
    Object.keys(TOKENS).filter((name) => {
      const value = tokenLiteral(name, mode) === undefined ? undefined : tokenColor(name, mode);
      return value !== undefined && !isInGamut(value);
    }),
  );
  assert.deepEqual(outOfGamut, []);
});

test("对比度闸：文字 / 图标槽在声明的承载面上过阈值", () => {
  let checked = 0;
  for (const [name, token] of Object.entries(TOKENS)) {
    const requirement = token.contrast;
    if (!requirement) continue;
    for (const mode of MODES) {
      if (requirement.platform && requirement.platform !== platformOf(mode)) continue;
      if (tokenColor(name, mode) === undefined) continue;
      const waived = requirement.contrastWaiver?.modes?.includes(mode) ?? false;
      const min = waived
        ? requirement.contrastWaiver!.min
        : (requirement.min ?? CONTRAST_MIN[requirement.role ?? "text"]);
      for (const surface of requirement.on) {
        const bg = surfaceColor(surface, mode);
        if (!bg) continue;
        const value = contrastRatio(composite(color(name, mode), bg), bg);
        assert.ok(
          value >= min,
          `${mode} ${name} on ${JSON.stringify(surface)}: ${value.toFixed(2)} < ${min}`,
        );
        checked++;
      }
    }
  }
  assert.ok(checked > 100, `只断言了 ${checked} 组`);
});

test("web 主文字在 background / card 上达到 7:1", () => {
  for (const mode of ["web-dark", "web-light"] as const) {
    for (const surface of ["background", "card"]) {
      assert.ok(ratio("foreground", surface, mode) >= 7, `${mode} ${surface}`);
    }
  }
});

test("web 卡片方案：三级文字在 ground / card-dim / card 上达到 4.5:1，分段选中面上次要文字可读", () => {
  for (const mode of ["web-dark", "web-light"] as const) {
    for (const surface of ["ground", "card-dim", "card"]) {
      assert.ok(ratio("text-3", surface, mode) >= 4.5, `${mode} text-3 on ${surface}`);
      assert.ok(ratio("muted-foreground", surface, mode) >= 4.5, `${mode} muted on ${surface}`);
    }
    assert.ok(ratio("muted-foreground", "seg-on", mode) >= 4.5, `${mode} muted on seg-on`);
  }
});

test("web：半透明 fill-2 叠 card 后，次要文字仍达到 4.5:1", () => {
  for (const mode of ["web-dark", "web-light"] as const) {
    const card = surfaceColor("card", mode);
    assert.ok(card);
    const filled = composite(color("fill-2", mode), card);
    const text = composite(color("muted-foreground", mode), filled);
    assert.ok(contrastRatio(text, filled) >= 4.5, mode);
  }
});

test("web 圆角、布局与密度 token 固定", () => {
  assert.deepEqual(WEB_RADIUS, { mark: 5, control: 6, container: 10, surface: 12, full: 999 });
  assert.deepEqual(
    webRadiusDeclarations().map(({ name }) => name),
    ["mark", "control", "container", "surface", "overlay-item"],
  );
  assert.equal(WEB_LAYOUT.row, 36);
  assert.ok(WEB_LAYOUT["row-dense"] < WEB_LAYOUT.row);
  assert.ok(WEB_LAYOUT.row < WEB_LAYOUT["row-comfy"]);
  assert.ok(WEB_DENSITY.compact.row < WEB_LAYOUT.row);
  assert.ok(WEB_DENSITY.compact["row-dense"] < WEB_LAYOUT["row-dense"]);
  assert.equal(IOS_METRICS["grouped-radius"], 22);
  assert.equal(RADIUS.grouped, IOS_METRICS["grouped-radius"]);
});

test("字号阶梯单调、行高不小于字号", () => {
  const ramps = [WEB_TYPE_RAMP, MOBILE_TYPE_RAMP.ios, MOBILE_TYPE_RAMP.android];
  for (const ramp of ramps) {
    const steps = Object.values(ramp);
    const sizes = steps.map(({ size }) => size);
    assert.deepEqual(
      sizes,
      [...sizes].sort((a, b) => a - b),
    );
    for (const step of steps) assert.ok(step.lineHeight >= step.size, step.usage);
  }
  assert.deepEqual(Object.keys(MOBILE_TYPE_RAMP.ios), Object.keys(MOBILE_TYPE_RAMP.android));
  assert.deepEqual(WEB_TYPE_RAMP["body-sm"], {
    size: 12,
    lineHeight: 18,
    usage: WEB_TYPE_RAMP["body-sm"].usage,
  });
  assert.equal(WEB_TYPE_RAMP.headline.size, 22);
  assert.equal(MOBILE_TYPE_RAMP.ios.body.size, 15);
  assert.equal(MOBILE_TYPE_RAMP.android.body.size, 14);
});

test("动效不过冲且状态时长不超过 400ms", () => {
  for (const [name, [x1, y1, x2, y2]] of Object.entries(MOTION_EASING)) {
    for (const x of [x1, x2]) assert.ok(x >= 0 && x <= 1, name);
    for (const y of [y1, y2]) assert.ok(y >= 0 && y <= 1, name);
  }
  for (const [name, { value }] of Object.entries(MOTION_DURATION)) {
    if (name !== "pulse") assert.ok(value <= 400, name);
  }
  for (const [name, spring] of Object.entries(MOTION_SPRING)) {
    const zeta = spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass));
    const overshoot = zeta >= 1 ? 0 : Math.exp((-zeta * Math.PI) / Math.sqrt(1 - zeta * zeta));
    assert.ok(overshoot <= 0.01, name);
  }
});

test("提交的 theme.css 与 token 源同步", () => {
  const committed = readFileSync(join(repo, "packages/design-tokens/src/theme.css"), "utf8");
  assert.equal(committed, renderWebThemeCss());
});

test("提交的 mobile 生成物与 token 源同步", () => {
  for (const artifact of renderMobileThemeArtifacts()) {
    const committed = readFileSync(join(repo, artifact.path), "utf8");
    assert.equal(committed, artifact.content, artifact.path);
    assert.ok(artifact.content.length > 0, artifact.path);
  }
});

test("theme.css 生成关键 bridge、等宽字体与密度作用域", () => {
  const css = renderWebThemeCss();
  for (const needle of [
    "--color-background: var(--background);",
    "--color-accent: var(--accent);",
    "--color-status-attention: var(--status-attention);",
    "--radius-mark: 5px;",
    "--radius-control: 6px;",
    "--spacing-row: 36px;",
    "--text-body: 0.8125rem;",
    "--text-body-sm: 0.75rem;",
    '--font-mono: "JetBrains Mono"',
    '[data-density="compact"] {\n  --spacing-row: 32px;',
    "--ease-standard: cubic-bezier(0.4, 0, 0.2, 1);",
  ]) {
    assert.ok(css.includes(needle), needle);
  }
});

test("web 的 tailwind-merge 清单登记了全部字号与圆角档", () => {
  const utils = readFileSync(join(repo, "apps/web/src/ui/lib/utils.ts"), "utf8");
  for (const name of Object.keys(WEB_TYPE_RAMP)) assert.ok(utils.includes(`"${name}"`), name);
  for (const { name } of webRadiusDeclarations()) assert.ok(utils.includes(`"${name}"`), name);
});

test("终端配色三档：前景、dim 与彩色 ANSI 在本档底上达到 4.5:1", () => {
  const solid = (value: string) => parseColor(value, () => undefined);
  for (const [name, palette] of Object.entries(TERMINAL_SCHEMES)) {
    const background = solid(palette.background);
    const chromatic = palette.ansi.filter((_, index) => index % 8 !== 0 && index % 8 !== 7);
    assert.equal(chromatic.length, 12);
    for (const value of [palette.foreground, palette.dim, ...chromatic]) {
      const ratio = contrastRatio(solid(value), background);
      assert.ok(ratio >= CONTRAST_MIN.text, `${name} ${value} ${ratio.toFixed(2)}`);
    }
  }
});

test("终端「跟随主题」深色是 Sigo、浅色是纸张，与 terminal-* token 同值", () => {
  assert.equal(terminalPaletteName("theme", "dark"), "sigo");
  assert.equal(terminalPaletteName("theme", "light"), "paper");
  assert.equal(terminalPaletteName("contrast", "light"), "contrast");
  for (const [mode, palette] of [
    ["web-dark", terminalPalette("theme", "dark")],
    ["web-light", terminalPalette("theme", "light")],
  ] as const) {
    assert.equal(tokenLiteral("terminal-background", mode), palette.background);
    assert.equal(tokenLiteral("terminal-foreground", mode), palette.foreground);
    assert.equal(tokenLiteral("terminal-dim", mode), palette.dim);
  }
});

test("画板样式表由 token 生成：Desk / Web 取 web 档，iOS 取 ios 档", () => {
  const sheets = new Map(renderBoardStylesheets().map((sheet) => [sheet.path, sheet.content]));
  assert.deepEqual([...sheets.keys()], ["docs/design/sigo-desk.css", "docs/design/sigo-ios.css"]);
  const desk = sheets.get("docs/design/sigo-desk.css") ?? "";
  const ios = sheets.get("docs/design/sigo-ios.css") ?? "";
  for (const sheet of [desk, ios]) assert.ok(sheet.startsWith("/* 生成产物，勿手改。"), sheet);

  const block = (css: string, selector: string) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, selector);
    return css.slice(start, css.indexOf("}", start));
  };
  const deskDark = block(desk, ".sd-dark");
  const deskLight = block(desk, ".sd-light");
  assert.ok(deskDark.includes("color-scheme: dark;"));
  assert.ok(deskDark.includes("--ground: #0A0A0C;"));
  assert.ok(deskDark.includes("--card: #1D1D23;"));
  assert.ok(deskDark.includes("--status-attention: #F2A33A;"));
  assert.ok(deskDark.includes("--muted-foreground: #A1A1AA;"));
  assert.ok(deskDark.includes("--elevation-lift: inset 0 1px 0"));
  assert.ok(deskLight.includes("--needs-ring: rgba(180,83,9,0.32);"));
  assert.ok(deskLight.includes("--text-3: #5F5F69;"));
  assert.ok(!deskDark.includes("--glass:"), "iOS 专用槽不进 Desk 样式表");

  const iosDark = block(ios, ".si-dark");
  const iosLight = block(ios, ".si-light");
  assert.ok(iosDark.includes("--background: #000000;"));
  assert.ok(iosDark.includes("--glass-highlight: rgba(255,255,255,0.08);"));
  assert.ok(iosLight.includes("--needs-ring: rgba(194,65,12,0.28);"));
  assert.ok(!iosDark.includes("--hover:"), "web 专用槽不进 iOS 样式表");
});

test("提交的画板样式表与 token 源同步", () => {
  for (const sheet of renderBoardStylesheets()) {
    assert.equal(readFileSync(join(repo, sheet.path), "utf8"), sheet.content, sheet.path);
  }
});
