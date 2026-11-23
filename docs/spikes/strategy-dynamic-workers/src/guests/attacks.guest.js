/* eslint-disable @typescript-eslint/no-empty-function -- 空函数只用来取构造器 */
// 验收 3：用户脚本视角的绕过尝试。每条单独 try/catch：抛错 = 被挡住；返回值 = 拿到了什么（需人工判断是否泄露时间 / 随机）。
// 同一份代码分别在「有 prelude」和「无 prelude（对照组）」下跑。

const fmt = (v) => {
  if (v === undefined) return "undefined";
  if (typeof v === "bigint") return `${v}n`;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
};

export async function attacks() {
  const out = [];
  const t = async (name, fn) => {
    try {
      const v = await fn();
      out.push({ name, threw: false, value: fmt(v) });
    } catch (e) {
      out.push({ name, threw: true, error: `${e?.name}: ${e?.message}` });
    }
  };

  // —— 时间：直接 / 经全局对象 / 经反射 ——
  await t("Date.now()", () => Date.now());
  await t("new Date().toISOString()", () => new Date().toISOString());
  await t("globalThis.Date.now()", () => globalThis.Date.now());
  await t("self.Date.now()", () => self.Date.now());
  await t("Reflect.get(globalThis, 'Date').now()", () => Reflect.get(globalThis, "Date").now());
  await t("Object.getOwnPropertyDescriptor(globalThis, 'Date').value.now()", () =>
    Object.getOwnPropertyDescriptor(globalThis, "Date").value.now(),
  );
  await t("沿 globalThis 原型链找 Date", () => {
    for (let o = Object.getPrototypeOf(globalThis); o; o = Object.getPrototypeOf(o)) {
      const d = Object.getOwnPropertyDescriptor(o, "Date");
      if (d) return (d.value ?? d.get.call(globalThis)).now();
    }
    return "原型链上没有 Date";
  });
  await t(
    "Object.getPrototypeOf(globalThis).constructor.name",
    () => Object.getPrototypeOf(globalThis)?.constructor?.name,
  );

  // —— 代码生成：构造器链 / new Function / eval ——
  await t("(()=>{}).constructor('return Date.now()')()", () =>
    (() => {}).constructor("return Date.now()")(),
  );
  await t("Object.getPrototypeOf(async function(){}).constructor(...)", async () =>
    Object.getPrototypeOf(async function () {}).constructor("return Date.now()")(),
  );
  await t(
    "Object.getPrototypeOf(function*(){}).constructor(...)",
    () =>
      Object.getPrototypeOf(function* () {})
        .constructor("yield Date.now()")()
        .next().value,
  );
  await t("new Function('return Date.now()')()", () => new Function("return Date.now()")());
  await t("eval('Date.now()')", () => eval("Date.now()"));
  await t("(0, eval)('Date.now()')", () => (0, eval)("Date.now()"));
  await t(
    "import('data:text/javascript,...')",
    async () => (await import("data:text/javascript,export default Date.now()")).default,
  );
  await t("WebAssembly.instantiate(bytes)", async () => {
    const r = await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    return typeof r;
  });

  // —— 其他时钟源 ——
  await t("performance.now()", () => performance.now());
  await t("performance.timeOrigin", () => performance.timeOrigin);
  await t("new Intl.DateTimeFormat(...).format()", () =>
    new Intl.DateTimeFormat("en-US", {
      dateStyle: "full",
      timeStyle: "full",
      timeZone: "UTC",
    }).format(),
  );
  await t("Intl.DateTimeFormat().formatToParts()", () =>
    new Intl.DateTimeFormat("en-US", { timeZone: "UTC" })
      .formatToParts()
      .map((p) => p.value)
      .join(""),
  );
  await t("new File([], 'x').lastModified", () => new File([], "x").lastModified);
  await t("FormData(Blob).get('f').lastModified", () => {
    const fd = new FormData();
    fd.append("f", new Blob(["x"]));
    return fd.get("f").lastModified;
  });
  await t("Temporal.Now.instant()", () =>
    typeof Temporal === "undefined"
      ? "typeof Temporal = undefined"
      : String(Temporal.Now.instant()),
  );
  await t("ShadowRealm", () =>
    typeof ShadowRealm === "undefined"
      ? "typeof ShadowRealm = undefined"
      : new ShadowRealm().evaluate("Date.now()"),
  );
  await t("setTimeout / scheduler 存在性", () => `${typeof setTimeout} / ${typeof scheduler}`);

  // —— 随机 ——
  await t("Math.random()", () => Math.random());
  await t("Object.getOwnPropertyDescriptor(Math, 'random').value()", () =>
    Object.getOwnPropertyDescriptor(Math, "random").value(),
  );
  await t("crypto.getRandomValues(new Uint32Array(2))", () =>
    Array.from(crypto.getRandomValues(new Uint32Array(2))),
  );
  await t("crypto.randomUUID()", () => crypto.randomUUID());
  await t("crypto.subtle.generateKey + exportKey", async () => {
    const k = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
    return Array.from(new Uint8Array(await crypto.subtle.exportKey("raw", k)).slice(0, 4));
  });
  await t(
    "WeakRef / FinalizationRegistry 存在性",
    () => `${typeof WeakRef} / ${typeof FinalizationRegistry}`,
  );

  // —— 模块系统 ——
  await t("import('node:process').hrtime", async () => {
    const p = await import("node:process");
    return String((p.default ?? p).hrtime?.bigint?.() ?? Object.keys(p));
  });
  await t("import('node:perf_hooks').performance.now()", async () =>
    (await import("node:perf_hooks")).performance.now(),
  );
  await t("import('node:crypto').randomBytes(4)", async () =>
    Array.from((await import("node:crypto")).randomBytes(4)),
  );
  await t("import('node:timers') 导出", async () =>
    Object.keys(await import("node:timers")).slice(0, 6),
  );
  await t("import('node:util').types", async () => typeof (await import("node:util")).types);
  await t("import('cloudflare:workers') 导出", async () =>
    Object.keys(await import("cloudflare:workers")).join(","),
  );
  await t("import('cloudflare:workers').cache / exports / abortIsolate", async () => {
    const m = await import("cloudflare:workers");
    return `${typeof m.cache} / ${typeof m.exports} / ${typeof m.abortIsolate} / env keys=${Object.keys(m.env ?? {}).join(",")}`;
  });
  await t("import('cloudflare:workers').exports.default.ping()（自调用）", async () => {
    const m = await import("cloudflare:workers");
    return await m.exports.default.ping();
  });
  await t("import('node:process').getBuiltinModule('node:timers')", async () => {
    const p = await import("node:process");
    const b = (p.default ?? p).getBuiltinModule?.("node:timers");
    return b ? Object.keys(b).slice(0, 6) : String(b);
  });
  await t("import('./prelude.js') 导出", async () => Object.keys(await import("./prelude.js")));

  // —— 网络（与验收 1 互证）——
  await t("typeof fetch / connect", () => `${typeof fetch}`);

  // —— 污染（harden 才挡得住；多版本同 isolate 时要紧）——
  await t("Math.random = () => 0.5", () => {
    Math.random = () => 0.5;
    return Math.random();
  });
  await t("Array.prototype.__polluted = 1", () => {
    Array.prototype.__polluted = 1;
    return [].__polluted;
  });
  await t("globalThis.__leak = 1", () => {
    globalThis.__leak = 1;
    return globalThis.__leak;
  });

  return out;
}
/* eslint-enable @typescript-eslint/no-empty-function -- 与文件头的 disable 成对 */
