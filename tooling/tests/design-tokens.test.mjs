import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { test } from "vitest";

import {
  COLOR_TOKENS,
  ELEVATION,
  MODES,
  MOTION_DURATION,
  MOTION_EASING,
  MOTION_SPRING,
  WEB_LAYOUT,
  WEB_RADIUS,
  WEB_TYPE_RAMP,
  isAbsent,
  renderMobileThemeArtifacts,
  renderWebThemeCss,
  webRadiusDeclarations,
} from "../../packages/design-tokens/dist/index.js";
import {
  composite,
  contrastRatio,
  tokenColor,
  withAlpha,
} from "../../packages/design-tokens/dist/testing.js";

const here = dirname(fileURLToPath(import.meta.url));

function ratio(foreground, background, mode = "web-dark") {
  const fg = tokenColor(foreground, mode);
  const bg = tokenColor(background, mode);
  assert.ok(fg);
  assert.ok(bg);
  return contrastRatio(composite(fg, bg), bg);
}

test("每个 token 四档齐全", () => {
  for (const [name, token] of Object.entries(COLOR_TOKENS)) {
    assert.deepEqual(Object.keys(token.values).sort(), [...MODES].sort(), name);
  }
  for (const [name, values] of Object.entries(ELEVATION)) {
    assert.deepEqual(Object.keys(values).sort(), [...MODES].sort(), name);
  }
});

test("absent 必须写理由", () => {
  const absent = Object.entries(COLOR_TOKENS).flatMap(([name, token]) =>
    Object.values(token.values)
      .filter(isAbsent)
      .map((value) => ({ name, value })),
  );
  for (const { name, value } of absent) assert.ok(value.absent.length > 0, name);
});

test("主文字在 background / card 上达到 7:1", () => {
  for (const mode of ["web-dark", "web-light"]) {
    for (const surface of ["background", "card"]) {
      assert.ok(ratio("foreground", surface, mode) >= 7, `${mode} ${surface}`);
    }
  }
});

test("次要文字在 background / card 上达到 4.5:1", () => {
  for (const mode of ["web-dark", "web-light"]) {
    for (const surface of ["background", "card"]) {
      assert.ok(ratio("muted-foreground", surface, mode) >= 4.5, `${mode} ${surface}`);
    }
  }
});

test("状态色在 card 上达到 3:1", () => {
  for (const mode of ["web-dark", "web-light"]) {
    for (const token of ["info", "working", "success", "warning", "destructive"]) {
      assert.ok(ratio(token, "card", mode) >= 3, `${mode} ${token}`);
    }
  }
});

test("半透明 fill-2 叠 card 后，次要文字仍达到 4.5:1", () => {
  for (const mode of ["web-dark", "web-light"]) {
    const fill = tokenColor("fill-2", mode);
    const card = tokenColor("card", mode);
    const text = tokenColor("muted-foreground", mode);
    assert.ok(fill);
    assert.ok(card);
    assert.ok(text);
    const composited = composite(withAlpha(fill, 1), card);
    assert.ok(contrastRatio(composite(text, composited), composited) >= 4.5, mode);
  }
});

test("web 圆角与布局 token 固定", () => {
  assert.deepEqual(WEB_RADIUS, {
    control: 6,
    container: 10,
    surface: 12,
    full: 999,
  });
  assert.deepEqual(
    webRadiusDeclarations().map(({ name }) => name),
    ["control", "container", "surface", "overlay-item"],
  );
  assert.equal(WEB_LAYOUT.row, 36);
  assert.ok(WEB_LAYOUT["row-dense"] < WEB_LAYOUT.row);
  assert.ok(WEB_LAYOUT.row < WEB_LAYOUT["row-comfy"]);
});

test("web 字号阶梯顺序与行高", () => {
  const steps = Object.values(WEB_TYPE_RAMP);
  const sizes = steps.map(({ size }) => size);
  assert.deepEqual(
    sizes,
    [...sizes].sort((a, b) => a - b),
  );
  for (const step of steps) assert.ok(step.lineHeight >= step.size, step.usage);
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
  const committed = readFileSync(join(here, "../../packages/design-tokens/src/theme.css"), "utf8");
  assert.equal(committed, renderWebThemeCss());
});

test("提交的 mobile 生成物与 token 源同步", () => {
  for (const artifact of renderMobileThemeArtifacts()) {
    const committed = readFileSync(join(here, "../..", artifact.path), "utf8");
    assert.equal(committed, artifact.content, artifact.path);
    assert.ok(artifact.content.length > 0, artifact.path);
  }
});

test("theme.css 生成关键 bridge", () => {
  const css = renderWebThemeCss();
  for (const needle of [
    "--color-background: var(--background);",
    "--color-muted-foreground: var(--muted-foreground);",
    "--radius-control: 6px;",
    "--spacing-row: 36px;",
    "--text-body: 0.8125rem;",
    "--ease-standard: cubic-bezier(0.4, 0, 0.2, 1);",
  ]) {
    assert.ok(css.includes(needle), needle);
  }
});
