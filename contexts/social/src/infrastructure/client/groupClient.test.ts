import { afterEach, describe, expect, it, vi } from "vitest";

import { createSocialGroupClient } from "./groupClient";

const ORIGIN = "https://api.test";
const SIGNED = "/api/social/v1/groups/grp_1/media/01M/0?r=ch%2Fu&e=1&s=sig";
const target = {
  groupId: "grp_1",
  messageId: "01M",
  position: 0,
  variant: "thumb" as const,
};

function client(fetchImpl: typeof fetch) {
  return createSocialGroupClient({
    origin: () => `${ORIGIN}/`,
    readAccessToken: async () => "tok",
    fetch: fetchImpl,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("群图片读源（SIGLA-2294）", () => {
  it("原生：有签名直接给签名 URL（无头）；没有签名给会话读 URL + Bearer", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const media = client(fetchImpl).media;
    await expect(media.source({ ...target, signedUrl: SIGNED })).resolves.toEqual({
      uri: `${ORIGIN}${SIGNED}&variant=thumb`,
      headers: {},
    });
    await expect(media.source({ ...target, signedUrl: null })).resolves.toEqual({
      uri: `${ORIGIN}/api/social/v1/groups/grp_1/media/01M/0?variant=thumb`,
      headers: { Authorization: "Bearer tok" },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("web：签名读免会话；签名失效（403）回落带会话的读路径", async () => {
    vi.stubGlobal("document", {});
    const created: Blob[] = [];
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override createObjectURL(blob: Blob) {
          created.push(blob);
          return `blob:${created.length}`;
        }
        static override revokeObjectURL() {}
      },
    );
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }))
      .mockResolvedValueOnce(new Response("{}", { status: 403 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([2]), { status: 200 }));
    const media = client(fetchImpl).media;

    const fresh = await media.source({ ...target, signedUrl: SIGNED });
    expect(fresh.uri).toBe("blob:1");
    expect(fetchImpl.mock.calls[0]).toEqual([`${ORIGIN}${SIGNED}&variant=thumb`]);

    const fallback = await media.source({ ...target, signedUrl: SIGNED });
    expect(fallback.uri).toBe("blob:2");
    expect(fetchImpl.mock.calls[2]).toEqual([
      `${ORIGIN}/api/social/v1/groups/grp_1/media/01M/0?variant=thumb`,
      { headers: { Authorization: "Bearer tok" } },
    ]);
  });
});
