import assert from "node:assert/strict";

import { test } from "vitest";

import { main, parseArgs } from "./cli.mjs";

test("参数解析：子命令、开关、带值参数、票号", () => {
  const close = parseArgs(["close", "SIGO-1", "--blocked", "缺真机", "--dry-run"]);
  assert.equal(close.command, "close");
  assert.equal(close.id, "SIGO-1");
  assert.equal(close.values.get("--blocked"), "缺真机");
  assert.ok(close.flags.has("--dry-run"));
  assert.equal(parseArgs(["check"]).command, "check");
  assert.deepEqual(parseArgs(["pipeline", "show", "SIGO-2"]), {
    command: "pipeline",
    rest: ["show", "SIGO-2"],
  });
});

test("参数解析：未知命令、未知开关、缺值、票号非法、互斥开关都报用法", () => {
  for (const argv of [
    [],
    ["ship", "SIGO-1"],
    ["start", "SIGO-1", "--force"],
    ["land", "SIGO-1", "--branch"],
    ["close", "HERD-1"],
    ["close", "SIGO-1", "--in-review", "--blocked", "x"],
    ["check", "SIGO-1"],
  ]) {
    assert.ok(parseArgs(argv).error, argv.join(" "));
  }
});

test("用法错退出 2，不碰 tracker", () => {
  const errors = [];
  const tracker = new Proxy({}, { get: () => assert.fail("不应读 tracker") });
  assert.equal(main(["close"], { tracker, err: (text) => errors.push(text) }), 2);
  assert.equal(
    main(["pipeline", "nope", "SIGO-1"], { tracker, err: (text) => errors.push(text) }),
    2,
  );
  assert.ok(errors.every((text) => text.includes("用法")));
});

test("pipeline 的环境错误不伪装成用法错", () => {
  const tracker = {
    children: () => {
      throw new Error("multica: not logged in");
    },
  };
  assert.throws(
    () => main(["pipeline", "next", "SIGO-999999"], { tracker, err: () => {} }),
    /not logged in/,
  );
});
