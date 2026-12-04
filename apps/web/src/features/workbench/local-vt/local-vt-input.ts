// 一个本地终端窗格的输入层（主线程，ADR-0028）：按键用主线程的 libghostty 编码器、按 SAB 里此刻的模式编码，
// 编码后直接写进数据通道；没有输入权时先接管，之后的字节在通道 worker 里排到回执之后（ADR-0016 修订）。
// 鼠标上报只在本端持有时编码（SIGO-288）；图片粘贴整张交给数据通道，Companion 落盘后按代次写路径（ADR-0027）。
import type { TerminalInput } from "@sigo/terminal-view";
import {
  checkTerminalImageSize,
  ImagePasteFailure,
  terminalImageNotice,
  terminalImagePasteResult,
} from "@sigo/terminals/client";
import { terminalImageTypeSchema, type PasteResult } from "@sigo/terminals/contract";
import type { Dispatch, SetStateAction } from "react";

import type { ViewerConnection } from "../terminal-session-types.ts";
import type { LocalChannel, LocalMount } from "./local-channel.ts";
import type { LocalVtAttention } from "./local-vt-attention.ts";
import type { ScreenModel } from "./screen-model.ts";

/** 传统模式下的编辑键（kitty 键盘协议没开时，Option/Ctrl 组合的编辑动作写这组字节）。 */
const LEGACY_EDIT_BYTES = {
  "word-left": "\x1bb",
  "word-right": "\x1bf",
  "delete-word": "\x17",
  "line-start": "\x01",
  "line-end": "\x05",
  "delete-line": "\x15",
} as const;

const encoder = new TextEncoder();

export interface InputPorts {
  /** 终端视图挂在的元素：藏起来（inert / hidden）时只放行松开。 */
  readonly element: HTMLElement;
  readonly channel: LocalChannel;
  readonly viewer: ViewerConnection;
  readonly attention: LocalVtAttention;
  readonly mount: () => LocalMount | undefined;
  readonly model: () => ScreenModel | undefined;
  readonly setError: Dispatch<SetStateAction<string>>;
  /** 依赖的 core 或机器目标失联（SIGO-257/259）：除松开外的输入都不送、不接管。 */
  readonly paused: () => boolean;
}

export class LocalVtInput {
  readonly #ports: InputPorts;
  /** 等 Companion 回结果的图片粘贴。 */
  readonly #pastes = new Map<number, (result: PasteResult | "unknown") => void>();

  constructor(ports: InputPorts) {
    this.#ports = ports;
  }

  /** 终端视图交来的输入。 */
  readonly input = (input: TerminalInput): void => {
    const model = this.#ports.model();
    const { kind, key } = input;
    // 窗格藏起来（切到别的标签）之后只放行松开：已送达的按下要在原终端收到一次松开。
    if (
      !model ||
      (key?.action !== "release" &&
        (this.#ports.paused() || this.#ports.element.closest("[inert], [hidden]")))
    )
      return;
    if (kind === "mouse") return this.#mouse(input, model);
    const { attention } = this.#ports;
    if (kind === "wheel" && !attention.ownsInput()) return;
    // 后来的按键、文字、粘贴优先：尚未提交的图片粘贴取消（ADR-0027）。松开不算（粘贴快捷键的松开跟在粘贴之后）。
    if ((kind === "key" && key?.action !== "release") || kind === "text" || kind === "paste")
      this.#ports.viewer.cancelClipboard?.();
    if (key) return this.#key(key, model);
    // 粘贴（已按 DEC 2004 带好括号）与输入法确认的文字：UTF-8 原样写。
    this.write(encoder.encode(input.data));
  };

  /** 指针派生的输入不算有意输入（GLOSSARY「接管」）：本机持有输入权才送，按程序此刻的上报模式编码。 */
  #mouse({ mouse }: TerminalInput, model: ScreenModel) {
    if (!mouse || !this.#ports.attention.ownsInput()) return;
    const bytes = this.#ports.channel.mouse.encode(mouse, model.mouseModes());
    if (bytes.byteLength) this.#ports.mount()?.input(bytes);
  }

  #key(key: NonNullable<TerminalInput["key"]>, model: ScreenModel) {
    const { attention, channel } = this.#ports;
    // 没有输入权时，松开与连发都不是新的有意输入：不接管、不送（别处接管后旧按键的连发不抢回来）。
    // 本端接管还在等回执时照常排队：按下已排在回执之后，松开要跟上。
    if (key.action !== "press" && !attention.ownsInput() && !attention.taking) return;
    const modes = model.keyModes();
    const legacy =
      key.legacyEdit && modes.kittyFlags === 0 && key.action !== "release"
        ? LEGACY_EDIT_BYTES[key.legacyEdit]
        : undefined;
    this.write(legacy ? encoder.encode(legacy) : channel.keys.encode(key, modes));
  }

  /** 焦点变化：先通知本地通道提升解析优先级（SIGO-323）；程序开了 DEC 1004 且持有输入权时再上报焦点序列。 */
  focus(focused: boolean, model: ScreenModel): void {
    if (focused) this.#ports.mount()?.focus();
    if (this.#ports.attention.ownsInput() && model.getMode(1004))
      this.write(encoder.encode(focused ? "\x1b[I" : "\x1b[O"));
  }

  write(bytes: Uint8Array): void {
    const mount = this.#ports.mount();
    if (!bytes.byteLength || !mount) return;
    this.#ports.attention.takeForInput();
    mount.input(bytes);
  }

  /**
   * 图片粘贴（ADR-0027）：用户发起的粘贴算有意输入，没有输入权时与按键一样先接管。`signal` 中止（切换窗格、
   * 失焦、后续操作）时取消尚未提交的那次。
   */
  readonly pasteImage = async (image: Blob, bracketed: boolean, signal: AbortSignal) => {
    checkTerminalImageSize(image.size);
    const type = terminalImageTypeSchema.safeParse(image.type);
    if (!type.success) return terminalImagePasteResult("invalid");
    const data = new Uint8Array(await image.arrayBuffer());
    signal.throwIfAborted();
    const target = this.#ports.mount();
    if (!target || this.#ports.paused()) return terminalImagePasteResult("rejected");
    this.#ports.attention.takeForInput();
    const pasteId = target.pasteImage(type.data, bracketed, data);
    const result = await new Promise<PasteResult | "unknown">((resolve) => {
      this.#pastes.set(pasteId, resolve);
      signal.addEventListener(
        "abort",
        () => {
          if (this.#pastes.has(pasteId)) target.cancelPaste(pasteId);
        },
        { once: true },
      );
    });
    // 路径可能已写进终端（SIGO-260）：报结果未知，不重发。
    if (result === "unknown") throw new ImagePasteFailure(terminalImageNotice.unknown);
    return terminalImagePasteResult(result);
  };

  /** Companion 回了一次图片粘贴的结果。 */
  pasted(pasteId: number, result: PasteResult | "unknown"): void {
    this.#pastes.get(pasteId)?.(result);
    this.#pastes.delete(pasteId);
  }

  /** 挂载结束：等结果的粘贴都算没写入。 */
  settlePastes(): void {
    for (const settle of this.#pastes.values()) settle("rejected");
    this.#pastes.clear();
  }
}
