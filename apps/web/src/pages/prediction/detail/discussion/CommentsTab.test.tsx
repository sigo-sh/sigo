// @vitest-environment jsdom
/**
 * CommentsTab —— 只判**默认档**（R-E4：默认 `Newest` + `All comments`）。
 *
 * 这一条判得动的地方只有这里：`CommentsPanel` 收的是外面给的 `sort`/`audience`（它没有默认），
 * 而 e2e 只认得出「面渲出来了」。默认档一旦漂成 `most-liked`，首屏顺序整个换掉且**没有任何红灯**。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  predictionRuntimeSlot,
  type CommentStreamRef,
  type OutcomeTokenIndex,
} from "@sigla/prediction";
import { createTestPredictionRuntime } from "@sigla/prediction/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ApiConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { CommentsTab } from "./CommentsTab";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

let restoreFetch: (() => void) | undefined;

afterEach(() => {
  cleanup();
  restoreFetch?.();
});

describe("CommentsTab", () => {
  it("默认档 = Newest + All comments，且 stream 原样喂给 hook", async () => {
    const stream: CommentStreamRef = { kind: "series", id: "10684" };
    const tokenIndex: OutcomeTokenIndex = new Map();
    const prediction = createTestPredictionRuntime({
      routes: { "GET /api/prediction/v1/comments": { comments: [], rootCount: 0, hasMore: false } },
    });
    restoreFetch = prediction.installFetch();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui: ReactNode = (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(predictionRuntimeSlot, prediction.runtime),
            // jsdom 下 BFF 相对 URL 构不出 Request：fake 平台运行时给一个绝对 origin。
            bindRuntime(
              platformRuntimeSlot,
              createTestPlatformRuntime({ api: new ApiConfig("https://api.test") }),
            ),
          ]}
        >
          <I18nProvider i18n={i18n}>
            <CommentsTab stream={stream} tokenIndex={tokenIndex} />
          </I18nProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
    render(ui);

    // 真 `useComments` 打出的首个请求就是默认档（hook 入参经查询串原样落地）。
    await waitFor(() => expect(prediction.calls).toHaveLength(1));
    const [request] = prediction.calls;
    expect(Object.fromEntries(request?.query ?? [])).toMatchObject({
      stream: "series",
      id: "10684",
      sort: "newest",
      audience: "all",
    });
  });
});
