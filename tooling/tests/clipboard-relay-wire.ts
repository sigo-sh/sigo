import type { Page } from "@playwright/test";
import { TERMINAL_IMAGE_CHUNK_BYTES } from "@sigo/terminals/contract";

type Pause = "first-ack" | "first-two-acks" | "finish" | "final-ack" | "none";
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
  const holds = new Map<string, Hold>();
  const answered = new Set<number>();
  let commands = 0;
  let uploads = 0;
  const sizes: number[] = [];
  let containsPlaintext = false;
  await page.routeWebSocket(/\/v1\/environments\/[^/]+\/browser$/u, (browser) => {
    const relay = browser.connectToServer();
    let responsePrelude = 0;
    let upload = 0;
    let uploadCommands = 0;
    let stage = 0;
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
        (pause === "first-two-acks" && uploadCommands <= 2) ||
        (pause === "final-ack" && uploadCommands === commandCount)
      ) {
        stage++;
        buffered = [];
      }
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
        holds.set(`${upload}:1`, {
          release() {
            finishReleased = true;
            if (!relayClosed) relay.send(message);
          },
          cut,
          settled: () => relayClosed || finishAnswered,
        });
      } else {
        if (uploadCommands === commandCount) finishReleased = true;
        relay.send(message);
      }
    });
    relay.onMessage((message) => {
      // 每条隧道的前两条二进制帧是 Host 问候与响应头。
      if (typeof message !== "string" && responsePrelude < 2) {
        responsePrelude++;
        return browser.send(message);
      }
      if (finishReleased && typeof message !== "string" && message.length > 17) {
        finishAnswered = true;
        answered.add(upload);
      }
      if (!buffered) return browser.send(message);
      // 心跳和结束帧都只有 1 字节类型及 16 字节 GCM 标记。
      // 心跳先到也不算就绪，暂停期间的所有帧都按原顺序释放。
      buffered.push(message);
      const key = `${upload}:${stage}`;
      if (holds.has(key) || typeof message === "string" || message.length <= 17) return;
      const pending = buffered;
      holds.set(key, {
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
    held: (upload = 1, stage = 1) => holds.get(`${upload}:${stage}`),
    answered: (upload = 1) => answered.has(upload),
    commands: () => commands,
    measurements: () => ({ sizes, containsPlaintext, uploads, commands }),
  };
}
