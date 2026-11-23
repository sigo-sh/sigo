// 云电脑产物（SIGLA-2203，ADR-0257 §8）：聊天 Run 调 `computer__export_artifact` 的全链——BotOwner 经 RPC 调所有者的
// BotComputer DO，字节进 R2（键 `artifacts/<owner>/<id>`），卡片挂在线程消息上；下载接口鉴权同线程、字节从 R2 直回（不经容器，
// 待机也能下）；类型清单 / 大小 / 每 Run 个数超限回 `artifact_rejected`；删 bot 连带删 R2 对象。

import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  call,
  chat,
  computerMachine,
  computerState,
  createBot,
  fileParts,
  latestRun,
  ORIGIN,
  registerComputerHooks,
  scriptComputer,
  tool,
  type ComputerTestOwner,
} from "../tests/testing/computerHarness";

export const ARTIFACT_OWNER: ComputerTestOwner = {
  token: "w".repeat(43),
  userId: "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3",
};

registerComputerHooks(ARTIFACT_OWNER);

const exportArtifact = (input: Record<string, unknown>) => tool("computer__export_artifact", input);

const artifactKey = (artifactId: string) => `artifacts/${ARTIFACT_OWNER.userId}/${artifactId}`;

type ArtifactOutput = {
  readonly artifactId: string;
  readonly cards: readonly {
    readonly kind: string;
    readonly artifactId: string;
    readonly name: string;
    readonly fileName: string;
    readonly mime: string;
    readonly sizeBytes: number;
    readonly preview: boolean;
    readonly executionTarget: { readonly kind: string };
  }[];
};

async function artifactOutput(thread: Record<string, unknown>[]): Promise<ArtifactOutput> {
  const [part] = fileParts(thread, "computer__export_artifact");
  expect(part).toMatchObject({ state: "output-available" });
  const output = part!["output"] as ArtifactOutput;
  expect(output.cards).toHaveLength(1);
  return output;
}

describe("computer__export_artifact · 导出与下载", () => {
  it("图片：卡片带展示字段，字节进 R2，下载接口回 attachment + 正确 mime；机器停着也能下", async () => {
    const botId = await createBot();
    await scriptComputer({
      fileContents: { [`/workspace/${botId}/funding.png`]: "PNGDATA" },
    });

    const { thread } = await chat(botId, exportArtifact({ path: "funding.png", title: "Funding" }));
    const output = await artifactOutput(thread);
    const [card] = output.cards;
    expect(card).toEqual({
      kind: "computer.artifact",
      artifactId: output.artifactId,
      name: "Funding",
      fileName: "funding.png",
      mime: "image/png",
      sizeBytes: 7,
      preview: true,
      executionTarget: { kind: "computer" },
    });

    const object = await env.COMPUTER_WORKSPACE.get(artifactKey(card!.artifactId));
    expect(object).not.toBeNull();
    expect(new TextDecoder().decode(await object!.arrayBuffer())).toBe("PNGDATA");

    // 模拟平台停掉实例（待机 / 意外停机）：产物不依赖电脑，下载照样成功。
    const stopped = await computerMachine().fetch(
      `http://computer-machine.test/control/${ARTIFACT_OWNER.userId}/stop`,
      { method: "POST" },
    );
    expect(stopped.status).toBe(204);
    expect((await computerState()).running).toBe(false);

    const response = await call(`/bots/${botId}/artifacts/${card!.artifactId}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe("PNGDATA");
  });

  it("svg：导出时栅格化为 png（文件名换扩展名、mime image/png）", async () => {
    const botId = await createBot();
    await scriptComputer({
      fileContents: { [`/workspace/${botId}/chart.svg`]: "<svg>funding</svg>" },
    });
    const { thread } = await chat(botId, exportArtifact({ path: "chart.svg" }));
    const output = await artifactOutput(thread);
    expect(output.cards[0]).toMatchObject({
      name: "chart.png",
      fileName: "chart.png",
      mime: "image/png",
      preview: true,
    });
    const object = await env.COMPUTER_WORKSPACE.get(artifactKey(output.artifactId));
    expect(new TextDecoder().decode(await object!.arrayBuffer())).toBe(
      `PNG\u0000<svg>funding</svg>`,
    );
  });

  it("html：只下载（preview=false），下载接口也按 attachment 回", async () => {
    const botId = await createBot();
    await scriptComputer({
      fileContents: { [`/workspace/${botId}/report.html`]: "<h1>report</h1>" },
    });
    const { thread } = await chat(botId, exportArtifact({ path: "report.html" }));
    const output = await artifactOutput(thread);
    expect(output.cards[0]).toMatchObject({
      mime: "text/html",
      preview: false,
      fileName: "report.html",
    });
    const response = await call(`/bots/${botId}/artifacts/${output.artifactId}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("attachment");
  });

  it("清单外的类型：artifact_rejected、不唤醒机器、R2 里没有对象", async () => {
    const botId = await createBot();
    const { thread, reply } = await chat(botId, exportArtifact({ path: "data.zip" }));
    const [part] = fileParts(thread, "computer__export_artifact");
    const output = part!["output"] as { error: string };
    expect(output.error).toBe("artifact_rejected");
    expect(reply).not.toBe("");
    expect((await computerState()).boots).toBe(0);
    expect((await latestRunToolCalls(botId))[0]).toMatchObject({
      tool: "computer__export_artifact",
      ok: false,
      errorCode: "artifact_rejected",
    });
  });

  it("超过单文件上限（KV 调小到 1 MB）：artifact_rejected、不写 R2", async () => {
    const botId = await createBot();
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, artifactMaxMb: 1 }));
    const big = "a".repeat(1024 * 1024 + 1);
    await scriptComputer({ fileContents: { [`/workspace/${botId}/big.csv`]: big } });
    const { thread } = await chat(botId, exportArtifact({ path: "big.csv" }));
    const [part] = fileParts(thread, "computer__export_artifact");
    expect((part!["output"] as { error: string }).error).toBe("artifact_rejected");
    const list = await env.COMPUTER_WORKSPACE.list({ prefix: "artifacts/" });
    expect(list.objects).toEqual([]);
  });

  it("每 Run 个数上限（KV 调到 1）：第二个 artifact_rejected，只留一个对象", async () => {
    const botId = await createBot();
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, artifactsPerRun: 1 }));
    await scriptComputer({
      fileContents: {
        [`/workspace/${botId}/one.csv`]: "a,b\n1,2\n",
        [`/workspace/${botId}/two.csv`]: "c,d\n3,4\n",
      },
    });
    const { thread } = await chat(
      botId,
      [exportArtifact({ path: "one.csv" }), exportArtifact({ path: "two.csv" })].join(" "),
    );
    const parts = fileParts(thread, "computer__export_artifact");
    expect(parts).toHaveLength(2);
    const first = parts[0]!["output"] as ArtifactOutput;
    const second = parts[1]!["output"] as { error: string; message: string };
    expect(first.cards).toHaveLength(1);
    expect(second.error).toBe("artifact_rejected");
    expect(second.message).toContain("1");
    const list = await env.COMPUTER_WORKSPACE.list({ prefix: "artifacts/" });
    expect(list.objects.map((object) => object.key)).toEqual([artifactKey(first.artifactId)]);
  });

  it("鉴权：会话失效 401；产物不属于该 bot → 404", async () => {
    const botId = await createBot();
    const otherBotId = await createBot();
    await scriptComputer({
      fileContents: { [`/workspace/${botId}/data.csv`]: "a,b\n" },
    });
    const { thread } = await chat(botId, exportArtifact({ path: "data.csv" }));
    const output = await artifactOutput(thread);
    expect(await env.COMPUTER_WORKSPACE.get(artifactKey(output.artifactId))).not.toBeNull();

    // 没带 Bearer：会话门 401（产物接口与线程同一把会话）。
    const noSession = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/bots/${botId}/artifacts/${output.artifactId}`),
    );
    expect(noSession.status).toBe(401);
    const wrongBot = await call(`/bots/${otherBotId}/artifacts/${output.artifactId}`);
    expect(wrongBot.status).toBe(404);
  });

  it("删 bot：行随线程删，R2 对象一并删，下载回 404", async () => {
    const botId = await createBot();
    await scriptComputer({
      fileContents: { [`/workspace/${botId}/data.json`]: '{"a":1}' },
    });
    const { thread } = await chat(botId, exportArtifact({ path: "data.json" }));
    const output = await artifactOutput(thread);
    const key = artifactKey(output.artifactId);
    expect(await env.COMPUTER_WORKSPACE.get(key)).not.toBeNull();

    const deleted = await call(`/bots/${botId}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect(await env.COMPUTER_WORKSPACE.get(key)).toBeNull();
    expect((await call(`/bots/${botId}/artifacts/${output.artifactId}`)).status).toBe(404);
  });
});

/** 本 Run 的 tool 明细。 */
async function latestRunToolCalls(botId: string) {
  return (await latestRun(botId)).calls;
}
