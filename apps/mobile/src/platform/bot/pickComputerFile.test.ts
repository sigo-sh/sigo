// 系统文件选择器（SIGLA-2211）：取消 / 成功 / 抛错三种结局，调用方只按 kind 映文案。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { pickComputerFile } from "./pickComputerFile";

const mocks = vi.hoisted(() => ({ getDocumentAsync: vi.fn() }));

vi.mock("expo-document-picker", () => ({ getDocumentAsync: mocks.getDocumentAsync }));

beforeEach(() => {
  mocks.getDocumentAsync.mockReset();
});

describe("pickComputerFile", () => {
  it("取消：canceled", async () => {
    mocks.getDocumentAsync.mockResolvedValue({ canceled: true, assets: null });
    expect(await pickComputerFile()).toEqual({ kind: "canceled" });
    expect(mocks.getDocumentAsync).toHaveBeenCalledWith({
      type: "*/*",
      copyToCacheDirectory: true,
      multiple: false,
    });
  });

  it("选中：名字 + 缓存 URI", async () => {
    mocks.getDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [{ name: "positions.csv", uri: "file:///cache/positions.csv", size: 18432 }],
    });
    expect(await pickComputerFile()).toEqual({
      kind: "ready",
      name: "positions.csv",
      uri: "file:///cache/positions.csv",
    });
  });

  it("没有资源 / 空名字：failed", async () => {
    mocks.getDocumentAsync.mockResolvedValue({ canceled: false, assets: [] });
    expect(await pickComputerFile()).toEqual({ kind: "failed" });
    mocks.getDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [{ name: "", uri: "file:///cache/x" }],
    });
    expect(await pickComputerFile()).toEqual({ kind: "failed" });
  });

  it("选择器抛错：failed（不外溢）", async () => {
    mocks.getDocumentAsync.mockRejectedValue(new Error("boom"));
    expect(await pickComputerFile()).toEqual({ kind: "failed" });
  });
});
