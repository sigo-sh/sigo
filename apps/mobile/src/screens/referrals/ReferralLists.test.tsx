// Referrals 两页签行列表（SIGLA-1390）的证据：空态文案与 web 同源；有行时金额走 `formatOfficialUsd`、地址原样列出。
import { act, type ReactElement, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { LegacyRewardCards, ReferralRowCards } from "./ReferralLists";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (d: { message?: string } | string) =>
    typeof d === "string" ? d : (d.message ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../ui", () => ({
  Card: ({ children, ...rest }: { children: ReactNode }) => <card {...rest}>{children}</card>,
  Row: ({ label, value }: { label: string; value: string }) => <row label={label} value={value} />,
}));

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- 测试内的宿主元素替身
  namespace JSX {
    interface IntrinsicElements {
      card: Record<string, unknown>;
      row: Record<string, unknown>;
    }
  }
}

function query(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function valueOf(container: TestInstance, label: string): unknown {
  return container.queryAll((element) => element.props.label === label)[0]?.props.value;
}

async function render(node: ReactElement) {
  const root = createRoot();
  await act(async () => root.render(node));
  return root.container;
}

describe("ReferralRowCards", () => {
  it("无行 → 空态文案", async () => {
    const container = await render(<ReferralRowCards rows={[]} />);
    expect(query(container, "referrals-empty")).toBeDefined();
  });

  it("有行 → 地址原样 + 金额 USD 格式化", async () => {
    const user = "0x1111111111111111111111111111111111111111" as Address;
    const container = await render(
      <ReferralRowCards
        rows={[
          {
            user,
            timeJoinedMs: 1_700_000_000_000,
            cumVlm: new BigNumber("12345.5"),
            feesPaid: new BigNumber("10"),
            yourRewards: new BigNumber("1.25"),
          },
        ]}
      />,
    );
    expect(query(container, `referral-row-${user}`)).toBeDefined();
    expect(valueOf(container, "Total Volume")).toBe("$12,345.50");
    expect(valueOf(container, "Your Rewards")).toBe("$1.25");
  });
});

describe("LegacyRewardCards", () => {
  it("无行 → 空态文案", async () => {
    const container = await render(<LegacyRewardCards rows={[]} />);
    expect(query(container, "legacy-empty")).toBeDefined();
  });
});
