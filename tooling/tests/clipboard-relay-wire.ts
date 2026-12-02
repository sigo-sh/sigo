import type { Page } from "@playwright/test";
import { TERMINAL_IMAGE_CHUNK_BYTES } from "@sigo/terminals/contract";

type Pause = "first-ack" | "finish" | "final-ack" | "none";
type Hold = { release(): void; cut(): Promise<void>; settled?(): boolean };

/** 中继边界只观察二进制帧。凭首块长度区分本次上传和测试环境里其余小请求。 */
export async function inspectWire(
  page: Page,
  pauses: readonly Pause[],
  keepUploadOnBlur: boolean,
  image: Buffer,
) {
  const commandCount = Math.ceil(image.length / TERMINAL_IMAGE_CHUNK_BYTES) + 1;
  const plaintextMarker = image.subarray(3000, 3048).toString("base64");
  const holds = new Map<number, Hold>();
  let commands = 0;
  let uploads = 0;
  const sizes: number[] = [];
  let containsPlaintext = false;
  await page.routeWebSocket(/\/v1\/environments\/[^/]+\/browser$/u, (browser) => {
    const relay = browser.connectToServer();
    let upload = 0;
    let uploadCommands = 0;
    let buffered: (string | Buffer)[] | undefined;
    let closeAfterRelease: (() => Promise<void>) | undefined;
    let relayClosed = false;
    let finishReleased = false;
    let finishAnswered = false;
    relay.onClose((code, reason) => {
      relayClosed = true;
      function forwardClose() {
        return browser.close({ ...(code !== undefined && { code }), ...(reason && { reason }) });
      }
      if (buffered) closeAfterRelease = forwardClose;
      else return forwardClose();
    });
    const cut = async () => {
      await relay.close({ code: 1011, reason: "test disconnect" });
      await browser.close({ code: 1011, reason: "test disconnect" });
    };
    browser.onMessage((message) => {
      if (!upload && typeof message !== "string" && message.length > TERMINAL_IMAGE_CHUNK_BYTES) {
        upload = ++uploads;
        // 保留中继侧连接，以便区分服务端租约取消和浏览器失焦取消。
        if (keepUploadOnBlur) browser.onClose(() => undefined);
      }
      if (!upload) return relay.send(message);
      const pause = pauses[upload - 1];
      commands++;
      uploadCommands++;
      if (
        (pause === "first-ack" && uploadCommands === 1) ||
        (pause === "final-ack" && uploadCommands === commandCount)
      )
        buffered = [];
      if (typeof message === "string") containsPlaintext = true;
      else {
        sizes.push(message.length);
        containsPlaintext ||= [
          plaintextMarker,
          "sigosigosigo",
          '"kind":"begin"',
          '"kind":"finish"',
        ].some((text) => message.includes(text));
      }
      if (pause === "finish" && uploadCommands === commandCount) {
        holds.set(upload, {
          release() {
            finishReleased = true;
            if (!relayClosed) relay.send(message);
          },
          cut,
          settled: () => relayClosed || finishAnswered,
        });
      } else relay.send(message);
    });
    relay.onMessage((message) => {
      if (finishReleased && typeof message !== "string" && message.length > 17)
        finishAnswered = true;
      if (!buffered) return browser.send(message);
      // 心跳和结束帧都只有 1 字节类型及 16 字节 GCM 标记。
      // 心跳先到也不算就绪，暂停期间的所有帧都按原顺序释放。
      buffered.push(message);
      if (holds.has(upload) || typeof message === "string" || message.length <= 17) return;
      const pending = buffered;
      holds.set(upload, {
        release() {
          buffered = undefined;
          for (const frame of pending) browser.send(frame);
          void closeAfterRelease?.();
        },
        cut,
      });
    });
  });
  return {
    held: (upload = 1) => holds.get(upload),
    commands: () => commands,
    measurements: () => ({ sizes, containsPlaintext, uploads, commands }),
  };
}
