import { isRecord } from "./snapshot-schema";

export interface PlaywrightJsonRun {
  specId: string;
  title: string;
  file: string;
  projectName: string;
  annotations: unknown;
  results: Array<Record<string, unknown>>;
}

function collectSpecs(suites: unknown[]): Array<Record<string, unknown>> {
  return suites.flatMap((suite) => {
    if (!isRecord(suite)) throw new Error("Playwright JSON suite 无效");
    const ownSpecs = Array.isArray(suite["specs"]) ? suite["specs"].filter(isRecord) : [];
    const childSpecs = Array.isArray(suite["suites"]) ? collectSpecs(suite["suites"]) : [];
    return [...ownSpecs, ...childSpecs];
  });
}

export function readPlaywrightJsonRuns(input: unknown): {
  startTime: string;
  runs: PlaywrightJsonRun[];
} {
  if (!isRecord(input) || !Array.isArray(input["suites"]) || !isRecord(input["stats"])) {
    throw new Error("Playwright JSON 缺少 suites 或 stats");
  }
  const startTime = input["stats"]["startTime"];
  if (typeof startTime !== "string") throw new Error("Playwright JSON 缺少 startTime");

  const runs = collectSpecs(input["suites"]).flatMap((spec) => {
    if (
      typeof spec["id"] !== "string" ||
      typeof spec["title"] !== "string" ||
      typeof spec["file"] !== "string" ||
      !Array.isArray(spec["tests"])
    ) {
      throw new Error("Playwright JSON spec 无效");
    }
    const specTitle = spec["title"];
    return spec["tests"].map((test) => {
      if (
        !isRecord(test) ||
        typeof test["projectName"] !== "string" ||
        !Array.isArray(test["results"]) ||
        !test["results"].every(isRecord)
      ) {
        throw new Error(`Playwright JSON test 无效：${specTitle}`);
      }
      return {
        specId: spec["id"] as string,
        title: spec["title"] as string,
        file: spec["file"] as string,
        projectName: test["projectName"],
        annotations: test["annotations"],
        results: test["results"],
      };
    });
  });
  return { startTime, runs };
}
