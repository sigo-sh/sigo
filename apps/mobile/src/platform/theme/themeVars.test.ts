import assert from "node:assert/strict";
import { test } from "node:test";

import { generatedPalettes, generatedThemeClassTokens } from "./palette.generated";
import { paletteFor, type ThemePalette } from "./palette";
import { toThemeVars } from "./themeVars";

test("两档调色板 token 一一对应", () => {
  const darkKeys = Object.keys(generatedPalettes.dark).sort();
  const lightKeys = Object.keys(generatedPalettes.light).sort();
  assert.deepEqual(lightKeys, darkKeys);
  assert.deepEqual(
    generatedThemeClassTokens.map(({ key }) => key).sort(),
    darkKeys,
  );
});

test("dark / light 走同一份生成产物", () => {
  const dark: ThemePalette = paletteFor("dark");
  const light: ThemePalette = paletteFor("light");
  assert.equal(dark.background, "#07070c");
  assert.equal(light.background, "#ffffff");
  assert.equal(dark.primary, "#f2f2f2");
  assert.equal(light.primary, "#1f1f1f");
});

test("hex token 编成通道串，rgba 原样透传", () => {
  const vars = toThemeVars(generatedPalettes.dark);
  assert.equal(vars["--color-background"], "7 7 12");
  assert.equal(vars["--color-foreground"], "255 255 255");
  assert.equal(vars["--color-fill"], generatedPalettes.dark.fill);
});
