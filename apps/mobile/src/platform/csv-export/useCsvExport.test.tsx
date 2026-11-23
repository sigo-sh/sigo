// CSV 导出编排（SIGLA-1057）：构建 → 平台层写文件 + 分享 → 结果映 toast。
//
// 替身只有原生边界 `shareCsvFile`（契约另由 shareCsvFile.test 钉）与 toast 通道 `notify`；
// 编排本体（惰性构建 / 重入守卫 / 结果映文案）跑真身。
import { act, createElement } from "react";
import { createRoot, type Root } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CsvExportOutcome } from "./shareCsvFile";
import { useCsvExport, type CsvExport } from "./useCsvExport";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  shareCsvFile: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("./shareCsvFile", () => ({ shareCsvFile: mocks.shareCsvFile }));
vi.mock("../feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

let mounted: Root | undefined;

/** hook 返回值挂在宿主节点 props 上，测试从渲染树读（不在 render 里写外部变量）。 */
function Probe() {
  return createElement("Probe", { csvExport: useCsvExport() });
}

async function mount(): Promise<Root> {
  const renderer = createRoot();
  await act(async () => renderer.render(<Probe />));
  mounted = renderer;
  return renderer;
}

function exporter(): CsvExport {
  const [probe] = mounted?.container.queryAll((element) => element.type === "Probe") ?? [];
  if (probe === undefined) throw new Error("Probe not mounted");
  return (probe.props as { csvExport: CsvExport }).csvExport;
}

async function run(build: () => string, fileName = "rewardHistory.csv") {
  await act(async () => {
    exporter().exportCsv({ build, fileName });
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mounted = undefined;
  mocks.shareCsvFile.mockResolvedValue({ kind: "shared" } satisfies CsvExportOutcome);
});

describe("useCsvExport", () => {
  it("点击时才构建，把构建结果与文件名原样交给平台层；成功（含关面板）不出反馈", async () => {
    const renderer = await mount();
    const build = vi.fn(() => "time,amount\n1,2");
    expect(build).not.toHaveBeenCalled();

    await run(build);

    expect(build).toHaveBeenCalledTimes(1);
    expect(mocks.shareCsvFile).toHaveBeenCalledExactlyOnceWith(
      "time,amount\n1,2",
      "rewardHistory.csv",
    );
    expect(mocks.notify).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("进行中 isBusy 为真，连点不重入；结算后复位", async () => {
    const pending = deferred<CsvExportOutcome>();
    mocks.shareCsvFile.mockReturnValueOnce(pending.promise);
    const renderer = await mount();

    await run(() => "a");
    await run(() => "b");
    expect(mocks.shareCsvFile).toHaveBeenCalledTimes(1);
    expect(exporter().isBusy).toBe(true);

    await act(async () => {
      pending.resolve({ kind: "shared" });
      await pending.promise;
    });
    expect(exporter().isBusy).toBe(false);

    await run(() => "c");
    expect(mocks.shareCsvFile).toHaveBeenCalledTimes(2);
    await act(async () => renderer.unmount());
  });

  it.each([
    ["unavailable", "Sharing isn't available on this device"],
    ["writeFailed", "The CSV file couldn't be created. Please try again."],
    ["shareFailed", "The CSV file couldn't be shared. Please try again."],
  ] as const)("%s 映一条 error toast", async (kind, message) => {
    mocks.shareCsvFile.mockResolvedValue({ kind });
    const renderer = await mount();
    await run(() => "x");
    expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(message, "error");
    await act(async () => renderer.unmount());
  });

  it("构建抛错：按生成失败反馈，不碰平台层，守卫复位", async () => {
    const renderer = await mount();
    await run(() => {
      throw new Error("bad row");
    });
    expect(mocks.shareCsvFile).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(
      "The CSV file couldn't be created. Please try again.",
      "error",
    );
    expect(exporter().isBusy).toBe(false);
    await act(async () => renderer.unmount());
  });
});
