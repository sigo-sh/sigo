import { CoreSessions, openCoreFileTransfer } from "@sigo/environment/server";
import { sealHostAttachment, type LoadedTerminalHost } from "@sigo/terminal-host/node";
import { ImagePasteFailure, ImageUploadError, uploadTerminalImage } from "@sigo/terminals/client";
import { type TerminalControlEvent } from "@sigo/terminals/contract";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test, vi } from "vitest";

import { TerminalImagePastes } from "../src/terminal-image-paste.ts";
import type { WorkbenchAccess } from "../src/workbench.ts";

vi.mock("@sigo/environment/server", async (load) => ({
  ...(await load<typeof import("@sigo/environment/server")>()),
  openCoreFileTransfer: vi.fn(),
}));

function decodeGate() {
  let resolve!: (valid: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function loadedHost(validateClipboardImage?: (data: Uint8Array, type: string) => Promise<boolean>) {
  function unused(): never {
    throw new Error("此处不会打开 Host 终端。");
  }
  return {
    kind: "loaded",
    source: "env",
    path: "/test/terminal-host.node",
    info: {
      version: "test",
      ghostty: { version: "test", commit: "test", libVersion: "test", optimize: "Debug" },
    },
    native: {
      createScreenDiffer: unused,
      observeTerminal: unused,
      ...(validateClipboardImage && { validateClipboardImage }),
    },
  } satisfies LoadedTerminalHost;
}

function setup(host: LoadedTerminalHost) {
  const secret = Buffer.alloc(32).toString("base64url");
  const route = { socket: "/test/core.sock", coreId: "core", address: "t7", pid: 1, createdMs: 42 };
  const reference = { environmentId: "env", coreId: route.coreId, address: route.address };
  const coreSessions = new CoreSessions([route.socket]);
  const terminalControl = new TerminalControl(coreSessions, reference.environmentId);
  const service = new TerminalImagePastes(
    () => host,
    () => secret,
  );
  const access: WorkbenchAccess = {
    controlScopeId: "test-scope",
    mayControl: () => true,
    active: () => true,
    holder: () => ({ kind: "computer" }),
    authorize: () => undefined,
    watch: () => () => undefined,
  };
  const attachment = sealHostAttachment(route, secret, access.controlScopeId);

  function transfer() {
    const id = crypto.randomUUID();
    let control: TerminalControlEvent | undefined;
    const stop = terminalControl.watch(reference, access.controlScopeId, (event) => {
      control = event;
    });
    if (!control) throw new Error("缺少查看流代次。");
    const { streamId, generation } = control;
    const context = {
      access,
      options: { coreSessions, terminalControl },
      scope: access.controlScopeId,
      signal: new AbortController().signal,
    };
    return {
      begin: () =>
        service.handle(context, {
          kind: "begin",
          transfer: id,
          streamId,
          generation,
          visibilityRevision: 0,
          attachment,
          type: "image/png",
          bytes: 3,
          data: "AAEC",
        }),
      finish: () =>
        service.handle(context, {
          kind: "finish",
          transfer: id,
          bracketed: false,
          grid: { cols: 80, rows: 24 },
        }),
      cancel: () => service.handle(context, { kind: "cancel", transfer: id }),
      stop,
    };
  }
  return { service, transfer };
}

test("旧 Host 缺少解码能力时，开始上传前返回明确不可用", async () => {
  vi.mocked(openCoreFileTransfer).mockClear();
  const { service, transfer } = setup(loadedHost());
  const upload = transfer();
  try {
    expect(service.available()).toBe(false);
    expect(await upload.begin()).toEqual({ status: 503, error: "image_host_unavailable" });
    expect(openCoreFileTransfer).not.toHaveBeenCalled();
    await expect(
      uploadTerminalImage(
        async () => ({
          post: async () => {
            throw new ImageUploadError(503, "image_host_unavailable");
          },
          finish: async () => "unsent",
          close: () => undefined,
        }),
        { streamId: "test", generation: "test", visibilityRevision: 0 },
        { size: 3, type: "image/png", readChunk: () => Uint8Array.of(0, 1, 2) },
        () => undefined,
        new AbortController().signal,
      ),
    ).rejects.toThrow(
      new ImagePasteFailure("未能上传图片。当前终端连接尚未就绪或不支持图片粘贴。"),
    );
  } finally {
    upload.stop();
  }
});

test("取消立即关闭文件传输，解码结束后才归还名额", async () => {
  const decode = decodeGate();
  const validate = vi.fn(() => decode.promise);
  const finishFile = vi.fn();
  const closeFile = vi.fn();
  vi.mocked(openCoreFileTransfer).mockResolvedValue({
    chunk: async () => undefined,
    finish: finishFile,
    close: closeFile,
  });
  const { transfer } = setup(loadedHost(validate));
  const uploads = Array.from({ length: 16 }, transfer);
  const next = transfer();
  const pending = [];
  try {
    for (const upload of uploads) {
      expect(await upload.begin()).toEqual({ status: 204 });
      pending.push(upload.finish());
      expect(await upload.cancel()).toEqual({ status: 204 });
    }
    expect(validate).toHaveBeenCalledTimes(16);
    expect(closeFile).toHaveBeenCalledTimes(16);
    expect(await next.begin()).toEqual({ status: 429, error: "transfer_limit" });
    decode.resolve(true);
    expect(await Promise.all(pending)).toEqual(
      Array.from({ length: 16 }, () => ({ status: 409, error: "image_upload_failed" })),
    );
    expect(finishFile).not.toHaveBeenCalled();
    expect(await next.begin()).toEqual({ status: 204 });
  } finally {
    decode.resolve(false);
    for (const upload of [...uploads, next]) upload.stop();
    await Promise.allSettled(pending);
  }
});

test("结束上传后，验证可跨过原分块时限", async () => {
  vi.useFakeTimers();
  const decode = decodeGate();
  const finishFile = vi.fn(async () => ({ path: "无效相对路径", foreground: undefined }));
  vi.mocked(openCoreFileTransfer).mockResolvedValue({
    chunk: async () => undefined,
    finish: finishFile,
    close: () => undefined,
  });
  const upload = setup(loadedHost(() => decode.promise)).transfer();
  try {
    expect(await upload.begin()).toEqual({ status: 204 });
    await vi.advanceTimersByTimeAsync(29_000);
    const reply = upload.finish();
    await vi.advanceTimersByTimeAsync(2_000);
    decode.resolve(true);
    expect(await reply).toEqual({ status: 409, error: "image_path_invalid" });
    expect(finishFile).toHaveBeenCalledTimes(1);
  } finally {
    decode.resolve(false);
    upload.stop();
    vi.useRealTimers();
  }
});
