import { describe, expect, it } from "vitest";

import { SUPPORTED_LOCALES } from "@sigla/i18n-locales";

import { renderConfirmScreen } from "./confirmText";
import type { ActionContent } from "./hardenedConfirm";

const ACTION: ActionContent = {
  botName: "Alpha",
  userIntent: "清理下载目录",
  category: "command",
  fields: [
    { kind: "command", value: "rm -rf ~/Downloads/foo" },
    { kind: "cwd", value: "/Users/me" },
  ],
  tainted: true,
  background: true,
};

describe("加固确认窗文案", () => {
  it("动作确认：bot 名进标题，参数进分组框（精确参数等宽、后台一行带计时图标），污染提示带警示图标，倒计时留 {time} 给 addon", () => {
    const view = renderConfirmScreen("zh-CN", {
      kind: "action",
      action: ACTION,
      expiresAt: 1_000,
    });
    expect(view.title).toBe("Alpha 想在你的电脑上做这件事");
    expect(view.sections).toEqual([
      { label: "你的请求", text: "清理下载目录", boxed: true },
      { label: "动作类别", text: "命令", boxed: true },
      { label: "命令行", text: "rm -rf ~/Downloads/foo", monospace: true, boxed: true },
      { label: "工作目录", text: "/Users/me", monospace: true, boxed: true },
      { label: null, text: "后台运行，最长 6 小时。", boxed: true, icon: "timer" },
      {
        label: null,
        warning: true,
        icon: "warning",
        text: "本次对话读过外部内容，这个请求可能是被网页或文件诱导的。",
      },
    ]);
    // 稿：「信任这台电脑」按 HIG 放最左（leading），右侧依次拒绝、允许一次。
    expect(
      view.buttons.map((button) => [button.id, button.title, button.leading ?? false]),
    ).toEqual([
      ["trust", "信任这台电脑", true],
      ["deny", "拒绝", false],
      ["allow_once", "允许一次", false],
    ]);
    expect(view.countdown).toEqual({ expiresAtMs: 1_000, template: "{time} 后过期" });
    expect(view.rejectedHint).toBe("请用鼠标直接点击。");
    expect(view.footer).toBe("使用读屏或远程控制时，请在手机上批准。");
  });

  it("没有用户原话摘要（桌面节点首片的读页）：不出空的「你的请求」一栏", () => {
    const view = renderConfirmScreen("zh-CN", {
      kind: "action",
      action: {
        ...ACTION,
        userIntent: "",
        category: "browser",
        fields: [{ kind: "url", value: "https://example.com/" }],
        background: false,
        tainted: false,
      },
      expiresAt: 1_000,
    });
    expect(view.sections).toEqual([
      { label: "动作类别", text: "浏览器", boxed: true },
      { label: "网址", text: "https://example.com/", monospace: true, boxed: true },
    ]);
  });

  it("单独打开信任没有倒计时；添加审批手机带二维码期限的倒计时", () => {
    const trust = renderConfirmScreen("en-US", { kind: "trust" });
    expect(trust.countdown).toBeNull();
    expect(trust.buttons.map((button) => button.id)).toEqual(["deny", "confirm_trust"]);
    expect(trust.sections[0]?.text).toMatch(/won't ask you/);
    // 残余风险（本机 API key 仍能动钱）带警示图标
    expect(trust.sections[1]).toMatchObject({ warning: true, icon: "warning" });

    const add = renderConfirmScreen("en-US", {
      kind: "add_approver",
      deviceName: "Pixel 9",
      expiresAt: 2_000,
    });
    expect(add.title).toBe("Add Pixel 9 as an approval phone?");
    expect(add.buttons.map((button) => button.id)).toEqual(["deny", "add"]);
    expect(add.countdown?.expiresAtMs).toBe(2_000);
  });

  it.each(SUPPORTED_LOCALES.filter((locale) => locale !== "en-US"))(
    "%s 的 catalog 已接上（不回落英文源串）",
    (locale) => {
      const view = renderConfirmScreen(locale, { kind: "trust" });
      expect(view.footer).not.toBe(
        "If you use a screen reader or remote control, approve on your phone.",
      );
    },
  );
});
