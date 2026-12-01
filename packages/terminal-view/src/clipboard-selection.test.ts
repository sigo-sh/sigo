import { expect, test, vi } from "vitest";

import { FakeMirror } from "./testing/fake-mirror.ts";
import { mountForTest, nextFrame } from "./testing/fixture.ts";
import { drag } from "./testing/pointer.ts";

test("删除内层结束标记后拼出的结束标记也不会进入终端", async ({ onTestFinished }) => {
  const mounted = await mountForTest({ initial: "\x1b[?2004h" });
  onTestFinished(() => mounted.cleanup());

  expect(mounted.view.paste("甲\x1b[20\x1b[201~1~乙")).toBe("submitted");
  expect(mounted.view.paste("\x1b[20\x1b[20\x1b[201~1~1~")).toBe("unsafe-paste");
  expect(mounted.inputs).toEqual([{ kind: "paste", data: "\x1b[200~甲乙\x1b[201~" }]);
});

test("模式待同步的粘贴返回原因，且不会产生终端输入", async ({ onTestFinished }) => {
  const model = Object.assign(new FakeMirror(), { screenModesPending: true });
  const mounted = await mountForTest({ model });
  onTestFinished(() => mounted.cleanup());

  expect(mounted.view.paste("待同步时的内容")).toBe("mode-sync");
  expect(mounted.inputs).toEqual([]);

  model.screenModesPending = false;
  mounted.view.refresh();
  expect(mounted.view.paste("恢复后的内容")).toBe("submitted");
  expect(mounted.inputs).toEqual([{ kind: "paste", data: "恢复后的内容" }]);
  expect(mounted.rawInputs).toEqual([{ kind: "paste", data: "恢复后的内容", pasteMode: "plain" }]);
});

test("默认拖选终端文本后保留系统剪贴板中的原有内容", async ({ onTestFinished }) => {
  let clipboardText = "先前复制的内容";
  // 只替换系统剪贴板边界。拖选由真实视图处理，避免修改本机剪贴板。
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockImplementation((text) => {
    clipboardText = text;
    return Promise.resolve();
  });
  onTestFinished(() => {
    writeText.mockRestore();
  });

  const model = new FakeMirror();
  model.text[0] = "hello world";
  const mounted = await mountForTest({ model });
  onTestFinished(() => mounted.cleanup());

  await nextFrame();
  drag(mounted, [6, 0], [10, 0]);
  await nextFrame();

  expect(mounted.view.getSelection()).toBe("world");
  expect(clipboardText).toBe("先前复制的内容");
});
