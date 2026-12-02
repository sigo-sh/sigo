import assert from "node:assert/strict";

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

/** @typedef {{workers: number, retries: number, flaky: string[]}} PlaywrightSummary */

/** 只保留收票需要的字段。错误堆栈、附件和运行环境留在测试日志。 */
export function summarizePlaywright(report) {
  const { config, suites, stats } = report ?? {};
  const workers = config?.metadata?.actualWorkers ?? config?.workers;
  assert.ok(isCount(workers), "Playwright 报告缺少有效的 worker 数");
  assert.ok(
    Array.isArray(config?.projects) &&
      config.projects.every((project) => isCount(project?.retries)),
    "Playwright 报告缺少有效的项目重试次数",
  );
  assert.ok(Array.isArray(suites) && isCount(stats?.flaky), "Playwright 报告缺少套件或重试统计");

  const flaky = [];
  function visit(suite, parents) {
    const { title, specs = [], suites: children = [] } = suite ?? {};
    assert.ok(
      typeof title === "string" && Array.isArray(specs) && Array.isArray(children),
      "Playwright 套件格式无效",
    );
    const ancestry = [...parents, title];
    for (const spec of specs) {
      assert.ok(
        typeof spec?.title === "string" && Array.isArray(spec?.tests),
        "Playwright 用例格式无效",
      );
      for (const test of spec.tests) {
        if (test?.status !== "flaky") continue;
        assert.equal(typeof test.projectName, "string", "Playwright 用例缺少项目名");
        flaky.push([test.projectName, ...ancestry, spec.title].filter(Boolean).join(" › "));
      }
    }
    for (const child of children) visit(child, ancestry);
  }

  for (const root of suites) visit(root, []);
  assert.equal(flaky.length, stats.flaky, "Playwright 重试通过的用例数量与汇总不一致");
  return {
    workers,
    retries: Math.max(0, ...config.projects.map((project) => project.retries)),
    flaky,
  };
}
