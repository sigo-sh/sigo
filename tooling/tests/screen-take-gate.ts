import type { Page } from "@playwright/test";

declare global {
  interface Window {
    screenTakeGate?: { hold(): void; held(): number; release(): void };
  }
}

/** Defer delivering the take-control reply from the Worker to the page while the real Relay still arbitrates normally. */
export async function installScreenTakeGate(page: Page) {
  await page.addInitScript(() => {
    let holding = false;
    const replies: (() => void)[] = [];
    const NativeWorker = Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener(
          "message",
          (event) => {
            if (!holding || !event.isTrusted || event.data?.kind !== "screen-take") return;
            event.stopImmediatePropagation();
            replies.push(() =>
              this.dispatchEvent(new MessageEvent("message", { data: event.data })),
            );
          },
          { capture: true },
        );
      }
    };
    window.screenTakeGate = {
      hold() {
        holding = true;
      },
      held: () => replies.length,
      release() {
        holding = false;
        for (const deliver of replies.splice(0)) deliver();
      },
    };
  });
  return {
    hold: () => page.evaluate(() => window.screenTakeGate!.hold()),
    held: () => page.evaluate(() => window.screenTakeGate!.held()),
    release: () => page.evaluate(() => window.screenTakeGate!.release()),
  };
}
