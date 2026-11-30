import type { LayoutDocument } from "@sigo/layout/contract";
import type { CoreDocuments } from "@sigo/layout/server";

/**
 * 内存里的布局文档，按 core doc.set 的语义比较版本：版本号按写入递增，版本不符回冲突。
 * `beforeWrite` 里排队的改动在下一次写入前抢先落下，模拟读写之间别的设备写入（并发写）。
 * 这里守布局 server 的分支逻辑；hc 线协议见 tooling/tests 里的真实 core 用例。
 */
export interface MemoryDocuments {
  documents: CoreDocuments;
  /** 下一次写入前抢先落下的改动（并发写），按顺序各用一次。 */
  beforeWrite: ((value: LayoutDocument) => LayoutDocument)[];
  /** 写入成功后才落下的改动（模拟别的客户端在收尾前把终端 split 回来），按顺序各用一次。 */
  afterWrite: ((value: LayoutDocument) => LayoutDocument)[];
  /** 别的设备直接写一版（不经 server），返回新版本号。 */
  replace(value: LayoutDocument): number;
  current(): { version: number; value: LayoutDocument };
}

export function memoryDocuments(initial: object): MemoryDocuments {
  let current = { version: 1, value: structuredClone(initial) as LayoutDocument };
  const beforeWrite: ((value: LayoutDocument) => LayoutDocument)[] = [];
  const afterWrite: ((value: LayoutDocument) => LayoutDocument)[] = [];
  const documents: CoreDocuments = {
    read: async (name) => {
      if (name !== "herdr-app") throw new Error(`unexpected document ${name}`);
      return structuredClone(current);
    },
    async write(name, version, value) {
      if (name !== "herdr-app") throw new Error(`unexpected document ${name}`);
      const concurrent = beforeWrite.shift();
      if (concurrent) current = { version: current.version + 1, value: concurrent(current.value) };
      if (version !== current.version) return { kind: "conflict" };
      current = { version: version + 1, value: structuredClone(value) };
      const after = afterWrite.shift();
      if (after) current = { version: current.version + 1, value: after(current.value) };
      return { kind: "result", value: { version: current.version } };
    },
  };
  const replace = (value: LayoutDocument) => {
    current = { version: current.version + 1, value: structuredClone(value) };
    return current.version;
  };
  return { documents, beforeWrite, afterWrite, replace, current: () => structuredClone(current) };
}
