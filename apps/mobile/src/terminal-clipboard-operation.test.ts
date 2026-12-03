import { terminalImageNotice, type TerminalImageUpload } from "@sigo/terminals/client";
import type { TerminalControlEvent } from "@sigo/terminals/contract";
import { expect, it, vi } from "vitest";

import { startTerminalClipboard } from "./terminal-clipboard-operation.ts";

vi.mock("react-native-quick-base64", () => ({
  toByteArray: (data: string) => Buffer.from(data, "base64"),
}));

const control: TerminalControlEvent = {
  kind: "control",
  streamId: "11111111-1111-4111-8111-111111111111",
  generation: "22222222-2222-4222-8222-222222222222",
  owner: "none",
  imagePaste: true,
};
const image = { kind: "image", type: "image/png", data: "AQID" } as const;

function operation(upload: TerminalImageUpload) {
  const lifetime = new AbortController();
  const report = vi.fn();
  const onText = vi.fn();
  const open = vi.fn(async () => upload);
  const paste = startTerminalClipboard({
    lifetime: lifetime.signal,
    control,
    open,
    prepare: () => ({ grid: { cols: 80, rows: 24 }, bracketed: true }),
    ownsFeedback: () => true,
    report,
    onText,
  });
  return { paste, lifetime, report, onText, open };
}

it("向既有隧道发送一次图片完成命令，普通文本只交给草稿", async () => {
  const post = vi.fn();
  const finish = vi.fn<TerminalImageUpload["finish"]>(async (_command, beforeSend) => {
    beforeSend();
    return "written";
  });
  const upload = { post, finish, close: vi.fn() };
  const { paste: textPaste, onText, open } = operation(upload);
  await textPaste.complete({ kind: "text", text: "中文" });
  expect(onText).toHaveBeenCalledExactlyOnceWith("中文");
  expect(open).not.toHaveBeenCalled();

  const { paste } = operation(upload);
  await paste.complete(image);
  await paste.complete(image);
  expect(post).toHaveBeenCalledExactlyOnceWith({
    transfer: expect.any(String),
    kind: "begin",
    streamId: control.streamId,
    generation: control.generation,
    visibilityRevision: 0,
    type: "image/png",
    bytes: 3,
    data: "AQID",
  });
  expect(finish).toHaveBeenCalledExactlyOnceWith(
    { transfer: expect.any(String), kind: "finish", grid: { cols: 80, rows: 24 }, bracketed: true },
    expect.any(Function),
  );
});

it("图片传完之前取得新代次时关闭上传，路径完成命令不发出", async () => {
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const post = vi.fn(() => {
    entered.resolve();
    return gate.promise;
  });
  const finish = vi.fn();
  const close = vi.fn();
  const { paste } = operation({ post, finish, close });
  const pending = paste.complete(image);
  await entered.promise;
  paste.controlChanged({ ...control, generation: "33333333-3333-4333-8333-333333333333" });
  gate.resolve();
  await pending;
  expect(finish).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it("完成命令发出后断开时提示结果未知，只写一次且不重试", async () => {
  const sent = Promise.withResolvers<void>();
  const receipt = Promise.withResolvers<never>();
  const finish = vi.fn<TerminalImageUpload["finish"]>(async (_command, beforeSend) => {
    beforeSend();
    sent.resolve();
    return receipt.promise;
  });
  const { paste, lifetime, report } = operation({ post: vi.fn(), finish, close: vi.fn() });
  const pending = paste.complete(image);
  await sent.promise;
  lifetime.abort();
  expect(report).toHaveBeenCalledExactlyOnceWith(terminalImageNotice.unknown);
  receipt.reject(new Error("连接已断开"));
  await pending;
  expect(finish).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledExactlyOnceWith(terminalImageNotice.unknown);
});

it.each([
  ["written", ""],
  ["unsent", terminalImageNotice.unsent],
] as const)("中止后收到明确回执 %s 时更新反馈", async (result, message) => {
  const sent = Promise.withResolvers<void>();
  const receipt = Promise.withResolvers<typeof result>();
  const finish = vi.fn<TerminalImageUpload["finish"]>(async (_command, beforeSend) => {
    beforeSend();
    sent.resolve();
    return receipt.promise;
  });
  const { paste, lifetime, report } = operation({ post: vi.fn(), finish, close: vi.fn() });
  const pending = paste.complete(image);
  await sent.promise;
  lifetime.abort();
  receipt.resolve(result);
  await pending;
  expect(report.mock.calls).toEqual([[terminalImageNotice.unknown], [message]]);
});

it("查看流结束时通知原生读取取消，迟到的文本或图片不会提交", async () => {
  const { paste, lifetime, onText, open } = operation({
    post: vi.fn(),
    finish: vi.fn(),
    close: vi.fn(),
  });
  const cancelRead = vi.fn();
  paste.signal.addEventListener("abort", cancelRead, { once: true });
  lifetime.abort();
  await paste.complete({ kind: "text", text: "迟到" });
  await paste.complete(image);
  expect(cancelRead).toHaveBeenCalledOnce();
  expect(onText).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
