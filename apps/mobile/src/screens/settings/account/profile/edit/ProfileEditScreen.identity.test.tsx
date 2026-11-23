// SIGLA-1633 组件测试：身份有效性 / scope 切换与放弃确认层的行为契约。
// 从 `ProfileEditScreen.test.tsx` 拆出以守住单文件 500 有效行上限；用例与断言保持原样。
import { act } from "react";
import { describe, expect, it } from "vitest";

import type { ProfileEditSaved, ProfileEditSubject } from "./profileEditRules";
import {
  byTestId,
  find,
  getMocks,
  press,
  renderScreen,
  savedProfile,
  textOf,
  type,
} from "./testing/profileEditScreenTestHarness";

const mocks = getMocks();

describe("ProfileEditScreen 身份与返回（SIGLA-1633）", () => {
  it("放弃确认层：iOS modal 语义 + 擦除手势 / Android 返回键都回到继续编辑，scrim 不进读屏树", async () => {
    const { root } = await renderScreen();
    await type(root, "Alice");
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
    }) => void;
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } } }));

    const modal = find(root, "Modal")[0];
    expect(modal?.props.transparent).toBe(true);
    expect(typeof modal?.props.onRequestClose).toBe("function");

    const dialog = byTestId(root, "profile-edit-discard-dialog");
    expect(dialog?.props.accessibilityViewIsModal).toBe(true);
    expect(typeof dialog?.props.onAccessibilityEscape).toBe("function");

    const scrim = byTestId(root, "profile-edit-discard-scrim");
    expect(scrim?.props.accessible).toBe(false);
    expect(scrim?.props.importantForAccessibility).toBe("no");

    // 底层表单整棵移出 a11y 树（iOS / Android 两套开关）
    const content = byTestId(root, "profile-edit-content");
    expect(content?.props.accessibilityElementsHidden).toBe(true);
    expect(content?.props.importantForAccessibility).toBe("no-hide-descendants");

    // VoiceOver 双指擦除 = 继续编辑（不放弃）
    await act(async () => dialog?.props.onAccessibilityEscape());
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(byTestId(root, "profile-edit-content")?.props.accessibilityElementsHidden).toBe(false);

    // 再打开：Android 返回键（Modal onRequestClose）同样回到继续编辑
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } } }));
    await act(async () => find(root, "Modal")[0]?.props.onRequestClose());
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("blocked true→false 会作废待定返回：再变脏时旧 dialog 不会复活", async () => {
    const { root, rerender } = await renderScreen();
    await type(root, "Alice");
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
    }) => void;
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } } }));
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeDefined();

    await rerender({ isIdentityCurrent: false });
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();

    await rerender({ isIdentityCurrent: true });
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
  });

  it("false→true（同 scope，即 A→失效→A）：旧 deferred 成功凭 validity epoch 丢弃", async () => {
    let resolveSave: (saved: ProfileEditSaved) => void = () => undefined;
    mocks.onSave.mockImplementation(
      () =>
        new Promise<ProfileEditSaved>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const { root, rerender } = await renderScreen();
    await type(root, "Alice");
    await press(root, "profile-edit-save");

    await rerender({ isIdentityCurrent: false });
    await rerender({ isIdentityCurrent: true });
    await act(async () => resolveSave(savedProfile({ displayName: "Server Alice" })));

    expect(mocks.onSaved).not.toHaveBeenCalled();
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");
    expect(byTestId(root, "profile-edit-save-error")).toBeUndefined();
  });

  it("scope 变化（A→B，组件未卸载）：旧 deferred 成功不调 onSaved、不写旧输入，新身份草稿独立", async () => {
    let resolveSave: (saved: ProfileEditSaved) => void = () => undefined;
    mocks.onSave.mockImplementation(
      () =>
        new Promise<ProfileEditSaved>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const { root, rerender } = await renderScreen();
    await type(root, "Alice");
    await press(root, "profile-edit-save");

    await rerender({
      identityScope: "scope-b",
      profile: {
        username: "bob",
        displayName: null,
        avatar: { kind: "preset", id: "default" } as const,
        walletAddress: "0x1111111111111111111111111111111111111111",
        bio: null,
        showTradingStats: true,
        discoverable: true,
      },
    });
    // 边界重挂：新身份的草稿从 bob 开始，旧输入不投过去
    expect(textOf(root, "profile-edit-preview-title")).toBe("bob");
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("");

    await act(async () => resolveSave(savedProfile({ displayName: "Server Alice" })));
    expect(mocks.onSaved).not.toHaveBeenCalled();
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("");
    expect(byTestId(root, "profile-edit-avatar-preview")?.props.avatar).toEqual({
      kind: "preset",
      id: "default",
    });
    expect(byTestId(root, "profile-edit-save-error")).toBeUndefined();
  });

  it("scope 变化 + false→true：旧 deferred 失败同样不吐提示、不写新身份", async () => {
    let rejectSave: (error: unknown) => void = () => undefined;
    mocks.onSave.mockImplementation(
      () =>
        new Promise<ProfileEditSaved>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );
    const { root, rerender } = await renderScreen();
    await type(root, "Alice");
    await press(root, "profile-edit-save");

    const bob: ProfileEditSubject = {
      username: "bob",
      displayName: null,
      avatar: { kind: "preset", id: "default" } as const,
      walletAddress: "0x1111111111111111111111111111111111111111",
      bio: null,
      showTradingStats: true,
      discoverable: true,
    };
    await rerender({ identityScope: "scope-b", profile: bob, isIdentityCurrent: false });
    await rerender({ identityScope: "scope-b", profile: bob, isIdentityCurrent: true });
    await act(async () => rejectSave(new Error("network")));

    expect(mocks.onSaved).not.toHaveBeenCalled();
    expect(byTestId(root, "profile-edit-save-error")).toBeUndefined();
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("");
  });

  it("普通卸载后旧 deferred 成功也不调 onSaved（挂载守卫，不只看 boolean）", async () => {
    let resolveSave: (saved: ProfileEditSaved) => void = () => undefined;
    mocks.onSave.mockImplementation(
      () =>
        new Promise<ProfileEditSaved>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const { root, unmount } = await renderScreen();
    await type(root, "Alice");
    await press(root, "profile-edit-save");
    await unmount();

    await act(async () => resolveSave(savedProfile({ displayName: "Server Alice" })));
    expect(mocks.onSaved).not.toHaveBeenCalled();
  });

  it("保存期间锁定草稿：字段不可改（底层 setter 也拒绝），成功后采用服务端值", async () => {
    let resolveSave: (saved: ProfileEditSaved) => void = () => undefined;
    mocks.onSave.mockImplementation(
      () =>
        new Promise<ProfileEditSaved>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const { root } = await renderScreen();
    await type(root, "Alice");
    await press(root, "profile-edit-save");

    expect(byTestId(root, "profile-edit-display-name")?.props.editable).toBe(false);

    // 绕过 disabled 直接调底层回调：setter 的 in-flight 门仍拒绝
    await act(async () => byTestId(root, "profile-edit-display-name")?.props.onChangeText("Nope"));
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");

    await act(async () => resolveSave(savedProfile({ displayName: "Server Alice" })));
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Server Alice");
  });

  it("同一 tick 连点保存只发一次请求、只回调一次 onSaved", async () => {
    let resolveSave: (saved: ProfileEditSaved) => void = () => undefined;
    mocks.onSave.mockImplementation(
      () =>
        new Promise<ProfileEditSaved>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const { root } = await renderScreen();
    await type(root, "Alice");

    const saveButton = byTestId(root, "profile-edit-save");
    await act(async () => {
      saveButton?.props.onPress();
      saveButton?.props.onPress();
    });
    expect(mocks.onSave).toHaveBeenCalledTimes(1);

    await act(async () => resolveSave(savedProfile()));
    expect(mocks.onSaved).toHaveBeenCalledTimes(1);
  });

  it("保存成功清掉脏态：不需要放弃确认，返回直接放行", async () => {
    mocks.onSave.mockResolvedValue(savedProfile());
    const { root } = await renderScreen();
    await type(root, "Alice");
    await press(root, "profile-edit-save");
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
  });
});
