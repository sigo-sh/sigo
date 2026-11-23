import { describe, expect, it } from "vitest";

import {
  attachmentsOfMetadata,
  describeAttachmentsForModel,
  MAX_CHAT_ATTACHMENTS,
  parseChatAttachments,
} from "./chatAttachment";

describe("parseChatAttachments", () => {
  it("缺省 = 没有附件", () => {
    expect(parseChatAttachments(undefined)).toEqual([]);
  });

  it("三种合法形状原样通过", () => {
    const input = [
      { kind: "coin", coin: "BTC" },
      { kind: "position", coin: "xyz:AAPL" },
      { kind: "order", coin: "@107", oid: 123456789 },
    ];
    expect(parseChatAttachments(input)).toEqual(input);
  });

  it("交易员地址卡（SIGLA-2090 / SIGLA-2108）：address + 可选 userId，address 归一小写", () => {
    const address = "0x00000000000000000000000000000000000000AA";
    // 带 userId（Sigla 用户的交易员页）：userId 只用于壳回查展示资料
    expect(parseChatAttachments([{ kind: "trader", address, userId: "u_123" }])).toEqual([
      { kind: "trader", address: address.toLowerCase(), userId: "u_123" },
    ]);
    // 不带 userId（匿名地址）：只有地址也能附加
    expect(parseChatAttachments([{ kind: "trader", address }])).toEqual([
      { kind: "trader", address: address.toLowerCase() },
    ]);
  });

  it.each([
    ["trader 地址非法", [{ kind: "trader", address: "0x1", userId: "u1" }]],
    ["trader 地址非法（不带 userId）", [{ kind: "trader", address: "0x1" }]],
    [
      "trader 带展示名（昵称是用户可控文本，不进附件）",
      [{ kind: "trader", address: "0x" + "a".repeat(40), userId: "u1", username: "bob" }],
    ],
    ["trader userId 非法", [{ kind: "trader", address: "0x" + "a".repeat(40), userId: "a b;" }]],
    ["多出数字字段", [{ kind: "position", coin: "BTC", size: "1.5" }]],
    ["order 缺 oid", [{ kind: "order", coin: "BTC" }]],
    ["oid 非整数", [{ kind: "order", coin: "BTC", oid: 1.5 }]],
    ["oid 为字符串", [{ kind: "order", coin: "BTC", oid: "12" }]],
    ["oid 非正", [{ kind: "order", coin: "BTC", oid: 0 }]],
    ["coin 格式非法", [{ kind: "coin", coin: "BTC; drop" }]],
    ["coin 过长", [{ kind: "coin", coin: "A".repeat(33) }]],
    ["未知 kind", [{ kind: "price", coin: "BTC" }]],
    ["不是数组", { kind: "coin", coin: "BTC" }],
    [
      "超数量",
      Array.from({ length: MAX_CHAT_ATTACHMENTS + 1 }, () => ({ kind: "coin", coin: "BTC" })),
    ],
  ])("拒绝：%s", (_name, input) => {
    expect(parseChatAttachments(input)).toBeNull();
  });
});

describe("describeAttachmentsForModel", () => {
  it("没有附件 → null；有附件只含 ID", () => {
    expect(describeAttachmentsForModel([])).toBeNull();
    const text = describeAttachmentsForModel([{ kind: "order", coin: "ETH", oid: 42 }]);
    expect(text).toContain("ETH, oid 42");
    expect(text).not.toMatch(/\d+\.\d+/);
    // 挂在带附件的那条消息后面（SIGLA-2013）：指向「这条消息」，并保留现读要求
    expect(text).toContain("this message");
    expect(text).toContain("Read current data with your research tools");
  });

  it("交易员地址卡：给出地址并点名 hl__get_trader，不带昵称", () => {
    const address = "0x" + "a".repeat(40);
    for (const userId of ["u1", undefined]) {
      const text = describeAttachmentsForModel([
        { kind: "trader", address, ...(userId === undefined ? {} : { userId }) },
      ]);
      expect(text).toContain(address);
      expect(text).toContain("hl__get_trader");
      expect(text).not.toContain("u1");
    }
  });
});

describe("attachmentsOfMetadata", () => {
  it("读回校验过的 metadata；坏形状当没有", () => {
    expect(attachmentsOfMetadata({ attachments: [{ kind: "coin", coin: "BTC" }] })).toEqual([
      { kind: "coin", coin: "BTC" },
    ]);
    expect(attachmentsOfMetadata({ attachments: "x" })).toEqual([]);
    expect(attachmentsOfMetadata(undefined)).toEqual([]);
  });
});
