// 面阶梯的序关系闸（ADR-0195 决策 6）。对比度闸只量「够不够」，量不出「谁比谁亮」——
// 「顺手把 light 卡片调回灰色」「把 fill 写成实色」要在这里红。
import { composite, parseColor, relativeLuminance } from "./color";
import type { Mode } from "./modes";
import { BASE_SCOPE, tokenColor, tokenLiteral, type Scope } from "./resolve";
import { COLOR_TOKENS, type ColorToken } from "./semantic";

const noTrade = () => () => {
  throw new Error("面阶梯不含涨跌槽");
};

const MOBILE_MODES = ["mobile-light", "mobile-dark"] as const satisfies readonly Mode[];

const ELEVATED: Scope = { surface: "plain", level: "elevated" };
const GROUPED: Scope = { surface: "grouped", level: "base" };
const CHAT: Scope = { surface: "chat", level: "base" };

function luminance(name: string, mode: Mode, scope: Scope = BASE_SCOPE): number {
  const color = tokenColor(name, mode, noTrade, scope);
  if (!color) throw new Error(`${mode} ${name} absent`);
  return relativeLuminance(color);
}

describe("mobile 面：越高越亮，light / dark 同一条规则", () => {
  it("light plain：白底，内容面板是灰面板", () => {
    expect(tokenLiteral("background", "mobile-light", noTrade)).toBe("#ffffff");
    expect(luminance("card", "mobile-light")).toBeLessThan(luminance("background", "mobile-light"));
  });

  it("light grouped：灰底，卡片纯白浮起", () => {
    expect(tokenLiteral("card", "mobile-light", noTrade, GROUPED)).toBe("#ffffff");
    expect(luminance("background", "mobile-light", GROUPED)).toBeLessThan(
      luminance("card", "mobile-light", GROUPED),
    );
  });

  it("light chat：浅灰底，气泡暗于底色", () => {
    expect(luminance("background", "mobile-light", CHAT)).toBeLessThan(
      luminance("background", "mobile-light"),
    );
    expect(luminance("card", "mobile-light", CHAT)).toBeLessThan(
      luminance("background", "mobile-light", CHAT),
    );
  });

  it.each([BASE_SCOPE, GROUPED, CHAT])("dark（$surface）：卡片亮于底色", (scope) => {
    expect(luminance("card", "mobile-dark", scope)).toBeGreaterThan(
      luminance("background", "mobile-dark", scope),
    );
  });
});

// 优先级 elevated > grouped / chat 只是兜底：同一档两边都写，grouped / chat 屏的 sheet 里取哪个就不可读了
it("同一 mode 不同时写屏型（grouped / chat）与 elevated 覆写", () => {
  const clashes = (Object.entries(COLOR_TOKENS) as [string, ColorToken][]).flatMap(
    ([name, token]) =>
      MOBILE_MODES.filter(
        (mode) => (token.grouped?.[mode] || token.chat?.[mode]) && token.elevated?.[mode],
      ).map((mode) => `${mode} ${name}`),
  );
  expect(clashes).toEqual([]);
});

describe("mobile elevated 作用域（sheet / 浮层）", () => {
  it.each(["background", "card"])("dark %s 在 elevated 里更亮", (name) => {
    expect(luminance(name, "mobile-dark", ELEVATED)).toBeGreaterThan(
      luminance(name, "mobile-dark"),
    );
  });

  it("dark elevated 里卡片仍亮于底色", () => {
    expect(luminance("card", "mobile-dark", ELEVATED)).toBeGreaterThan(
      luminance("background", "mobile-dark", ELEVATED),
    );
  });

  it("light 不覆写面色（层级交给阴影与遮罩）", () => {
    for (const name of ["background", "card"]) {
      expect(tokenLiteral(name, "mobile-light", noTrade, ELEVATED)).toBe(
        tokenLiteral(name, "mobile-light", noTrade),
      );
    }
  });
});

// 浮起控件（chat 头部圆键、输入框）在任何屏型里都是最亮的一层（ADR-0195 Addendum 2026-10-26）
describe("mobile float：浮起控件面最亮", () => {
  it.each(MOBILE_MODES)("%s：亮于各屏型的 background 与 card", (mode) => {
    for (const scope of [BASE_SCOPE, GROUPED, CHAT]) {
      for (const name of ["background", "card"]) {
        expect(luminance("float", mode, scope), `${scope.surface} ${name}`).toBeGreaterThanOrEqual(
          luminance(name, mode, scope),
        );
      }
    }
  });

  it("chat 屏里 float 严格亮于底色与气泡", () => {
    for (const mode of MOBILE_MODES) {
      for (const name of ["background", "card"]) {
        expect(luminance("float", mode, CHAT), `${mode} ${name}`).toBeGreaterThan(
          luminance(name, mode, CHAT),
        );
      }
    }
  });
});

describe("mobile 控件填充：半透明，强弱有序", () => {
  const FILLS = ["fill", "fill-2", "fill-3"] as const;

  it.each(MOBILE_MODES)("%s：三档都带透明度", (mode) => {
    for (const name of FILLS) {
      const literal = tokenLiteral(name, mode, noTrade)!;
      expect(parseColor(literal, () => "transparent").alpha, name).toBeLessThan(1);
    }
  });

  it.each(MOBILE_MODES)("%s：fill > fill-2 > fill-3", (mode) => {
    const alpha = (name: string) =>
      parseColor(tokenLiteral(name, mode, noTrade)!, () => "transparent").alpha;
    expect(alpha("fill")).toBeGreaterThan(alpha("fill-2"));
    expect(alpha("fill-2")).toBeGreaterThan(alpha("fill-3"));
  });
});

it.each([BASE_SCOPE, ELEVATED])("dark chip 亮过 fill 叠 card（$level）", (scope) => {
  const chip = tokenColor("chip", "mobile-dark", noTrade, scope)!;
  const fill = tokenColor("fill", "mobile-dark", noTrade, scope)!;
  const card = tokenColor("card", "mobile-dark", noTrade, scope)!;
  expect(relativeLuminance(chip)).toBeGreaterThan(relativeLuminance(composite(fill, card)));
});

// 网格是全屏最不该抢眼的线：随 background 走（ADR-0118 Addendum 2）。只给 dark：
// light 网格要在纯白上显形，本就得比填充更抢眼。
it.each([BASE_SCOPE, ELEVATED])("dark K 线网格沉在 fill-2 叠 card 之下（$level）", (scope) => {
  const grid = tokenColor("chart-grid", "mobile-dark", noTrade, scope)!;
  const fill = tokenColor("fill-2", "mobile-dark", noTrade, scope)!;
  const page = tokenColor("card", "mobile-dark", noTrade, scope)!;
  expect(relativeLuminance(grid)).toBeLessThan(relativeLuminance(composite(fill, page)));
});

describe("on-fill 设计定值", () => {
  // 填充色不随主题变，字色跟着不变（SIGLA-1573）；对比度闸只量够不够，量不出「两档同值」
  it("mobile 两档同为白字 #ffffff", () => {
    expect(tokenLiteral("on-fill", "mobile-dark", noTrade)).toBe("#ffffff");
    expect(tokenLiteral("on-fill", "mobile-light", noTrade)).toBe("#ffffff");
  });
});

// ==== web 四级面 + 半透明 fill（ADR-0223 决策 2 / 3）====
const WEB_MODES = ["web-dark", "web-light"] as const satisfies readonly Mode[];
const WEB_FACES = ["background", "card", "modal", "popover"] as const;

describe("web 面：四级不透明面", () => {
  it("web-dark：background < card < modal < popover，越高越亮（抬升 < 浮层，与 z 刻度一致）", () => {
    const lum = WEB_FACES.map((name) => luminance(name, "web-dark"));
    expect(lum).toEqual([...lum].sort((a, b) => a - b));
    expect(new Set(lum).size).toBe(lum.length);
  });

  it("web-light：灰底，card / modal / popover 同为白面（层级交给阴影）", () => {
    expect(luminance("background", "web-light")).toBeLessThan(luminance("card", "web-light"));
    for (const name of ["modal", "popover"]) {
      expect(luminance(name, "web-light"), name).toBe(luminance("card", "web-light"));
    }
  });

  it.each(WEB_MODES)("%s：四级面都不透明", (mode) => {
    for (const name of WEB_FACES) {
      expect(tokenColor(name, mode, noTrade)!.alpha, name).toBe(1);
    }
  });
});

describe("web 控件填充：半透明前景洗，强弱有序", () => {
  const FILLS = ["fill", "fill-2", "fill-3"] as const;
  const alpha = (name: string, mode: Mode) => tokenColor(name, mode, noTrade)!.alpha;

  it.each(WEB_MODES)("%s：三档都带透明度，fill > fill-2 > fill-3", (mode) => {
    for (const name of FILLS) expect(alpha(name, mode), name).toBeLessThan(1);
    expect(alpha("fill", mode)).toBeGreaterThan(alpha("fill-2", mode));
    expect(alpha("fill-2", mode)).toBeGreaterThan(alpha("fill-3", mode));
  });

  it.each(WEB_MODES)("%s：浮层内分隔线亮过浮层里的选中行（fill 叠 popover）", (mode) => {
    if (mode === "web-light") return; // light 浮层分隔线 = border，不参与
    const row = composite(
      tokenColor("fill", mode, noTrade)!,
      tokenColor("popover", mode, noTrade)!,
    );
    expect(luminance("overlay-border", mode)).toBeGreaterThan(relativeLuminance(row));
  });
});

// 选中填充走 primary；焦点环仍是 info（海港青只留焦点 / 链接 / 状态）
it.each(WEB_MODES)("%s：开关开态走 primary，焦点环走 info", (mode) => {
  expect(tokenLiteral("switch-track-on", mode, noTrade)).toBe("var(--primary)");
  expect(tokenLiteral("ring", mode, noTrade)).toBe(tokenLiteral("info", mode, noTrade));
});
