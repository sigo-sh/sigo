// SIGLA-1963 组件测试：头像上传 / 移除入口——四态（default / uploaded / uploading / failed）与独立于 Save 的契约。
import { describe, expect, it, vi } from "vitest";

import type { ProfileAvatarActions } from "./profileAvatarRules";
import type { ProfileEditSaved } from "./profileEditRules";
import {
  byTestId,
  getMocks,
  IDLE_AVATAR_ACTIONS,
  press,
  renderScreen,
  savedProfile,
  SUBJECT,
  type,
} from "./testing/profileEditScreenTestHarness";

const mocks = getMocks();
const UPLOADED = { ...SUBJECT, avatar: { kind: "upload", url: "https://media/x.webp" } } as never;

function actions(overrides: Partial<ProfileAvatarActions> = {}): ProfileAvatarActions {
  return { ...IDLE_AVATAR_ACTIONS, upload: vi.fn(), remove: vi.fn(), ...overrides };
}

describe("ProfileEditScreen 头像（SIGLA-1963）", () => {
  it("default：只有 Upload photo，没有 Remove 与失败文案", async () => {
    const avatarActions = actions();
    const { root } = await renderScreen(SUBJECT, { avatarActions });
    await press(root, "profile-avatar-upload");
    expect(avatarActions.upload).toHaveBeenCalledOnce();
    expect(byTestId(root, "profile-avatar-remove")).toBeUndefined();
    expect(byTestId(root, "profile-avatar-error")).toBeUndefined();
  });

  it("uploaded：多出 Remove，点击触发移除", async () => {
    const avatarActions = actions();
    const { root } = await renderScreen(UPLOADED, { avatarActions });
    await press(root, "profile-avatar-remove");
    expect(avatarActions.remove).toHaveBeenCalledOnce();
  });

  it("uploading：两个按钮禁用，头像上盖转圈", async () => {
    const { root } = await renderScreen(UPLOADED, { avatarActions: actions({ busy: true }) });
    expect(byTestId(root, "profile-avatar-upload")?.props.disabled).toBe(true);
    expect(byTestId(root, "profile-avatar-remove")?.props.disabled).toBe(true);
    expect(byTestId(root, "profile-edit-avatar-busy")).toBeDefined();
  });

  it("failed：显示对应文案，昵称草稿保留", async () => {
    const { root, rerender } = await renderScreen(SUBJECT, { avatarActions: actions() });
    await type(root, "Alice");
    await rerender({ avatarActions: actions({ problem: "tooLarge" }) });
    expect(byTestId(root, "profile-avatar-error")).toBeDefined();
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");
  });

  it("昵称保存在途时头像按钮同样禁用", async () => {
    let release: (value: ProfileEditSaved) => void = () => undefined;
    mocks.onSave.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const { root } = await renderScreen(SUBJECT, { avatarActions: actions() });
    await type(root, "Alice");
    await press(root, "profile-edit-save");
    expect(byTestId(root, "profile-avatar-upload")?.props.disabled).toBe(true);
    release(savedProfile());
  });

  it("头像操作不改 Save 状态，也不算未保存改动", async () => {
    const { root } = await renderScreen(SUBJECT, { avatarActions: actions({ busy: true }) });
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(true);
    expect(mocks.usePreventRemove.mock.lastCall?.[0]).toBe(false);
  });
});
