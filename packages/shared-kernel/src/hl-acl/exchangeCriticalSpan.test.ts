// `/exchange` 关键路径 span 的判定（SIG-60）：响应形状按
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
import { HttpRequestError, type IRequestTransport } from "@nktkas/hyperliquid";
import { afterEach, describe, expect, it } from "vitest";

import { recordCriticalSpans } from "@sigla/observability/testing";

import { withExchangeCriticalSpans } from "./exchangeCriticalSpan";

const ORDER = { action: { type: "order", orders: [], grouping: "na" }, nonce: 1, signature: {} };
const APPROVE = { action: { type: "approveAgent", agentAddress: "0x0" }, nonce: 1, signature: {} };

function transportReturning(outcome: () => Promise<unknown>): IRequestTransport<"exchange"> {
  return { isTestnet: true, request: <T>() => outcome() as Promise<T> };
}

let recorder: ReturnType<typeof recordCriticalSpans> | undefined;
afterEach(() => recorder?.uninstall());

async function send(payload: unknown, outcome: () => Promise<unknown>) {
  recorder = recordCriticalSpans();
  const transport = withExchangeCriticalSpans(transportReturning(outcome));
  const result = await transport.request("exchange", payload).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  return { result, spans: recorder.spans };
}

describe("withExchangeCriticalSpans · trade.order.submit", () => {
  it("成功（resting / filled）：status ok、无 tag，响应原样返回", async () => {
    const body = {
      status: "ok",
      response: {
        type: "order",
        data: {
          statuses: [{ resting: { oid: 1 } }, { filled: { oid: 2, totalSz: "1", avgPx: "1" } }],
        },
      },
    };
    const { result, spans } = await send(ORDER, () => Promise.resolve(body));

    expect(result).toEqual({ value: body });
    expect(spans).toEqual([
      { name: "trade.order.submit", op: "trade.order", status: 1, attributes: {} },
    ]);
  });

  it("HL 业务 reject（每条状态都是 error）：不算失败，status ok + outcome=hl_reject", async () => {
    const body = {
      status: "ok",
      response: {
        type: "order",
        data: { statuses: [{ error: "Insufficient margin to place order. asset=0" }] },
      },
    };
    const { spans } = await send(ORDER, () => Promise.resolve(body));

    expect(spans[0]).toMatchObject({ status: 1, attributes: { outcome: "hl_reject" } });
  });

  it("批量单部分被拒：整体不算 reject（有单子挂上了）", async () => {
    const body = {
      status: "ok",
      response: {
        type: "order",
        data: {
          statuses: [
            { error: "Order price cannot be more than 80% away" },
            { resting: { oid: 3 } },
          ],
        },
      },
    };
    const { spans } = await send(ORDER, () => Promise.resolve(body));

    expect(spans[0]).toMatchObject({ status: 1, attributes: {} });
  });

  it("顶层 status=err：HL reject，不算失败", async () => {
    const { spans } = await send(ORDER, () =>
      Promise.resolve({ status: "err", response: "User or API Wallet 0x… does not exist." }),
    );

    expect(spans[0]).toMatchObject({ status: 1, attributes: { outcome: "hl_reject" } });
  });

  it("twapOrder 的 data.status.error：HL reject", async () => {
    const { spans } = await send({ action: { type: "twapOrder" } }, () =>
      Promise.resolve({
        status: "ok",
        response: { type: "twapOrder", data: { status: { error: "Invalid TWAP duration" } } },
      }),
    );

    expect(spans[0]).toMatchObject({
      name: "trade.order.submit",
      status: 1,
      attributes: { outcome: "hl_reject" },
    });
  });

  it.each([
    [
      "5xx",
      () => new HttpRequestError({ response: new Response("bad gateway", { status: 502 }) }),
      "http_5xx",
    ],
    [
      "4xx（429 / 422 都不是业务 reject）",
      () => new HttpRequestError({ response: new Response("Too many", { status: 429 }) }),
      "http_4xx",
    ],
    [
      "2xx 但非 JSON",
      () =>
        new HttpRequestError({
          response: new Response("<html>", { status: 200 }),
          detail: "Invalid JSON response body",
        }),
      "unparseable",
    ],
    [
      "超时",
      () =>
        new HttpRequestError({
          detail: "Request timed out after 10000 ms",
          cause: new DOMException("Signal timed out.", "TimeoutError"),
        }),
      "timeout",
    ],
    [
      "网络错误",
      () => new HttpRequestError({ cause: new TypeError("Failed to fetch") }),
      "network",
    ],
  ])(
    "系统失败 · %s：internal_error + failure_kind，原错误照抛",
    async (_label, makeError, kind) => {
      const error = makeError();
      const { result, spans } = await send(ORDER, () => Promise.reject(error));

      expect(result).toEqual({ error });
      expect(spans[0]).toMatchObject({ status: 2, attributes: { failure_kind: kind } });
    },
  );

  it("响应形状不认识（无 status）：unparseable", async () => {
    const { spans } = await send(ORDER, () => Promise.resolve({ weird: true }));

    expect(spans[0]).toMatchObject({ status: 2, attributes: { failure_kind: "unparseable" } });
  });

  it("用户中止请求：不算失败，outcome=abandoned", async () => {
    const { spans } = await send(ORDER, () =>
      Promise.reject(
        new HttpRequestError({
          detail: "Request aborted",
          cause: new DOMException("aborted", "AbortError"),
        }),
      ),
    );

    expect(spans[0]).toMatchObject({ status: 1, attributes: { outcome: "abandoned" } });
  });
});

describe("withExchangeCriticalSpans · trade.sign.agent_approve", () => {
  it("approveAgent / approveBuilderFee 成功（type=default）：status ok", async () => {
    const ok = () => Promise.resolve({ status: "ok", response: { type: "default" } });
    const first = await send(APPROVE, ok);
    recorder?.uninstall();
    const second = await send({ action: { type: "approveBuilderFee" } }, ok);

    expect([...first.spans, ...second.spans]).toEqual([
      { name: "trade.sign.agent_approve", op: "trade.sign", status: 1, attributes: {} },
      { name: "trade.sign.agent_approve", op: "trade.sign", status: 1, attributes: {} },
    ]);
  });

  it("HL 拒绝（如零资产地址）：不算失败；5xx：失败", async () => {
    const rejected = await send(APPROVE, () =>
      Promise.resolve({ status: "err", response: "Must deposit before performing actions." }),
    );
    recorder?.uninstall();
    const failed = await send(APPROVE, () =>
      Promise.reject(new HttpRequestError({ response: new Response("", { status: 503 }) })),
    );

    expect(rejected.spans[0]).toMatchObject({ status: 1, attributes: { outcome: "hl_reject" } });
    expect(failed.spans[0]).toMatchObject({ status: 2, attributes: { failure_kind: "http_5xx" } });
  });
});

describe("withExchangeCriticalSpans · 非关键路径", () => {
  it("撤单等其余 action 不开 span，原样透传", async () => {
    const { result, spans } = await send({ action: { type: "cancel" } }, () =>
      Promise.resolve({ status: "ok" }),
    );

    expect(result).toEqual({ value: { status: "ok" } });
    expect(spans).toEqual([]);
  });
});
