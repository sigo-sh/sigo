import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../../bindings";
import type { NotificationStream } from "./NotificationStream";
import { resetPushTestState, runtime } from "./testing/pushTestKit";

beforeEach(resetPushTestState);

/** DO 的 env 由 wrangler.local 定（推送关着）；换成开着推送的 runtime，数据源仍是真 DO 绑定。 */
async function withStream(
  run: (stream: NotificationStream, fillOwners: ReturnType<typeof vi.fn>) => Promise<void>,
): Promise<void> {
  const stub = env.NOTIFICATION_STREAM.getByName(crypto.randomUUID());
  await runInDurableObject(stub, async (instance) => {
    (instance as unknown as { env: Env }).env = {
      ...runtime,
      NOTIFICATION_STREAM: env.NOTIFICATION_STREAM,
    };
    const fillOwners = vi.spyOn(instance as unknown as { fillOwners: () => unknown }, "fillOwners");
    await run(
      instance as unknown as NotificationStream,
      fillOwners as unknown as ReturnType<typeof vi.fn>,
    );
  });
}

describe("NotificationStream 订阅主人缓存", () => {
  it("alarm 节拍复用已读的订阅主人，不每 30 秒重查 D1", async () => {
    await withStream(async (stream, fillOwners) => {
      await stream.sync();
      await stream.alarm();
      await stream.alarm();
      expect(fillOwners).toHaveBeenCalledTimes(1);
    });
  });

  it("订阅变更的 sync 撞上在途 alarm 节拍，仍会重读一次", async () => {
    await withStream(async (stream, fillOwners) => {
      await stream.sync();
      const tick = stream.alarm();
      await stream.sync();
      await tick;
      expect(fillOwners).toHaveBeenCalledTimes(2);
    });
  });
});
