import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { decodeTokenAnnotationLinks, requestTokenAnnotation } from "./spotTokenAnnotationDto";

describe("decodeTokenAnnotationLinks —— description 的 k:v|k:v 解析", () => {
  it("解出 d/x/t/w 四键，只取 x/t/w 为外链，d 不进输出", () => {
    expect(
      decodeTokenAnnotationLinks(
        "d:Some project|x:https://x.com/foo|t:https://t.me/foo|w:https://foo.xyz",
      ),
    ).toEqual({ x: "https://x.com/foo", telegram: "https://t.me/foo", website: "https://foo.xyz" });
  });

  it("空串 → undefined", () => {
    expect(decodeTokenAnnotationLinks("")).toBeUndefined();
  });

  it("非 http(s) scheme（javascript:）被丢弃，不污染结果", () => {
    expect(decodeTokenAnnotationLinks("x:javascript:alert(1)")).toBeUndefined();
  });

  it("只有 description 没有外链键 → undefined", () => {
    expect(decodeTokenAnnotationLinks("d:Some project")).toBeUndefined();
  });

  it("单键缺分隔符的分段整段丢弃，其余键正常解析", () => {
    expect(decodeTokenAnnotationLinks("garbage|x:https://x.com/foo")).toEqual({
      x: "https://x.com/foo",
    });
  });
});

describe("requestTokenAnnotation —— 未文档化 info 请求，运行期防御解析", () => {
  it("response 为 null → null", async () => {
    const request = vi.fn().mockResolvedValue(null);
    const client = { config_: { transport: { request } } } as unknown as InfoClient;

    expect(await requestTokenAnnotation(client, 1129)).toBeNull();
    expect(request).toHaveBeenCalledWith(
      "info",
      { type: "tokenAnnotation", token: 1129 },
      undefined,
    );
  });

  it("response 形状不对（缺 description）→ null，不抛错", async () => {
    const request = vi.fn().mockResolvedValue({ category: "meme" });
    const client = { config_: { transport: { request } } } as unknown as InfoClient;

    expect(await requestTokenAnnotation(client, 1)).toBeNull();
  });

  it("response 形状正确 → 原样返回", async () => {
    const payload = { category: "meme", description: "x:https://x.com/foo" };
    const request = vi.fn().mockResolvedValue(payload);
    const client = { config_: { transport: { request } } } as unknown as InfoClient;

    expect(await requestTokenAnnotation(client, 1)).toEqual(payload);
  });
});
