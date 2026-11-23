// 验收 5：一个「策略版本」模块的模板。loader 把 __VERSION_ID__ / __MULT__ 替换后放进同一个 Dynamic Worker 的 modules。
// calls 是模块级状态：同一 isolate 内跨调用保留——真实引擎要把脚本体包成函数、状态显式传入传出，不能依赖它。
let calls = 0;

export function evaluate(input) {
  calls += 1;
  return { version: "__VERSION_ID__", calls, out: input.x * __MULT__ };
}

// 跨版本污染：本版本写共享全局 / 原生原型
export function pollute() {
  const r = {};
  try {
    Array.prototype.__polluted = "__VERSION_ID__";
    r.arrayProto = "写入成功";
  } catch (e) {
    r.arrayProto = `${e.name}: ${e.message}`;
  }
  try {
    globalThis.__shared = "__VERSION_ID__";
    r.global = "写入成功";
  } catch (e) {
    r.global = `${e.name}: ${e.message}`;
  }
  try {
    Math.max = () => 42;
    r.mathMax = "写入成功";
  } catch (e) {
    r.mathMax = `${e.name}: ${e.message}`;
  }
  return r;
}

// 另一个版本读：看到的是不是被污染后的值
export function observe() {
  return {
    version: "__VERSION_ID__",
    arrayProto: [].__polluted ?? null,
    global: globalThis.__shared ?? null,
    mathMax: Math.max(1, 2),
  };
}
