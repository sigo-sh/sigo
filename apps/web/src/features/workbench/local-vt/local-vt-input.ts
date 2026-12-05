// Input layer for a local terminal pane (main thread, ADR-0028): keys are encoded with the main-thread libghostty encoder
// using the current mode in SAB, then written directly to the data channel; when lacking input ownership, take control first
// and queue subsequent bytes in the channel worker after the ack (ADR-0016 revision).
// Mouse reporting is encoded only when this client holds control (SIGO-288); image paste is handed off whole to the data channel,
// and Companion writes the path by generation after saving to disk (ADR-0027).
import type { TerminalInput } from "@sigo/terminal-view";
import {
  checkTerminalImageSize,
  ImagePasteFailure,
  terminalImageNotice,
  terminalImagePasteResult,
} from "@sigo/terminals/client";
import { terminalImageTypeSchema, type PasteResult } from "@sigo/terminals/contract";
import type { Dispatch, SetStateAction } from "react";

import { isDevHudEnabled, latencyTracer } from "../../dev-hud/dev-hud-runtime.ts";
import type { ViewerConnection } from "../terminal-session-types.ts";
import type { LocalChannel, LocalMount } from "./local-channel.ts";
import type { LocalVtAttention } from "./local-vt-attention.ts";
import type { ScreenModel } from "./screen-model.ts";

/** Legacy edit keys (when kitty keyboard protocol is off, Option/Ctrl edit combos emit these bytes). */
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
  /** Element the terminal view is mounted on: only key releases pass through while hidden (inert / hidden). */
  readonly element: HTMLElement;
  readonly channel: LocalChannel;
  readonly viewer: ViewerConnection;
  readonly attention: LocalVtAttention;
  readonly mount: () => LocalMount | undefined;
  readonly model: () => ScreenModel | undefined;
  readonly setError: Dispatch<SetStateAction<string>>;
  /** Backing core or machine target disconnected (SIGO-257/259): block all input except key releases and skip takeover. */
  readonly paused: () => boolean;
  readonly local: boolean;
}

export class LocalVtInput {
  readonly #ports: InputPorts;
  /** Pending image pastes awaiting result from Companion. */
  readonly #pastes = new Map<number, (result: PasteResult | "unknown") => void>();

  constructor(ports: InputPorts) {
    this.#ports = ports;
  }

  /** Input delivered from the terminal view. */
  readonly input = (input: TerminalInput): void => {
    const model = this.#ports.model();
    const { kind, key } = input;
    // Once the pane is hidden (switched to another tab), only key releases pass through so pressed keys still deliver a release to the original terminal.
    if (
      !model ||
      (key?.action !== "release" &&
        (this.#ports.paused() || this.#ports.element.closest("[inert], [hidden]")))
    )
      return;
    if (kind === "mouse") return this.#mouse(input, model);
    const { attention } = this.#ports;
    if (kind === "wheel" && !attention.ownsInput()) return;
    // Subsequent key presses, text, or pastes take priority: cancel any unsubmitted image paste (ADR-0027). Releases excluded (paste shortcut release follows paste).
    if ((kind === "key" && key?.action !== "release") || kind === "text" || kind === "paste")
      this.#ports.viewer.cancelClipboard?.();
    if (key) return this.#key(key, model, input.at);
    // Pasted text (already bracketed per DEC 2004) and IME-committed text: write raw UTF-8.
    this.write(encoder.encode(input.data));
  };

  /** Pointer-derived input is not intentional input (GLOSSARY "takeover"): send only when holding control, encoded with the program's current reporting mode. */
  #mouse({ mouse }: TerminalInput, model: ScreenModel) {
    if (!mouse || !this.#ports.attention.ownsInput()) return;
    const bytes = this.#ports.channel.mouse.encode(mouse, model.mouseModes());
    if (bytes.byteLength) this.#ports.mount()?.input(bytes);
  }

  #key(key: NonNullable<TerminalInput["key"]>, model: ScreenModel, at?: number) {
    const { attention, channel } = this.#ports;
    // Without input ownership, key releases and repeats are not new intentional input: do not take control or send (repeats of an old key must not steal control back after another client took over).
    // While our own takeover is still awaiting ack, queue as usual: press is already queued after the ack, so release must follow.
    if (key.action !== "press" && !attention.ownsInput() && !attention.taking) return;
    const modes = model.keyModes();
    const legacy =
      key.legacyEdit && modes.kittyFlags === 0 && key.action !== "release"
        ? LEGACY_EDIT_BYTES[key.legacyEdit]
        : undefined;
    this.write(
      legacy ? encoder.encode(legacy) : channel.keys.encode(key, modes),
      key.action === "release" ? undefined : at,
    );
  }

  /** Focus change: notify the local channel first to boost parse priority (SIGO-323); report focus sequence if DEC 1004 is enabled and we hold control. */
  focus(focused: boolean, model: ScreenModel): void {
    if (focused) this.#ports.mount()?.focus();
    if (this.#ports.attention.ownsInput() && model.getMode(1004))
      this.write(encoder.encode(focused ? "\x1b[I" : "\x1b[O"));
  }

  write(bytes: Uint8Array, at?: number): void {
    const mount = this.#ports.mount();
    if (!bytes.byteLength || !mount) return;
    this.#ports.attention.takeForInput();
    const trace =
      at !== undefined && isDevHudEnabled()
        ? latencyTracer().begin(mount, at, this.#ports.local)
        : undefined;
    mount.input(bytes, trace === undefined ? undefined : { id: trace, local: this.#ports.local });
  }

  /**
   * Image paste (ADR-0027): user-initiated paste counts as intentional input and takes control first just like keys.
   * Cancels any unsubmitted paste when `signal` aborts (pane switch, blur, or subsequent action).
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
    // Path may already be written to the terminal (SIGO-260): report unknown outcome and do not resend.
    if (result === "unknown") throw new ImagePasteFailure(terminalImageNotice.unknown);
    return terminalImagePasteResult(result);
  };

  /** Companion returned a result for an image paste. */
  pasted(pasteId: number, result: PasteResult | "unknown"): void {
    this.#pastes.get(pasteId)?.(result);
    this.#pastes.delete(pasteId);
  }

  /** Mount ended: treat any pending pastes as not written. */
  settlePastes(): void {
    for (const settle of this.#pastes.values()) settle("rejected");
    this.#pastes.clear();
  }
}
