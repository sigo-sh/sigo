// 原生时序判据：键盘退出须在 sheet 退出起点附近开始，不能等 sheet 离场。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const events = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse);
const start = events.findLastIndex((event) => event.event === "sheetWillDismiss");
assert(start >= 0, "没有实际关闭 sheet");
const will = events[start];
const previousClose = events
  .slice(0, start)
  .findLastIndex((event) => event.event === "sheetDidDismiss");
assert(
  events
    .slice(previousClose + 1, start)
    .some((event) => event.event === "UIKeyboardDidShowNotification"),
  "本次关闭前没有键盘显示证据",
);
const did = events.slice(start).find((event) => event.event === "sheetDidDismiss");
// endEditing 可以在 willDismiss 前同一 run loop 发通知。
const hide =
  events
    .slice(0, start + 1)
    .reverse()
    .find(
      (event) => event.event === "UIKeyboardWillHideNotification" && event.time >= will.time - 50,
    ) ?? events.slice(start).find((event) => event.event === "UIKeyboardWillHideNotification");
const hidden = events.slice(start).find((event) => event.event === "UIKeyboardDidHideNotification");
assert(did && hide && hidden, "没有完整的 sheet / 键盘退出事件");
const result = {
  sheetDurationMs: did.time - will.time,
  keyboardStartLagMs: hide.time - will.time,
  keyboardStartedBeforeSheetLeft: hide.time < did.time,
  keyboardEndLagMs: hidden.time - did.time,
};
console.log(JSON.stringify(result, null, 2));
assert(
  result.keyboardStartLagMs <= 50 &&
    result.keyboardStartedBeforeSheetLeft &&
    result.keyboardEndLagMs <= 100,
  "键盘退出晚于 sheet 关闭起点，动画串行",
);
