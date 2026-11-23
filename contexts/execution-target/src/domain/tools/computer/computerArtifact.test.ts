import { describe, expect, it } from "vitest";

import { createToolRegistry } from "@sigla/agent-tooling";

import { EXECUTION_TARGET_REGISTRY_OPTIONS } from "../../../testing/registryOptions";
import {
  buildExportArtifactResult,
  COMPUTER_ARTIFACT_EXTENSIONS,
  COMPUTER_EXPORT_ARTIFACT_TOOL,
  computerArtifactFileName,
  computerArtifactKey,
  computerArtifactTypeOf,
  computerExportArtifactDescription,
  ComputerExportArtifactInputSchema,
  resolveArtifactPath,
} from "./computerArtifact";
import { COMPUTER_TOOL_PACK } from "./computerToolPack";

describe("computerArtifactTypeOf（ADR-0257 §8 类型清单）", () => {
  it("图片内联预览；svg 先栅格化", () => {
    for (const extension of ["png", "jpg", "jpeg", "webp", "gif"]) {
      expect(computerArtifactTypeOf(`chart.${extension}`)).toMatchObject({
        preview: true,
        rasterize: false,
      });
    }
    expect(computerArtifactTypeOf("chart.svg")).toEqual({
      mime: "image/png",
      preview: true,
      rasterize: true,
    });
  });

  it("报表类只给下载（mime 逐个对）", () => {
    expect(computerArtifactTypeOf("a.csv")?.mime).toBe("text/csv");
    expect(computerArtifactTypeOf("a.json")?.mime).toBe("application/json");
    expect(computerArtifactTypeOf("a.md")?.mime).toBe("text/markdown");
    expect(computerArtifactTypeOf("a.txt")?.mime).toBe("text/plain");
    expect(computerArtifactTypeOf("a.pdf")?.mime).toBe("application/pdf");
    expect(computerArtifactTypeOf("a.xlsx")?.mime).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    for (const name of ["a.csv", "a.json", "a.md", "a.txt", "a.pdf", "a.xlsx"]) {
      expect(computerArtifactTypeOf(name)?.preview).toBe(false);
    }
  });

  it("html / htm 只下载、不预览（永不内联渲染）", () => {
    expect(computerArtifactTypeOf("report.html")).toEqual({
      mime: "text/html",
      preview: false,
      rasterize: false,
    });
    expect(computerArtifactTypeOf("report.htm")?.mime).toBe("text/html");
  });

  it("大小写不敏感；清单外 / 没有扩展名 → null（调用方回 artifact_rejected）", () => {
    expect(computerArtifactTypeOf("/workspace/CHART.PNG")?.mime).toBe("image/png");
    expect(computerArtifactTypeOf("data.zip")).toBeNull();
    expect(computerArtifactTypeOf("README")).toBeNull();
    expect(computerArtifactTypeOf("dir.v2/data")).toBeNull();
    expect(COMPUTER_ARTIFACT_EXTENSIONS).not.toContain("zip");
  });
});

describe("computerArtifactFileName", () => {
  it("原名；svg 栅格化后换成 .png", () => {
    const png = computerArtifactTypeOf("chart.png")!;
    expect(computerArtifactFileName("/workspace/bot/plots/chart.png", png)).toBe("chart.png");
    const svg = computerArtifactTypeOf("chart.svg")!;
    expect(computerArtifactFileName("/workspace/bot/chart.SVG", svg)).toBe("chart.png");
  });
});

describe("computerArtifactKey", () => {
  it("artifacts/<owner>/<id>：写 / 读 / 删同一推导", () => {
    expect(computerArtifactKey("u-1", "a-2")).toBe("artifacts/u-1/a-2");
  });
});

describe("ComputerExportArtifactInputSchema / description", () => {
  it("path 必填、title 可选；多余键拒掉", () => {
    expect(ComputerExportArtifactInputSchema.safeParse({ path: "a.csv" }).success).toBe(true);
    expect(
      ComputerExportArtifactInputSchema.safeParse({ path: "a.csv", title: "Report" }).success,
    ).toBe(true);
    expect(ComputerExportArtifactInputSchema.safeParse({}).success).toBe(false);
    expect(ComputerExportArtifactInputSchema.safeParse({ path: "" }).success).toBe(false);
    expect(ComputerExportArtifactInputSchema.safeParse({ path: "a.csv", extra: 1 }).success).toBe(
      false,
    );
  });

  it("description 写明类型清单、25 MB / 每轮 10 个、html 只下载", () => {
    const description = computerExportArtifactDescription();
    expect(description).toContain("svg is converted to png");
    expect(description).toContain("html");
    expect(description).toContain("download-only");
    expect(description).toContain("25 MB");
    expect(description).toContain("10 files per reply");
  });
});

describe("resolveArtifactPath", () => {
  it("相对路径落 bot 目录；越出 /workspace 回 null", () => {
    expect(resolveArtifactPath("notes/a.csv", "bot-1")).toBe("/workspace/bot-1/notes/a.csv");
    expect(resolveArtifactPath("/workspace/bot-1/a.csv", "bot-1")).toBe("/workspace/bot-1/a.csv");
    expect(resolveArtifactPath("../../etc/a.csv", "bot-1")).toBeNull();
  });
});

describe("buildExportArtifactResult", () => {
  const now = new Date("2026-11-09T00:00:00.000Z");

  it("成功：一张 computer.artifact 卡（artifactId 与卡一致），带 asOf", () => {
    const result = buildExportArtifactResult(
      {
        kind: "exported",
        artifactId: "art-1",
        name: "Funding",
        fileName: "funding.png",
        mime: "image/png",
        sizeBytes: 7,
        preview: true,
      },
      { now },
    );
    expect(result).toEqual({
      asOf: "2026-11-09T00:00:00.000Z",
      artifactId: "art-1",
      cards: [
        {
          kind: "computer.artifact",
          artifactId: "art-1",
          name: "Funding",
          fileName: "funding.png",
          mime: "image/png",
          sizeBytes: 7,
          preview: true,
          executionTarget: { kind: "computer" },
        },
      ],
    });
  });

  it("失败：封闭错误码 + 可选的 environment，不出卡", () => {
    const result = buildExportArtifactResult(
      {
        kind: "failed",
        code: "artifact_rejected",
        environment: { rebuilt: true, reason: "image_changed" },
      },
      { now },
    );
    expect(result).toMatchObject({
      error: "artifact_rejected",
      environment: { rebuilt: true, reason: "image_changed" },
    });
    expect("cards" in result).toBe(false);
  });
});

describe("computer 包 · export_artifact 事实表（SIGLA-2203）", () => {
  it("unattended（不建审批、report），只给 user、恒污染，出 computer.artifact 卡", () => {
    const registry = createToolRegistry([COMPUTER_TOOL_PACK], EXECUTION_TARGET_REGISTRY_OPTIONS);
    expect(registry.mustContract(COMPUTER_EXPORT_ARTIFACT_TOOL).facts).toMatchObject({
      layer: "execution",
      effect: "unattended",
      exposure: "deferred",
      sources: ["user"],
      taintSource: { kind: "computer" },
      cardKinds: ["computer.artifact"],
    });
    expect(registry.recovery(COMPUTER_EXPORT_ARTIFACT_TOOL)).toBe("report");
    expect(registry.approvalKind(COMPUTER_EXPORT_ARTIFACT_TOOL)).toBeNull();
  });
});
