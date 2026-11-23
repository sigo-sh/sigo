// SIGLA-1633 组件测试：昵称编辑面板的行为契约（真实业务回调 props，无假 API）。
// 覆盖：预览展示规则、清空 null、码点长度 / NFC、只提交变更字段、
// 保存失败保留输入、dirty 返回拦截与放弃 / 继续编辑。
// 头像上传 UI 不在本屏（SIGLA-1963），这里只断言传给渲染件的头像值。
import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { ProfileSaveError } from "../../../../../platform/users/profileSave";
import type { ProfileEditSaved } from "./profileEditRules";
import {
  byTestId,
  find,
  getMocks,
  press,
  renderScreen,
  savedProfile,
  SUBJECT,
  textContentOf,
  textOf,
  toggle,
  type,
} from "./testing/profileEditScreenTestHarness";

const mocks = getMocks();

describe("ProfileEditScreen（SIGLA-1633）", () => {
  it("预览：无昵称只显示用户名；有昵称显示昵称 + @用户名", async () => {
    const { root } = await renderScreen();
    expect(textOf(root, "profile-edit-preview-title")).toBe("alice");
    expect(byTestId(root, "profile-edit-preview-username")).toBeUndefined();

    await type(root, "Alice");
    expect(textOf(root, "profile-edit-preview-title")).toBe("Alice");
    expect(textOf(root, "profile-edit-preview-username")).toBe("@alice");

    // 清空 → 回到只显示用户名
    await type(root, "   ");
    expect(textOf(root, "profile-edit-preview-title")).toBe("alice");
    expect(byTestId(root, "profile-edit-preview-username")).toBeUndefined();
  });

  it("没有头像选择器；预览显示本人头像，保存只提交昵称", async () => {
    mocks.onSave.mockResolvedValue(savedProfile());
    const { root } = await renderScreen();

    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(true);
    expect(find(root, "UserAvatar")).toHaveLength(1); // 只有预览
    expect(byTestId(root, "profile-edit-avatar-preview")?.props.avatar).toEqual({
      kind: "preset",
      id: "default",
    });

    await type(root, "Alice");
    await press(root, "profile-edit-save");
    expect(mocks.onSave).toHaveBeenCalledTimes(1);
    expect(mocks.onSave).toHaveBeenCalledWith({ displayName: "Alice" });
    expect(mocks.onSaved).toHaveBeenCalledWith(savedProfile());
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(true);
    expect(textOf(root, "profile-edit-preview-title")).toBe("Alice");
  });

  it("上传头像：预览原样交给渲染件，单改昵称的补丁不含头像", async () => {
    const avatar = { kind: "upload", url: "https://media.test/avatars/u/1.webp" } as const;
    mocks.onSave.mockResolvedValue(savedProfile());
    const { root } = await renderScreen({ ...SUBJECT, avatar });
    expect(byTestId(root, "profile-edit-avatar-preview")?.props.avatar).toEqual(avatar);

    await type(root, "Alice");
    await press(root, "profile-edit-save");
    expect(mocks.onSave).toHaveBeenCalledWith({ displayName: "Alice" });
  });

  it("清空昵称以 null 提交，不复制用户名", async () => {
    mocks.onSave.mockResolvedValue(savedProfile({ displayName: null }));
    const { root } = await renderScreen({ ...SUBJECT, displayName: "Alice" });

    await type(root, "");
    await press(root, "profile-edit-save");
    expect(mocks.onSave).toHaveBeenCalledWith({ displayName: null });
  });

  it("1–40 码点与 NFC：41 个报错且不可保存，40 个可保存，分解序列按归一后提交", async () => {
    mocks.onSave.mockResolvedValue(savedProfile({ displayName: "é" }));
    const { root } = await renderScreen();

    await type(root, "😀".repeat(41));
    expect(byTestId(root, "profile-edit-display-name-error")).toBeDefined();
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(true);

    await type(root, "😀".repeat(40));
    expect(byTestId(root, "profile-edit-display-name-error")).toBeUndefined();
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(false);

    await type(root, "e\u0301");
    await press(root, "profile-edit-save");
    expect(mocks.onSave).toHaveBeenCalledWith({ displayName: "é" });
  });

  it("保存失败：保留输入、显示失败句、不采用假基线；重试再次提交同一补丁", async () => {
    mocks.onSave.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(savedProfile());
    const { root } = await renderScreen();

    await type(root, "Alice");
    await press(root, "profile-edit-save");
    expect(byTestId(root, "profile-edit-save-error")).toBeDefined();
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");
    expect(textOf(root, "profile-edit-preview-title")).toBe("Alice");
    // 仍可再次保存（不是「已保存」的禁用态）
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(false);

    await press(root, "profile-edit-save");
    expect(mocks.onSave).toHaveBeenCalledTimes(2);
    expect(byTestId(root, "profile-edit-save-error")).toBeUndefined();
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(true);
  });

  it("保存结果未知：中性提示、保留输入、允许重试（不伪称已保存或失败）", async () => {
    mocks.onSave
      .mockRejectedValueOnce(new ProfileSaveError("unconfirmed"))
      .mockResolvedValueOnce(savedProfile());
    const { root } = await renderScreen();

    await type(root, "Alice");
    await press(root, "profile-edit-save");
    expect(textContentOf(root, "profile-edit-save-error")).toContain("couldn’t confirm");
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(false);

    await press(root, "profile-edit-save");
    expect(byTestId(root, "profile-edit-save-error")).toBeUndefined();
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(true);
  });

  it("429：显示适配器解析出的 Retry-After 秒数，不猜配额", async () => {
    mocks.onSave.mockRejectedValueOnce(
      new ProfileSaveError("rateLimited", { retryAfterSeconds: 9 }),
    );
    const { root } = await renderScreen();

    await type(root, "Alice");
    await press(root, "profile-edit-save");
    expect(textContentOf(root, "profile-edit-save-error")).toContain("Too many attempts");
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");
  });

  it("dirty 普通返回才拦截：放弃执行被拦下的返回，继续编辑留在本屏", async () => {
    const { root } = await renderScreen();
    // 干净态不拦：页头返回 = 系统返回键（SIGLA-1696），直接出栈
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));

    await type(root, "Alice");
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));

    const action = { type: "GO_BACK" };
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
      repeat: () => void;
    }) => void;
    await act(async () => onPrevented({ data: { action }, repeat: () => mocks.dispatch(action) }));
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeDefined();

    await press(root, "profile-edit-keep-editing");
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
    expect(mocks.dispatch).not.toHaveBeenCalled();

    await act(async () => onPrevented({ data: { action }, repeat: () => mocks.dispatch(action) }));
    await press(root, "profile-edit-discard-confirm");
    expect(mocks.dispatch).toHaveBeenCalledWith(action);
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
  });

  it("干净态返回不出现放弃确认层", async () => {
    const { root } = await renderScreen();
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
  });

  it("隐私分组：两个开关各带后果说明；关可被发现只提交 discoverable:false", async () => {
    mocks.onSave.mockResolvedValue(savedProfile({ discoverable: false }));
    const { root } = await renderScreen();

    expect(byTestId(root, "profile-edit-discoverable-toggle")?.props.on).toBe(true);
    expect(byTestId(root, "profile-edit-show-stats-toggle")?.props.on).toBe(true);
    expect(textContentOf(root, "profile-edit-discoverable")).toContain("search or recommendations");
    expect(textContentOf(root, "profile-edit-show-stats")).toContain("wallet address");

    await toggle(root, "profile-edit-discoverable-toggle");
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(false);
    await press(root, "profile-edit-save");
    expect(mocks.onSave).toHaveBeenCalledExactlyOnceWith({ discoverable: false });
  });

  it("两个隐私开关互不牵连：改公开交易表现不带可被发现", async () => {
    mocks.onSave.mockResolvedValue(savedProfile({ showTradingStats: false }));
    const { root } = await renderScreen();

    await toggle(root, "profile-edit-show-stats-toggle");
    await press(root, "profile-edit-save");
    expect(mocks.onSave).toHaveBeenCalledExactlyOnceWith({ showTradingStats: false });
  });

  it("保存途中按返回：确认层禁掉放弃；保存成功后不会在下次编辑时无端弹出", async () => {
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

    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
      repeat: () => void;
    }) => void;
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } }, repeat: vi.fn() }));
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeDefined();
    expect(byTestId(root, "profile-edit-discard-confirm")?.props.disabled).toBe(true);

    await act(async () => resolveSave(savedProfile()));
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();

    // 残留的待定返回不应在保存后第一次编辑时弹出
    await type(root, "Alice 2");
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
  });

  it("父级先撤销身份有效性（切钱包 / 会话失效）：脏态不再拦返回、确认层随之关闭", async () => {
    const { root, rerender } = await renderScreen();
    await type(root, "Alice");
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));

    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
      repeat: () => void;
    }) => void;
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } }, repeat: vi.fn() }));
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeDefined();

    await rerender({ isIdentityCurrent: false });
    // 强制离开：preventRemove 关闭（父级的导航不再被脏态挡住），已打开的确认层也消失
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
    expect(byTestId(root, "profile-edit-discard-dialog")).toBeUndefined();
    // 不再发起新的写请求；草稿仍在（不上传旧输入；离开与清理由父级按身份卸载）
    expect(byTestId(root, "profile-edit-save")?.props.disabled).toBe(true);
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");

    // 父级在 false 已提交后再导航（effect 里 router.replace 的契约）⇒ 普通返回不再被本屏拦（上面已断言 false）
  });

  it("保存中身份失效：旧成功不调 onSaved、不写回输入、不显示失败", async () => {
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
    await act(async () => resolveSave(savedProfile({ displayName: "Server Alice" })));

    expect(mocks.onSaved).not.toHaveBeenCalled();
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");
    expect(byTestId(root, "profile-edit-avatar-preview")?.props.avatar).toEqual({
      kind: "preset",
      id: "default",
    });
    expect(byTestId(root, "profile-edit-save-error")).toBeUndefined();
    // 在途标记已收尾，不会把新身份的保存键永久卡在 loading
    expect(byTestId(root, "profile-edit-save")?.props.loading).toBe(false);
  });

  it("保存中身份失效：旧失败不吐提示（不把旧身份错误显示到新身份）", async () => {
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

    await rerender({ isIdentityCurrent: false });
    await act(async () => rejectSave(new Error("network")));

    expect(byTestId(root, "profile-edit-save-error")).toBeUndefined();
    expect(byTestId(root, "profile-edit-display-name")?.props.value).toBe("Alice");
    expect(mocks.onSaved).not.toHaveBeenCalled();
  });

  it("预览不 trim 非法边缘空白：原样展示，同时给出校验原因", async () => {
    const { root } = await renderScreen();
    await type(root, " Alice ");
    expect(textOf(root, "profile-edit-preview-title")).toBe(" Alice ");
    expect(byTestId(root, "profile-edit-display-name-error")).toBeDefined();
  });
});
