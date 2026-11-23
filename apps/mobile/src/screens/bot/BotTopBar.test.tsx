// 列表态顶栏（稿 `mobile-bot`，SIGLA-2356 照稿）：一行 inline 标题「Chats」+ 右槽五项新建菜单，没有大标题。
// 其余态只留 inline「Chats」。左槽各态恒为全局抽屉触发件（SIGLA-2351）。
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { BotTopBar } from "./BotTopBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id?: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
  }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#fff" }),
}));
vi.mock("../navigation/drawer/DrawerAvatarTrigger", () => ({
  DrawerAvatarTrigger: "DrawerAvatarTrigger",
}));
vi.mock("../../ui", () => ({
  Header: "Header",
  ActionMenu: "ActionMenu",
  Icon: "Icon",
  supportsLiquidGlass: () => false,
}));

async function render(node: ReactElement): Promise<Root> {
  const renderer = createRoot();
  await act(async () => renderer.render(node));
  return renderer;
}

function mounted(renderer: Root, type: string) {
  return renderer.container.queryAll((element) => element.type === type);
}

/** 左槽是抽屉触发件，交给系统栏按钮（默认套 iOS 26+ 玻璃圆）。 */
function expectDrawerTrigger(header: { left?: unknown; leftGlass?: boolean }) {
  expect((header.left as ReactElement | undefined)?.type).toBe("DrawerAvatarTrigger");
  expect((header.left as ReactElement<{ testID: string }>).props.testID).toBe("drawer-trigger-bot");
  expect(header.leftGlass).toBeUndefined();
}

describe("BotTopBar", () => {
  it("列表态：inline 标题 + 右槽「+」五项菜单，左槽抽屉触发件", async () => {
    const onNewBot = vi.fn();
    const onBrowseTemplates = vi.fn();
    const onNewMessage = vi.fn();
    const onNewGroup = vi.fn();
    const onScan = vi.fn();
    const renderer = await render(
      <BotTopBar
        onNewBot={onNewBot}
        onBrowseTemplates={onBrowseTemplates}
        onNewMessage={onNewMessage}
        onNewGroup={onNewGroup}
        onScan={onScan}
      />,
    );
    const header = mounted(renderer, "Header")[0]?.props as {
      border: boolean;
      large?: boolean;
      title: string;
      titleView?: unknown;
      left?: unknown;
      leftGlass?: boolean;
      right: ReactElement;
    };

    // 一行顶栏：标题 inline 居中，不再是随滚动折叠的大标题（ADR-0286 §2）
    expect(header).toMatchObject({ border: false, title: "Chats" });
    expect(header.large).toBeUndefined();
    expect(header.titleView).toBeUndefined();
    expectDrawerTrigger(header);

    // Header 是替身，槽位元素要单独挂上才展得开。
    const right = await render(header.right);
    const menu = mounted(right, "ActionMenu")[0]?.props as {
      testID: string;
      title: string;
      accessibilityLabel: string;
      actions: { key: string; label: string }[];
      onAction: (key: string) => void;
    };
    expect(menu.testID).toBe("bot-new");
    // 菜单本身的读写名从「New bot」改成「New」（SIGLA-2355，稿 `mobile-bot-sheet-new`）
    expect(menu.title).toBe("New");
    expect(menu.accessibilityLabel).toBe("New");
    expect(menu.actions.map((action) => action.label)).toEqual([
      "New bot",
      "Browse templates",
      "New message",
      "New group",
      "Scan to log in",
    ]);
    expect(menu.actions.map((action) => action.key)).toEqual([
      "new",
      "templates",
      "message",
      "group",
      "scan",
    ]);

    for (const key of ["new", "templates", "message", "group", "scan"]) menu.onAction(key);
    expect(onNewBot).toHaveBeenCalledOnce();
    expect(onBrowseTemplates).toHaveBeenCalledOnce();
    expect(onNewMessage).toHaveBeenCalledOnce();
    expect(onNewGroup).toHaveBeenCalledOnce();
    expect(onScan).toHaveBeenCalledOnce();
    await act(async () => {
      renderer.unmount();
      right.unmount();
    });
  });

  it("读本机那几帧：与就绪态同一套 inline 版式", async () => {
    const renderer = await render(<BotTopBar pending />);
    const header = mounted(renderer, "Header")[0]?.props as {
      large?: boolean;
      title: string;
      titleView?: unknown;
      left?: unknown;
      leftGlass?: boolean;
    };
    expect(header).toMatchObject({ title: "Chats" });
    expect(header.large).toBeUndefined();
    expect(header.titleView).toBeUndefined();
    expectDrawerTrigger(header);
    await act(async () => renderer.unmount());
  });

  it("非列表态：inline 标题 + 左槽抽屉触发件，没有右槽", async () => {
    const renderer = await render(<BotTopBar />);
    const header = mounted(renderer, "Header")[0]?.props as {
      large?: boolean;
      title: string;
      titleView?: unknown;
      left?: unknown;
      leftGlass?: boolean;
      right?: unknown;
    };

    expect(header).toMatchObject({ border: false, title: "Chats" });
    expect(header.large).toBeUndefined();
    expect(header.titleView).toBeUndefined();
    expectDrawerTrigger(header);
    expect(header.right).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});
