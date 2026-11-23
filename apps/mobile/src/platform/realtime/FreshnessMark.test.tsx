import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { FreshnessFrame, FreshnessMark } from "./FreshnessMark";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Circle: "Circle",
  Path: "Path",
  Rect: "Rect",
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { id: string; message?: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray) => strings.join(""),
  }),
}));
vi.mock("../theme/useThemeColors", () => ({
  useThemeColors: () => ({
    warning: "#WARN",
    short: "#SHORT",
    mutedForeground: "#MUTED",
    text3: "#T3",
  }),
}));
vi.mock("../../ui", () => ({ Icon: "Ionicons" }));

async function render(node: ReactElement): Promise<{ root: Root; container: TestInstance }> {
  const root = createRoot();
  await act(async () => root.render(node));
  return { root, container: root.container };
}

const NOTICE = { stale: "Account data is delayed.", lost: "Live account updates lost." };

describe("FreshnessMark", () => {
  it("fresh：原样渲染，无标记", async () => {
    const { container } = await render(
      <FreshnessMark freshness="fresh">
        <Text>1.00</Text>
      </FreshnessMark>,
    );
    expect(container.queryAll((e) => e.props.testID === "freshness-stale")).toHaveLength(0);
    expect(container.queryAll((e) => e.props.testID === "freshness-lost")).toHaveLength(0);
    expect(container.queryAll((e) => e.type === "Ionicons")).toHaveLength(0);
  });

  it("stale：内容弱化 + 时钟图标（warning 槽）+ 「Delayed」读屏名", async () => {
    const { container } = await render(
      <FreshnessMark freshness="stale">
        <Text>1.00</Text>
      </FreshnessMark>,
    );
    expect(container.queryAll((e) => e.props.testID === "freshness-stale")).toHaveLength(1);
    const icon = container.queryAll((e) => e.props.testID === "freshness-icon-stale")[0]!;
    expect(icon.props.name).toBe("time-outline");
    expect(icon.props.color).toBe("#WARN");
    expect(icon.props.accessibilityLabel).toBe("Delayed");
  });

  it("lost：警示图标（short 槽）+ 「Live updates lost」", async () => {
    const { container } = await render(
      <FreshnessMark freshness="lost">
        <Text>1.00</Text>
      </FreshnessMark>,
    );
    const icon = container.queryAll((e) => e.props.testID === "freshness-icon-lost")[0]!;
    expect(icon.props.name).toBe("warning-outline");
    expect(icon.props.color).toBe("#SHORT");
    expect(icon.props.accessibilityLabel).toBe("Live updates lost");
  });

  it("icon={false}：只弱化，不挂图标", async () => {
    const { container } = await render(
      <FreshnessMark freshness="stale" icon={false}>
        <Text>1.00</Text>
      </FreshnessMark>,
    );
    expect(container.queryAll((e) => e.props.testID === "freshness-stale")).toHaveLength(1);
    expect(container.queryAll((e) => e.type === "Ionicons")).toHaveLength(0);
  });
});

describe("FreshnessFrame", () => {
  it("fresh 无提示行；stale / lost 各出一句", async () => {
    const fresh = await render(
      <FreshnessFrame freshness="fresh" notice={NOTICE}>
        <Text>body</Text>
      </FreshnessFrame>,
    );
    expect(fresh.container.queryAll((e) => e.props.testID === "freshness-notice")).toHaveLength(0);

    const stale = await render(
      <FreshnessFrame freshness="stale" notice={NOTICE}>
        <Text>body</Text>
      </FreshnessFrame>,
    );
    expect(textOf(stale.container)).toContain("Account data is delayed.");

    const lost = await render(
      <FreshnessFrame freshness="lost" notice={NOTICE}>
        <Text>body</Text>
      </FreshnessFrame>,
    );
    expect(textOf(lost.container)).toContain("Live account updates lost.");
    expect(textOf(lost.container)).toContain("body");
  });
});

function textOf(i: TestInstance): string {
  return i.children.map((c) => (typeof c === "string" ? c : textOf(c))).join("");
}

function Text({ children }: { children: string }) {
  return <text>{children}</text>;
}
