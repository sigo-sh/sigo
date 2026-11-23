// CSV 导出的原生边界（SIGLA-1057）：写文件 → 系统分享 → 清临时文件。
//
// 钉的是**调用契约与结果判别式**：落在哪个目录 / 叫什么名、交给分享面板的 uri 与类型、每条路径回哪个 kind、
// 临时文件有没有被清。原生模块一律替身（node 下没有实现）。
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isAvailableAsync: vi.fn(),
  shareAsync: vi.fn(),
  /** 按调用序记录对文件的操作，断言「先写后分享再删」。 */
  log: [] as string[],
  fileExists: true,
  createThrows: false,
  writeThrows: false,
  deleteThrows: false,
}));

vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  Directory: class {
    readonly uri: string;
    constructor(parent: { uri: string }, name: string) {
      this.uri = `${parent.uri}${name}/`;
    }
  },
  File: class {
    readonly uri: string;
    constructor(parent: { uri: string }, name: string) {
      this.uri = `${parent.uri}${name}`;
    }
    get exists() {
      return mocks.fileExists;
    }
    create(options: unknown) {
      if (mocks.createThrows) throw new Error("disk full");
      mocks.log.push(`create ${this.uri} ${JSON.stringify(options)}`);
    }
    // SDK 58 起 `write()` 是异步（失败走 reject）、`writeSync()` 保留旧的同步语义（失败当场抛）。
    async write(content: string) {
      await Promise.resolve();
      if (mocks.writeThrows) throw new Error("disk full");
      mocks.log.push(`write ${this.uri} ${content}`);
    }
    writeSync(content: string) {
      if (mocks.writeThrows) throw new Error("disk full");
      mocks.log.push(`write ${this.uri} ${content}`);
    }
    delete() {
      if (mocks.deleteThrows) throw new Error("locked");
      mocks.log.push(`delete ${this.uri}`);
    }
  },
}));
vi.mock("expo-sharing", () => ({
  isAvailableAsync: mocks.isAvailableAsync,
  shareAsync: async (...args: unknown[]) => {
    mocks.log.push(`share ${String(args[0])}`);
    return mocks.shareAsync(...args) as Promise<void>;
  },
}));

const { shareCsvFile } = await import("./shareCsvFile");

const CONTENT = 'time,token\n"1/2/2026, 10:00:00",USDC';
const FILE_NAME = "borrow_lend_interest.csv";
const URI = `file:///cache/csv-export/${FILE_NAME}`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.log.length = 0;
  mocks.fileExists = true;
  mocks.createThrows = false;
  mocks.writeThrows = false;
  mocks.deleteThrows = false;
  mocks.isAvailableAsync.mockResolvedValue(true);
  mocks.shareAsync.mockResolvedValue(undefined);
});

describe("shareCsvFile", () => {
  it("成功：缓存子目录按原文件名覆盖写入 → 以 CSV 类型交给系统分享 → 删临时文件", async () => {
    await expect(shareCsvFile(CONTENT, FILE_NAME)).resolves.toEqual({ kind: "shared" });

    expect(mocks.log).toEqual([
      `create ${URI} {"intermediates":true,"overwrite":true}`,
      `write ${URI} ${CONTENT}`,
      `share ${URI}`,
      `delete ${URI}`,
    ]);
    expect(mocks.shareAsync).toHaveBeenCalledWith(URI, {
      mimeType: "text/csv",
      UTI: "public.comma-separated-values-text",
      dialogTitle: FILE_NAME,
    });
  });

  it("系统分享不可用（或判定抛错）：unavailable，且不落任何文件", async () => {
    mocks.isAvailableAsync.mockResolvedValue(false);
    await expect(shareCsvFile(CONTENT, FILE_NAME)).resolves.toEqual({ kind: "unavailable" });

    mocks.isAvailableAsync.mockRejectedValue(new Error("no activity"));
    await expect(shareCsvFile(CONTENT, FILE_NAME)).resolves.toEqual({ kind: "unavailable" });

    expect(mocks.log).toEqual([]);
  });

  it("写文件失败：writeFailed，不弹分享面板", async () => {
    mocks.createThrows = true;
    await expect(shareCsvFile(CONTENT, FILE_NAME)).resolves.toEqual({ kind: "writeFailed" });
    expect(mocks.shareAsync).not.toHaveBeenCalled();
  });

  it("写入内容失败（建文件成功之后）：同样 writeFailed，不弹分享面板", async () => {
    mocks.writeThrows = true;
    await expect(shareCsvFile(CONTENT, FILE_NAME)).resolves.toEqual({ kind: "writeFailed" });
    expect(mocks.shareAsync).not.toHaveBeenCalled();
  });

  it("分享抛错：shareFailed，临时文件照样清掉", async () => {
    mocks.shareAsync.mockRejectedValue(new Error("activity failed"));
    await expect(shareCsvFile(CONTENT, FILE_NAME)).resolves.toEqual({ kind: "shareFailed" });
    expect(mocks.log.at(-1)).toBe(`delete ${URI}`);
  });

  it("删临时文件失败不把成功报成失败", async () => {
    mocks.deleteThrows = true;
    await expect(shareCsvFile(CONTENT, FILE_NAME)).resolves.toEqual({ kind: "shared" });
  });
});
