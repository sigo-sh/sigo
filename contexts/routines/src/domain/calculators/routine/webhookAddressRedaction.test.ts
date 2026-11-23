import { describe, expect, it } from "vitest";

import {
  redactWebhookAddresses,
  redactWebhookAddressesInMessages,
  WEBHOOK_ADDRESS_PLACEHOLDER,
  WEBHOOK_ADDRESS_REDACTED_METADATA_KEY,
  webhookAddressRedactedOf,
} from "./webhookAddressRedaction";

const USER = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const RAW = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";
const MAC = "ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210-_ZYXWV";
const TOKEN = `${USER}.${RAW}.${MAC}`;

describe("redactWebhookAddresses（ADR-0305 §10）", () => {
  it.each([
    ["mainnet", `https://hooks.sigla.pro/v1/${TOKEN}`, "https://hooks.sigla.pro/v1/"],
    [
      "testnet",
      `https://hooks.testnet.sigla.pro/v1/${TOKEN}`,
      "https://hooks.testnet.sigla.pro/v1/",
    ],
    ["多版本路径", `https://hooks.sigla.pro/v12/${TOKEN}`, "https://hooks.sigla.pro/v12/"],
    ["不带协议头", `hooks.sigla.pro/v3/${TOKEN}`, "hooks.sigla.pro/v3/"],
    ["本地 dev", `http://hooks.localhost:8790/v1/${TOKEN}`, "http://hooks.localhost:8790/v1/"],
  ])("%s：令牌段换成占位，主机名与版本保留", (_label, url, prefix) => {
    const result = redactWebhookAddresses(`我的地址是 ${url} ，帮我建个 Routine`);
    expect(result).toEqual({
      text: `我的地址是 ${prefix}${WEBHOOK_ADDRESS_PLACEHOLDER} ，帮我建个 Routine`,
      redacted: true,
    });
    expect(result.text).not.toContain(RAW);
    expect(result.text).not.toContain(MAC);
  });

  it("一条消息里多个地址都换掉", () => {
    const text = `a https://hooks.sigla.pro/v1/${TOKEN} b https://hooks.testnet.sigla.pro/v2/${TOKEN}`;
    const result = redactWebhookAddresses(text);
    expect(result.redacted).toBe(true);
    expect(result.text.split(WEBHOOK_ADDRESS_PLACEHOLDER)).toHaveLength(3);
    expect(result.text).not.toContain(RAW);
  });

  it.each([
    ["别的主机名", `https://api.sigla.pro/v1/${TOKEN}`],
    ["仿冒主机名", `https://hooks.sigla.pro.evil.com/v1/${TOKEN}`],
    ["前缀拼接的主机名", `https://xhooks.sigla.pro/v1/${TOKEN}`],
    ["没有版本段", `https://hooks.sigla.pro/${TOKEN}`],
    ["v0 不是我方版本", `https://hooks.sigla.pro/v0/${TOKEN}`],
    ["user_id 不是 uuid", `https://hooks.sigla.pro/v1/abc.${RAW}.${MAC}`],
    ["只有主机名", "https://hooks.sigla.pro"],
    ["TradingView 链接", "https://www.tradingview.com/chart/?symbol=BINANCE:BTCUSDT"],
    ["形似秘密的别的串", "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"],
  ])("%s：原样", (_label, text) => {
    expect(redactWebhookAddresses(text)).toEqual({ text, redacted: false });
  });
});

describe("redactWebhookAddressesInMessages：入口的消息数组", () => {
  const url = `https://hooks.sigla.pro/v1/${TOKEN}`;

  it("user 消息的 text part 换掉并打标记；assistant / 别的 part / 别的 metadata 原样", () => {
    const messages = [
      { id: "a1", role: "assistant", parts: [{ type: "text", text: url }] },
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: `地址 ${url}` },
          { type: "file", url },
        ],
        metadata: { attachments: [] },
      },
    ];
    expect(redactWebhookAddressesInMessages(messages)).toEqual([
      messages[0],
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: `地址 https://hooks.sigla.pro/v1/${WEBHOOK_ADDRESS_PLACEHOLDER}` },
          { type: "file", url },
        ],
        metadata: { attachments: [], [WEBHOOK_ADDRESS_REDACTED_METADATA_KEY]: true },
      },
    ]);
  });

  it("客户端自带的标记剥掉；没有地址的消息不打标记", () => {
    const forged = [
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "hi" }],
        metadata: { [WEBHOOK_ADDRESS_REDACTED_METADATA_KEY]: true },
      },
    ];
    const [message] = redactWebhookAddressesInMessages(forged) as Record<string, unknown>[];
    expect(message).toEqual({ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] });
    expect(webhookAddressRedactedOf(message?.["metadata"])).toBe(false);
  });

  it("不是数组原样返回", () => {
    expect(redactWebhookAddressesInMessages(null)).toBeNull();
  });
});
