// @vitest-environment jsdom
// 云电脑产物卡（SIGLA-2203）：图片内联预览 + 文件名 / 大小 / 下载；csv 等文件行 + Download；html 只下载并带说明；
// 预览取不到退回文件行、下载失败给可读错误。视觉照 Sigla Design `web-bot-computer-cards` 的 Artifact image / Artifact file。
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ComputerArtifactCard as ArtifactCard } from "@sigla/execution-target";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotComputerArtifactCard } from "./BotComputerArtifactCard";

const IMAGE: ArtifactCard = {
  kind: "computer.artifact",
  artifactId: "art-img",
  name: "Funding",
  fileName: "funding.png",
  mime: "image/png",
  sizeBytes: 142 * 1024,
  preview: true,
  executionTarget: { kind: "computer" },
};

const CSV: ArtifactCard = {
  kind: "computer.artifact",
  artifactId: "art-csv",
  name: "funding.csv",
  fileName: "funding.csv",
  mime: "text/csv",
  sizeBytes: 84 * 1024,
  preview: false,
  executionTarget: { kind: "computer" },
};

const HTML: ArtifactCard = {
  ...CSV,
  artifactId: "art-html",
  name: "funding-report.html",
  fileName: "funding-report.html",
  mime: "text/html",
  sizeBytes: 212 * 1024,
};

describe("BotComputerArtifactCard · 图片", () => {
  // jsdom 没有 object URL：给一个可控替身，断言 StrictMode 重挂后用的是**没被撤销**的那个。
  const created: string[] = [];
  const revoked: string[] = [];
  beforeEach(() => {
    created.length = 0;
    revoked.length = 0;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => {
        const url = `blob:preview-${String(created.length + 1)}`;
        created.push(url);
        return url;
      }),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn((url: string) => {
        revoked.push(url);
      }),
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });

  it("生产路径的字节：StrictMode 双挂载后 img 用的是没被撤销的 object URL（不会 ERR_FILE_NOT_FOUND）", () => {
    const blob = new Blob(["png"], { type: "image/png" });
    render(
      <StrictMode>
        <BotComputerArtifactCard card={IMAGE} imageBlob={blob} />
      </StrictMode>,
    );
    const image = screen.getByTestId("bot-artifact-image") as HTMLImageElement;
    const src = image.getAttribute("src");
    expect(src).not.toBeNull();
    expect(created).toContain(src);
    // 被撤销的只能是 StrictMode 模拟卸载时那个更早的 URL；当前 src 必须仍然有效。
    expect(revoked).not.toContain(src);
  });

  it("内联预览 + 文件名 / 大小 / 下载按钮", () => {
    render(<BotComputerArtifactCard card={IMAGE} imageUrl="blob:preview" />);
    const image = screen.getByTestId("bot-artifact-image") as HTMLImageElement;
    expect(image.getAttribute("src")).toBe("blob:preview");
    expect(image.getAttribute("alt")).toBe("Funding");
    expect(screen.getByTestId("bot-artifact-name").textContent).toBe("Funding");
    expect(screen.getByTestId("bot-artifact-size").textContent).toBe("142 KB");
    expect(screen.getByTestId("bot-artifact-download").getAttribute("aria-label")).toBe("Download");
  });

  it("预览还没取到 → 显示加载中；取失败 → 退回文件行（仍能下）", () => {
    const { rerender } = render(<BotComputerArtifactCard card={IMAGE} imageUrl={null} />);
    expect(screen.getByText("Loading preview…")).toBeTruthy();
    expect(screen.queryByTestId("bot-artifact-image")).toBeNull();

    rerender(<BotComputerArtifactCard card={IMAGE} imageUrl={null} previewFailed />);
    expect(screen.queryByText("Loading preview…")).toBeNull();
    expect(screen.getByTestId("bot-artifact-name").textContent).toBe("Funding");
    expect(screen.getByTestId("bot-artifact-download").textContent).toContain("Download");
  });
});

describe("BotComputerArtifactCard · 文件", () => {
  it("csv：扩展名徽标 + 文件名 + 大小 + Download；点下载回调一次", async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    render(<BotComputerArtifactCard card={CSV} onDownload={onDownload} />);
    expect(screen.getByText("CSV")).toBeTruthy();
    expect(screen.getByTestId("bot-artifact-name").textContent).toBe("funding.csv");
    expect(screen.getByTestId("bot-artifact-size").textContent).toBe("84 KB");
    expect(screen.queryByTestId("bot-artifact-image")).toBeNull();
    await user.click(screen.getByTestId("bot-artifact-download"));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it("html：同文件行，多一行「只下载、App 里不打开」说明", () => {
    render(<BotComputerArtifactCard card={HTML} />);
    expect(screen.getByText("HTML")).toBeTruthy();
    expect(screen.getByTestId("bot-artifact-html-note").textContent).toBe(
      "HTML files download only. Sigla won’t open them.",
    );
  });

  it("下载失败给可读错误；下载中按钮禁用", () => {
    const { rerender } = render(<BotComputerArtifactCard card={CSV} downloadFailed />);
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t download the file");
    rerender(<BotComputerArtifactCard card={CSV} downloading />);
    expect((screen.getByTestId("bot-artifact-download") as HTMLButtonElement).disabled).toBe(true);
  });
});
