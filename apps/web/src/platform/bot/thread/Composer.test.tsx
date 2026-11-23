// @vitest-environment jsdom
// 云电脑 composer 上传（SIGLA-2204，规格 §3.5 / 稿 `web-bot-chat`）：附件键选文件、chip 显示文件名 / 大小、超限拒绝、
// 安全提示、移除。上传本身在壳里（useUploadComputerFile），这里只测展示与交互契约。
import type { ComponentProps } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Composer, type ComposerUpload } from "@sigla/widgets/chat";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

const READY: ComposerUpload = {
  fileName: "trades-october.csv",
  sizeBytes: 312 * 1024,
  path: "/workspace/uploads/trades-october.csv",
  state: "ready",
};

const TOO_LARGE: ComposerUpload = {
  fileName: "funding-history.zip",
  sizeBytes: 48 * 1024 * 1024,
  path: null,
  state: "too_large",
};

function renderComposer(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
  return render(
    <Composer
      name="Quant"
      busy={false}
      ready
      onSend={() => true}
      onStop={() => undefined}
      {...overrides}
    />,
  );
}

describe("Composer · 云电脑上传", () => {
  it("没有 onPickUpload 时不显示附件键", () => {
    renderComposer();
    expect(screen.queryByTestId("bot-composer-upload")).toBeNull();
  });

  it("附件键选文件后交给壳；chip 显示文件名 / 大小与安全提示", async () => {
    const user = userEvent.setup();
    const onPickUpload = vi.fn();
    renderComposer({ onPickUpload, upload: READY });
    expect(screen.getByTestId("bot-composer-upload-name").textContent).toBe(READY.fileName);
    expect(screen.getByTestId("bot-composer-upload-size").textContent).toBe("312 KB");
    expect(screen.getByTestId("bot-composer-upload-notice").textContent).toContain(
      "Don’t upload private keys or passwords.",
    );

    const file = new File(["a,b\n1,2\n"], "trades.csv", { type: "text/csv" });
    await user.upload(screen.getByTestId("bot-composer-upload-input"), file);
    expect(onPickUpload).toHaveBeenCalledWith(file);
  });

  it("超限：chip 描红 + 一行明确错误", () => {
    renderComposer({ onPickUpload: vi.fn(), upload: TOO_LARGE });
    const chip = screen.getByTestId("bot-composer-upload-chip");
    expect(chip.className).toContain("ring-short");
    expect(screen.getByTestId("bot-composer-upload-error").textContent).toBe(
      "Too large to upload. Files can be up to 25 MB.",
    );
  });

  it("移除附件", async () => {
    const user = userEvent.setup();
    const onRemoveUpload = vi.fn();
    renderComposer({ onPickUpload: vi.fn(), onRemoveUpload, upload: READY });
    await user.click(screen.getByTestId("bot-composer-upload-remove"));
    expect(onRemoveUpload).toHaveBeenCalledOnce();
  });

  it("只有附件也能发送（正文为空时发送键可用）", () => {
    renderComposer({ onPickUpload: vi.fn(), upload: READY, allowEmptySend: true });
    expect((screen.getByTestId("bot-composer-send") as HTMLButtonElement).disabled).toBe(false);
  });
});
