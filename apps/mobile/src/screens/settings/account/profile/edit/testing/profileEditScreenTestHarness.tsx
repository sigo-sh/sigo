// SIGLA-1633 组件测试共享夹具：mock 边界与 test-renderer 渲染辅助。
// 从 `ProfileEditScreen.test.tsx` 原样拆出，供编辑 / 身份两组用例共用；本文件不含业务断言。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, vi } from "vitest";

import type { ProfileUpdate } from "@sigla/users";

import type { ProfileAvatarActions } from "../profileAvatarRules";
import type { ProfileEditSaved, ProfileEditSubject } from "../profileEditRules";
import { ProfileEditScreen, type ProfileEditScreenProps } from "../ProfileEditScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  onSave: vi.fn<(update: ProfileUpdate) => Promise<ProfileEditSaved>>(),
  onSaved: vi.fn<(saved: ProfileEditSaved) => void>(),
  usePreventRemove: vi.fn(),
  setOptions: vi.fn(),
  dispatch: vi.fn(),
}));

// `vi.hoisted` 的返回值不能直接 export（Vitest 会报 "Cannot export hoisted variable"），
// 由测试文件在 import 之后取同一份引用。
export function getMocks() {
  return mocks;
}

vi.mock("react-native", () => ({
  Modal: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("Modal", props, children),
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.usePreventRemove,
  useNavigation: () => ({ setOptions: mocks.setOptions, dispatch: mocks.dispatch }),
}));
vi.mock("../../../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ scrim: "black" }),
}));
vi.mock("../../../../../users/UserAvatar", () => ({
  UserAvatar: (props: { avatar: unknown; size?: number; testID?: string }) =>
    createElement("UserAvatar", props),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../../../../ui", () => ({
  Screen: "Screen",
  Header: (props: { title: string }) => createElement("Header", props),
  FormScrollView: ({ children }: { children: ReactNode }) =>
    createElement("FormScrollView", null, children),
  BottomActionBar: ({ children }: { children: ReactNode }) =>
    createElement("BottomActionBar", null, children),
  Field: (props: {
    testID: string;
    value: string;
    editable: boolean;
    onChangeText: (text: string) => void;
  }) => createElement("Field", props),
  TextareaField: (props: { testID: string; value: string }) =>
    createElement("TextareaField", props),
  Toggle: (props: { testID: string; on: boolean }) => createElement("Toggle", props),
  SettingsGroup: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("SettingsGroup", props, children),
  SettingsRow: ({
    testID,
    label,
    sub,
    control,
  }: {
    testID?: string;
    label?: ReactNode;
    sub?: ReactNode;
    control?: ReactNode;
  }) =>
    createElement(
      "SettingsRow",
      { testID },
      typeof label === "string" || typeof label === "number"
        ? createElement("Text", null, label)
        : label,
      typeof sub === "string" || typeof sub === "number" ? createElement("Text", null, sub) : sub,
      control,
    ),
  FieldError: ({ children, testID }: { children: ReactNode; testID?: string }) =>
    createElement("FieldError", { testID }, createElement("Text", null, children)),
  Button: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) =>
    createElement("Button", props, createElement("Text", null, children)),
  Spinner: () => createElement("Spinner"),
  Card: ({ children }: { children: ReactNode }) => createElement("Card", null, children),
  IconHero: ({ title, children }: { title: ReactNode; children: ReactNode }) =>
    createElement("IconHero", { title }, createElement("Text", null, children)),
}));

export const IDLE_AVATAR_ACTIONS: ProfileAvatarActions = {
  busy: false,
  problem: null,
  upload: () => undefined,
  remove: () => undefined,
};

export const SUBJECT: ProfileEditSubject = {
  username: "alice",
  displayName: null,
  avatar: { kind: "preset", id: "default" } as const,
  walletAddress: "0x1111111111111111111111111111111111111111",
  bio: null,
  showTradingStats: true,
  discoverable: true,
};

export function find(root: TestInstance, type: string): TestInstance[] {
  return root.queryAll((node) => node.type === type);
}

export function byTestId(root: TestInstance, testID: string): TestInstance | undefined {
  return root.queryAll((node) => node.props.testID === testID)[0];
}

export function textOf(root: TestInstance, testID: string): string | undefined {
  const node = byTestId(root, testID);
  return node === undefined
    ? undefined
    : node.children.filter((child): child is string => typeof child === "string").join("");
}

export function textContentOf(root: TestInstance, testID: string): string {
  const node = byTestId(root, testID);
  if (node === undefined) return "";
  const texts: string[] = [];
  const visit = (child: TestInstance | string) => {
    if (typeof child === "string") {
      texts.push(child);
      return;
    }
    if (child.type === "Text") texts.push(String(child.props.children ?? ""));
    for (const nested of child.children) visit(nested);
  };
  visit(node);
  return texts.join("");
}

export async function renderScreen(
  profile: ProfileEditSubject = SUBJECT,
  overrides: Partial<ProfileEditScreenProps> = {},
): Promise<{
  root: TestInstance;
  rerender: (next: Partial<ProfileEditScreenProps>) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const base: ProfileEditScreenProps = {
    profile,
    identityScope: "scope-a",
    onSave: mocks.onSave,
    onSaved: mocks.onSaved,
    avatarActions: IDLE_AVATAR_ACTIONS,
    ...overrides,
  };
  const render = async (props: ProfileEditScreenProps) => {
    await act(async () => {
      await Promise.resolve(renderer.render(createElement(ProfileEditScreen, props)));
    });
  };
  await render(base);
  return {
    root: renderer.container,
    rerender: (next) => render({ ...base, ...next }),
    unmount: async () => {
      await act(async () => {
        await Promise.resolve(renderer.unmount());
      });
    },
  };
}

export async function type(root: TestInstance, value: string): Promise<void> {
  const field = byTestId(root, "profile-edit-display-name");
  const onChangeText = field?.props.onChangeText as ((text: string) => void) | undefined;
  await act(async () => {
    await Promise.resolve(onChangeText?.(value));
  });
}

export async function press(root: TestInstance, testID: string): Promise<void> {
  const node = byTestId(root, testID);
  const onPress = node?.props.onPress as (() => void) | undefined;
  await act(async () => {
    await Promise.resolve(onPress?.());
  });
}

export async function toggle(root: TestInstance, testID: string): Promise<void> {
  const node = byTestId(root, testID);
  const onChange = node?.props.onChange as ((value: boolean) => void) | undefined;
  const on = node?.props.on as boolean | undefined;
  await act(async () => {
    await Promise.resolve(onChange?.(!on));
  });
}

export function savedProfile(overrides: Partial<ProfileEditSaved> = {}): ProfileEditSaved {
  return {
    displayName: "Alice",
    bio: null,
    showTradingStats: true,
    discoverable: true,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.onSave.mockReset();
  mocks.onSaved.mockReset();
  mocks.usePreventRemove.mockReset();
  mocks.setOptions.mockReset();
  mocks.dispatch.mockReset();
});
