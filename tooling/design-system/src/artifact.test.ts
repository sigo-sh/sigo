// artifact 的 tokens.json 必须是页面读得懂的 list 形态（artifact-type/reference/format.md），README 的 token 引用必须存在。
import { COLOR_TOKENS, MODES } from "@sigla/design-tokens";

import {
  artifactTokenNames,
  artifactTokens,
  renderArtifactReadme,
  renderArtifactTokens,
  renderArtifactTokensCss,
  unknownTokenRefs,
} from "./artifact";

const tokens = artifactTokens();
const listFamilies = {
  color: tokens.color,
  spacing: tokens.spacing,
  radius: tokens.radius,
  size: tokens.size,
  shadow: tokens.shadow,
  zIndex: tokens.zIndex,
};
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
// format.md 认的颜色字面量：hex 或无嵌套函数的 rgb()/oklch()…，或 `{别名}`
const COLOR_LITERAL =
  /^(#[0-9a-f]{3,8}|(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)|\{[a-z0-9-]+\})$/;

describe("artifact tokens.json", () => {
  it("四个主题 = 四个 mode，web-dark 在首位（缺值回落第一个主题）", () => {
    expect(tokens.color.themes.map((theme) => theme.id)).toEqual([...MODES]);
    expect(MODES[0]).toBe("web-dark");
  });

  it("color 逐个对应 COLOR_TOKENS", () => {
    expect(tokens.color.tokens.map((token) => token.name)).toEqual(Object.keys(COLOR_TOKENS));
  });

  it("除 type 外各族共享一个命名空间：名字合法且不重名", () => {
    const names = Object.values(listFamilies).flatMap((family) =>
      family.tokens.map((token) => token.name),
    );
    for (const name of names) expect(name).toMatch(NAME);
    expect(new Set(names).size).toBe(names.length);
  });

  it("字号样式名用 type-*，不与 Tailwind class 撞名", () => {
    for (const group of tokens.type.groups) {
      for (const style of group.styles) expect(style.name).toMatch(/^type-/);
    }
  });

  it("色值只用页面认的语法，别名指向存在且该主题有值的 token", () => {
    const byName = new Map(tokens.color.tokens.map((token) => [token.name, token.value]));
    for (const token of tokens.color.tokens) {
      for (const [mode, value] of Object.entries(token.value)) {
        expect(value, `${token.name} @ ${mode}`).toMatch(COLOR_LITERAL);
        const alias = /^\{(.+)\}$/.exec(value)?.[1];
        if (alias !== undefined) {
          expect(
            byName.get(alias)?.[mode as (typeof MODES)[number]],
            `${token.name} → ${alias}`,
          ).toBeDefined();
        }
      }
    }
  });

  it("color-mix 在本地按同 mode 解成 hex", () => {
    const edge = tokens.color.tokens.find((token) => token.name === "input-well-edge");
    // foreground 11% 叠透明：web-dark 白、web-light oklch(0.2)
    expect(edge?.value).toEqual({ "web-dark": "#ffffff1c", "web-light": "#1616161c" });
  });

  it("每个 token 都有 usage，且不超页面上限", () => {
    for (const family of Object.values(listFamilies)) {
      for (const token of family.tokens) {
        expect(token.usage.length, token.name).toBeGreaterThan(0);
        expect(token.usage.length, token.name).toBeLessThanOrEqual(1000);
      }
    }
  });

  it("mode 缺值与运行期槽在 usage 里注明", () => {
    const popover = tokens.color.tokens.find((token) => token.name === "popover");
    expect(popover?.usage).toContain("Web only");
    const long = tokens.color.tokens.find((token) => token.name === "long");
    expect(long?.usage).toContain("@sigla/trade-settings");
  });

  it("产物是稳定的 JSON 文本", () => {
    expect(renderArtifactTokens()).toBe(renderArtifactTokens());
    expect(JSON.parse(renderArtifactTokens())).toEqual(tokens);
  });
});

describe("artifact tokens.css", () => {
  const css = renderArtifactTokensCss();
  const block = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    return css.slice(start, css.indexOf("\n}", start));
  };

  it("首行是 DS 页面认的生成标记", () => {
    expect(css.split("\n")[0]).toBe("/* Sigla — generated from tokens.json */");
  });

  it("第一个主题兼任 :root，其余主题各一块且写全量", () => {
    expect(css).toContain(`:root, [data-theme="${MODES[0]}"] {`);
    for (const mode of MODES.slice(1)) {
      // 缺值回落第一个主题：web 专属的 popover 在 mobile 块里也要有
      expect(block(`[data-theme="${mode}"]`)).toContain("--popover:");
    }
  });

  it("别名落成 var()，在每个主题块里重新声明", () => {
    const alias = tokens.color.tokens.find((token) =>
      Object.values(token.value).some((value) => value.startsWith("{")),
    )!;
    const target = Object.values(alias.value)
      .find((value) => value.startsWith("{"))!
      .slice(1, -1);
    expect(block(`[data-theme="${MODES[1]}"]`)).toContain(`--${alias.name}: var(--${target});`);
  });

  it("非颜色族、字体族、字号样式与 @font-face 都在", () => {
    expect(css).toMatch(/--radius-control: /);
    expect(css).toMatch(/--font-sans: /);
    expect(css).toMatch(/\.type-body \{/);
    expect(css).toContain('src: url("fonts/inter-latin-wght-normal.woff2")');
  });

  it("名字里的 . 转义", () => {
    const dotted = tokens.spacing.tokens.find((token) => token.name.includes("."));
    if (dotted) expect(css).toContain(`--${dotted.name.replace(".", "\\.")}:`);
  });
});

describe("artifact README token 引用校验", () => {
  const names = artifactTokenNames();

  it("入库的 README 只引用存在的 token", () => {
    expect(() => renderArtifactReadme()).not.toThrow();
  });

  it("反证：引用不存在的 token 名时报错", () => {
    expect(unknownTokenRefs("正文用 `--foreground`，次要 `--muted-fg`。", names)).toEqual([
      "muted-fg",
    ]);
    expect(() => renderArtifactReadme("面板用 `--surface-3`。")).toThrow(/--surface-3/);
  });

  it("只认 `--<name>` 形式；围栏代码块与普通行内代码不算引用", () => {
    const markdown = ["`text-xs` 与 `bg-card` 是 class。", "```css", "--nope: 1px;", "```"].join(
      "\n",
    );
    expect(unknownTokenRefs(markdown, names)).toEqual([]);
  });

  it("追加生成的对比度豁免段", () => {
    expect(renderArtifactReadme("x")).toContain("## 对比度豁免");
  });
});
