import {
  openCoreFileTransfer,
  putMachineTerminalFile,
  type CoreObservationRoute,
} from "@sigo/environment/server";
import {
  TERMINAL_IMAGE_MACHINE_PUT_TIMEOUT_MS,
  type PasteResult,
  type TerminalImageType,
  type UpstreamRecord,
} from "@sigo/terminals/contract";

import { validTerminalImage } from "./terminal-image-format.ts";
import { terminalImagePathArgument } from "./terminal-image-path.ts";

// 经数据通道的图片粘贴（ADR-0027，执行者按 ADR-0028 从终端 Host 换成客户端加 Companion，SIGO-288）。
//
// 客户端把图片切成 ≤32 KiB 的 image 记录发来（同一 pasteId，offset 递增，末片带 last 与此刻的括号粘贴模式）。
// 这里边收边交给 herdr-core 落盘（本机 core 用分块文件 RPC；`hc machine` 目标收齐后经宿主 core 转发），
// 不占数据通道的处理队列：上传期间终端按键与画面照常。收齐后核对格式，core 给出目标机路径，按目标平台引用，
// 末片的输入权代次仍是当前租约时才写进终端（与按键同一条 TerminalControl.input），回 paste 记录。
//
// 取消（ADR-0027）：客户端发 paste_cancel（切换窗格、失焦等）、本挂载收到后续输入、挂载结束或通道结束时，
// 尚未提交的粘贴一律取消，已开始的落盘交给 core 回收（put_abort），路径不再写入。

type ImageRecord = Extract<UpstreamRecord, { kind: "image" }>;

/** 一次落盘：边收边写，`finish` 给出 core 存下的路径（以及前台程序名，Windows 引用要用）。 */
export interface ImageLanding {
  chunk(offset: number, data: Buffer): Promise<void>;
  finish(): Promise<{ path: string; foreground?: string | undefined } | undefined>;
  close(): void;
}

export type OpenImageLanding = (
  route: CoreObservationRoute,
  name: string,
  total: number,
  signal: AbortSignal,
) => Promise<ImageLanding>;

const extensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} satisfies Record<TerminalImageType, string>;

/** 每个挂载同时进行的粘贴上限；超出的新粘贴直接回「未写入」。 */
const MAX_PASTES_PER_MOUNT = 4;

/** 默认落盘：本机 core 按片写；机器目标在 finish 时整份经宿主 core 转发（有单独时限）。 */
export const openImageLanding: OpenImageLanding = async (route, name, total, signal) => {
  const { machine } = route;
  if (machine) {
    const bytes = Buffer.alloc(total);
    return {
      async chunk(offset, data) {
        data.copy(bytes, offset);
      },
      async finish() {
        const deadline = AbortSignal.timeout(TERMINAL_IMAGE_MACHINE_PUT_TIMEOUT_MS);
        return putMachineTerminalFile(
          route.socket,
          { ...route, hostCoreId: machine.hostCoreId, machineName: machine.name },
          name,
          bytes,
          AbortSignal.any([signal, deadline]),
        );
      },
      close() {},
    };
  }
  const file = await openCoreFileTransfer(
    route.socket,
    route.coreId,
    route.address,
    name,
    total,
    route,
    signal,
  );
  return {
    chunk: (offset, data) => file.chunk(offset, data),
    finish: () => file.finish(),
    close: () => file.close(),
  };
};

export interface MountImagePorts {
  readonly open: OpenImageLanding;
  /** 这个挂载正在查看的 core 实例（第一条观察事件之后才有）。 */
  route(): CoreObservationRoute | undefined;
  /** 按 `epoch` 代次写入路径字节：代次已不是当前租约、或写不进去时返回 false。 */
  write(epoch: number, bytes: Uint8Array): boolean;
  reply(pasteId: number, result: PasteResult): void;
}

interface Paste {
  readonly id: number;
  readonly type: TerminalImageType;
  readonly total: number;
  readonly bytes: Buffer;
  readonly controller: AbortController;
  readonly landing: Promise<ImageLanding>;
  received: number;
  /** 落盘按片串行；上一片写完才写下一片。 */
  chain: Promise<void>;
  settled: boolean;
}

/** 一个挂载上的图片粘贴。 */
export class MountImages {
  readonly #ports: MountImagePorts;
  readonly #pastes = new Map<number, Paste>();

  constructor(ports: MountImagePorts) {
    this.#ports = ports;
  }

  receive(record: ImageRecord): void {
    const current = this.#pastes.get(record.pasteId);
    if (record.offset === 0) {
      if (current) return this.#settle(current, "rejected");
      const route = this.#ports.route();
      if (!route) return this.#ports.reply(record.pasteId, "rejected");
      if (this.#pastes.size >= MAX_PASTES_PER_MOUNT)
        return this.#ports.reply(record.pasteId, "rejected");
      this.#start(record, route);
      return;
    }
    if (!current) return;
    if (
      record.offset !== current.received ||
      record.total !== current.total ||
      record.imageType !== current.type
    )
      return this.#settle(current, "failed");
    this.#append(current, record);
  }

  /** 客户端取消这一次粘贴。 */
  cancel(pasteId: number): void {
    const paste = this.#pastes.get(pasteId);
    if (paste) this.#settle(paste, "rejected");
  }

  /** 这次粘贴的分片被拒（代次过期、没有输入权）：撤掉，不回结果（回执已经告诉客户端）。 */
  drop(pasteId: number): void {
    const paste = this.#pastes.get(pasteId);
    if (!paste) return;
    paste.settled = true;
    this.#abort(paste);
  }

  /** 本挂载收到后续输入：尚未提交的粘贴全部取消（用户后来的输入优先）。 */
  supersede(): void {
    for (const paste of this.#pastes.values()) this.#settle(paste, "rejected");
  }

  /** 挂载或通道结束：取消，不再回复。 */
  dispose(): void {
    for (const paste of this.#pastes.values()) {
      paste.settled = true;
      this.#abort(paste);
    }
  }

  #start(record: ImageRecord, route: CoreObservationRoute) {
    const controller = new AbortController();
    const landing = this.#ports.open(
      route,
      `sigo-clipboard.${extensions[record.imageType]}`,
      record.total,
      controller.signal,
    );
    // 落盘没开起来时由串行链上的那一步报错收尾；这里只免掉未处理的拒绝。
    landing.catch(() => undefined);
    const paste: Paste = {
      id: record.pasteId,
      type: record.imageType,
      total: record.total,
      bytes: Buffer.alloc(record.total),
      controller,
      landing,
      received: 0,
      chain: Promise.resolve(),
      settled: false,
    };
    this.#pastes.set(paste.id, paste);
    this.#append(paste, record);
  }

  #append(paste: Paste, record: ImageRecord) {
    const data = Buffer.from(record.data);
    const { offset } = record;
    data.copy(paste.bytes, offset);
    paste.received += data.length;
    paste.chain = paste.chain.then(async () => {
      if (paste.settled) return;
      await (await paste.landing).chunk(offset, data);
    });
    if (record.last) {
      const { epoch, bracketed } = record;
      paste.chain = paste.chain.then(() => this.#finish(paste, epoch, bracketed));
    }
    paste.chain = paste.chain.catch(() => {
      if (!paste.settled) this.#settle(paste, "failed");
    });
  }

  async #finish(paste: Paste, epoch: number, bracketed: boolean) {
    if (paste.settled) return;
    if (!validTerminalImage(paste.bytes, paste.type)) return this.#settle(paste, "invalid");
    const file = await (await paste.landing).finish();
    if (paste.settled) return;
    if (!file) return this.#settle(paste, "failed");
    const argument = terminalImagePathArgument(file.path, file.foreground);
    if (!argument) return this.#settle(paste, "path_invalid");
    const text = bracketed ? `\x1b[200~${argument}\x1b[201~` : argument;
    // 路径提交前最后一次核对：代次仍是这次粘贴发起时的租约才写（ADR-0027）。
    this.#settle(paste, this.#ports.write(epoch, Buffer.from(text)) ? "done" : "rejected");
  }

  #settle(paste: Paste, result: PasteResult) {
    if (paste.settled) return;
    paste.settled = true;
    // 写入之后不再需要落盘连接；没写入的交给 core 丢弃未完成的传输。
    this.#abort(paste);
    this.#ports.reply(paste.id, result);
  }

  #abort(paste: Paste) {
    this.#pastes.delete(paste.id);
    paste.controller.abort();
    void paste.landing.then(
      (landing) => landing.close(),
      () => undefined,
    );
  }
}
