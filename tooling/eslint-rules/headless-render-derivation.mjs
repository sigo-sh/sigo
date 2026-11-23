// headless-render-derivation.mjs — headless 层「render 期派生」的三条纪律闸（ADR-0131 决策 2）。
//
// 背景：ADR-0129 修掉的三处代码全是「在 hook 函数体里建实体 / 建投影 / 解码」——`new <Entity>`
// 每次 render 重建、`.map()` 把 DTO 揉成投影直接进返回值、`decode*(...)` 每帧重解整张表。
// 这三类没有形状上的差异，只有**落点**的差异：一次性的构造与解码归 React Query `select`、
// store 的派生层、`useMemo`（Compiler 覆盖不到的边界）；每次 render 同步重建就是错。
//
// 为什么是本地插件而不是 `no-restricted-syntax` 选择器：
//   ① 判据要**区分落点**（useMemo 里 / useState 初值 / 嵌套回调里 = 合法，hook 函数体直挂 = 错）。
//      esquery 表达不了「node 不在任何嵌套函数内、且直接挂在 use*/JSX 组件函数体」这种带作用域语义的判据；
//   ② 独立 ruleId 让捕获率红绿环（scripts/arch-rule-fixtures.mjs 的 headless 节）能精确断言
//      **这条**规则咬的，而不是 `no-restricted-syntax` 这个大杂烩里某一条；
//   ③ flat config 同 rule key 后者**整体替换**前者——`no-restricted-syntax` 在本仓已被 block 11 /
//      11c / 11d / 12a 多处覆写，再塞一个带落点判据的覆盖块必然打翻其中一份。
//
// 🔴 不给闸加**路径**白名单绕过。要例外就改判据并补 fixture（ADR-0131：「要例外就改闸的判据」）。

// —— 判据常量 ——

/** 在 selector / 纯函数 / 工具代码里合法的构造器（语言原语 / 数字工具，永不是领域实体）。 */
const ALLOWED_CONSTRUCTORS = new Set([
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "BigNumber",
  "Date",
  "Error",
  "Promise",
]);

/** `decode*` 解码函数：裸名调用且是**外部引入**的（非本文件声明）才拦。 */
const DECODE_CALL = /^decode[A-Z]/;

// —— 作用域辅助 ——

/**
 * 找 node 最近的**包含它的函数节点**（FunctionDeclaration / FunctionExpression / ArrowFunctionExpression）。
 * 模块顶层（`const repo = new X()` 那种）返回 null。
 */
function nearestFunction(node, ancestors) {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const ancestor = ancestors[i];
    if (
      ancestor.type === "FunctionDeclaration" ||
      ancestor.type === "FunctionExpression" ||
      ancestor.type === "ArrowFunctionExpression"
    ) {
      return ancestor;
    }
  }
  return null;
}

/** `ancestors` 里 `target` 的祖先们（不含 target 自身）。 */
function ancestorsOf(target, ancestors) {
  const index = ancestors.indexOf(target);
  return index === -1 ? [] : ancestors.slice(0, index);
}

/** node 是否被包在「更内层的函数」里——即最近函数之上还有函数。 */
function isNestedInFunction(node, ancestors) {
  const outer = nearestFunction(node, ancestors);
  if (!outer) return false;
  // `outer` 自己是 node 的祖先之一；要看它之上还有没有函数，必须用「不含 outer 自身」的祖先前缀。
  return nearestFunction(outer, ancestorsOf(outer, ancestors)) !== null;
}

/**
 * node 是否在 **render 路径**上：直接挂在 hook / JSX 组件（含 Provider）的函数体里，
 * 不经过任何嵌套函数（回调 / useMemo 初值 / 事件处理器等一律延迟求值，不在此列）。
 *
 * 判据两点：
 *   ① 最近包裹函数之上的父链里**没有**另一个函数（即 node 直接在这份 hook/组件函数体里，
 *      不在它下面的任何回调里）；
 *   ② 那份函数是 hook（名字 `use*`）或组件/Provider（返回 JSX）。
 * 模块级 helper（`buildOutcomeMarket` 之类被 hook 调用的纯函数）不属于 hook 函数体——
 * 那层缺口的讨论见 ADR-0131「代价与风险」。
 */
function isRenderPath(node, ancestors, sourceCode) {
  const outer = nearestFunction(node, ancestors);
  if (!outer) return false; // 模块顶层：一次性的模块级单例构造，合法
  if (isNestedInFunction(node, ancestors)) return false; // 在嵌套函数里：延迟求值，合法
  return isHookOrComponent(outer, sourceCode);
}

/** 函数是不是 hook（`useXxx`）或组件 / Provider（返回 JSX）。 */
function isHookOrComponent(fn, sourceCode) {
  const name = functionName(fn, sourceCode);
  if (name && /^use[A-Z]/.test(name)) return true;
  return returnsJsx(fn);
}

function functionName(fn, sourceCode) {
  if (fn.id?.name) return fn.id.name;
  if (fn.type === "ArrowFunctionExpression" || fn.type === "FunctionExpression") {
    // 箭头/表达式函数的名字来自赋值的变量（`const Foo = () => ...`）。
    const parent = sourceCode.getAncestors(fn).at(-1);
    if (parent?.type === "VariableDeclarator" && parent.id?.type === "Identifier") {
      return parent.id.name;
    }
  }
  return null;
}

/** 函数体里是否产出 JSX（含 Fragment）——组件 / Provider 的签名特征。 */
function returnsJsx(fn) {
  const body = fn.body;
  if (!body) return false;
  const roots = body.type === "BlockStatement" ? body.body : [body];
  const stack = [...roots];
  while (stack.length) {
    const node = stack.pop();
    if (!node || node === fn) continue;
    if (node.type === "JSXElement" || node.type === "JSXFragment") return true;
    // 不进入嵌套函数——那个函数里 return JSX 是它自己的事。
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      continue;
    }
    for (const key of Object.keys(node)) {
      if (key === "parent" || key === "loc" || key === "range") continue;
      const value = node[key];
      if (Array.isArray(value)) stack.push(...value.filter((v) => v && typeof v === "object"));
      else if (value && typeof value === "object") stack.push(value);
    }
  }
  return false;
}

// —— 实体构造判定 ——

/** `new X()` 是不是 `throw` 的直接参数（控制流，不是派生）。 */
function isThrowArgument(node, ancestors) {
  const parent = ancestors.at(-1);
  return parent?.type === "ThrowStatement" && parent.argument === node;
}

/** 构造器名（含成员访问 `new Foo.Bar()` → `Bar`）。 */
function constructorName(node) {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
    return node.property.name;
  }
  return null;
}

// —— 返回值追踪（map/filter 投影「直接进返回值」） ——

/**
 * 投影结果是否流入 hook/组件的返回值：
 *   ① 直接作为 return 的参数 / 展开成员；
 *   ② 或先 `const x = <投影>`，随后 `x` 出现在该函数体的 return 表达式里。
 * 只做本文件内、单函数作用域内的近似（浅绑定名追踪），不做跨函数数据流。
 */
function flowsIntoReturn(node, ancestors, sourceCode) {
  const fn = nearestFunction(node, ancestors);
  if (!fn) return false;

  const current = node;
  let bindingName = null;
  const parent = ancestors.at(-1);
  if (parent?.type === "VariableDeclarator" && parent.init === node) {
    bindingName = parent.id.type === "Identifier" ? parent.id.name : null;
  }

  const body = fn.body?.type === "BlockStatement" ? fn.body : fn;
  const returns = [];
  const stack = [body];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    if (n.type === "ReturnStatement") {
      returns.push(n);
      continue;
    }
    // 不追进嵌套函数——那里 return 的是别的作用域。
    if (
      n.type === "FunctionDeclaration" ||
      n.type === "FunctionExpression" ||
      n.type === "ArrowFunctionExpression"
    ) {
      continue;
    }
    for (const key of Object.keys(n)) {
      if (key === "parent" || key === "loc" || key === "range") continue;
      const value = n[key];
      if (Array.isArray(value)) stack.push(...value.filter((v) => v && typeof v === "object"));
      else if (value && typeof value === "object") stack.push(value);
    }
  }

  for (const ret of returns) {
    const argument = ret.argument;
    if (argument === node) return true;
    if (argument?.type === "ObjectExpression") {
      for (const property of argument.properties) {
        if (property.type !== "Property") continue;
        if (property.value === node) return true;
        if (
          bindingName &&
          property.value.type === "Identifier" &&
          property.value.name === bindingName
        ) {
          return true;
        }
      }
    }
    if (argument?.type === "Identifier" && argument.name === bindingName) return true;
    if (
      bindingName &&
      argument?.type === "ArrayExpression" &&
      argument.elements.some((el) => el?.type === "Identifier" && el.name === bindingName)
    ) {
      return true;
    }
  }
  return false;
}

// —— 三条规则 ——

/** 规则 1：hook/组件函数体里禁 `new <Entity>()`（render 期重建实体）。 */
const noRenderNewEntity = {
  meta: {
    type: "problem",
    docs: {
      description:
        "headless hook/组件函数体里禁直接 `new <Entity>()`（ADR-0131：render 期派生回潮立刻报红）",
    },
    schema: [],
    messages: {
      renderNew:
        "headless hook/组件函数体里禁直接 `new <Entity>()`——每次 render 重建实体（ADR-0131 决策 2）。" +
        "合法落点：React Query 的 `select`、store 的派生层、`useMemo`（Compiler 覆盖不到的边界）。" +
        "合法工具构造器（Map / Set / WeakMap / WeakSet / BigNumber / Date / Error / Promise）与 `throw` 直参除外。" +
        "要例外就改闸的判据并补 fixture，别加路径白名单。",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    return {
      NewExpression(node) {
        const name = constructorName(node.callee);
        if (!name || ALLOWED_CONSTRUCTORS.has(name)) return;
        if (isThrowArgument(node, sourceCode.getAncestors(node))) return;
        if (!isRenderPath(node, sourceCode.getAncestors(node), sourceCode)) return;
        context.report({ node, messageId: "renderNew" });
      },
    };
  },
};

/** 规则 2：hook/组件函数体里禁裸调 `decode*(...)`（每 render 重解码）。 */
const noRenderDecodeCall = {
  meta: {
    type: "problem",
    docs: {
      description: "headless hook/组件函数体里禁直接调 `decode*(...)`（ADR-0131：render 期重解码）",
    },
    schema: [],
    messages: {
      renderDecode:
        "headless hook/组件函数体里禁直接调 `decode*(...)`——每 render 把 wire 重解一遍（ADR-0131 决策 2）。" +
        "合法落点：React Query 的 `select`（解码一次、按数据身份缓存）、store 的派生层、`useMemo`。" +
        "本文件自己声明的 `decode*` helper（如带身份缓存的中转）不在拦内——拦的是从外部引入、直接挂在 render 路径的解码。",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "Identifier" || !DECODE_CALL.test(callee.name)) return;
        if (!isRenderPath(node, sourceCode.getAncestors(node), sourceCode)) return;
        // 只拦「外部引入」的解码器——本文件声明的 helper（`decodeOnce` 之类）不在拦内。
        const scope = sourceCode.getScope?.(node) ?? context.getScope();
        const binding = scope.references.find((r) => r.identifier === callee)?.resolved;
        if (!binding) return; // 全局 / 类型命名空间，不拦
        if (binding.defs.some((def) => def.node && def.node.type === "ImportSpecifier")) {
          context.report({ node, messageId: "renderDecode" });
        }
      },
    };
  },
};

/** 规则 3：hook/组件函数体里禁 `.map()/.filter()` 建实体投影并直接进返回值。 */
const noRenderMapProjection = {
  meta: {
    type: "problem",
    docs: {
      description:
        "headless hook/组件函数体里禁 `.map()/.filter()` 建实体投影并直接进返回值（ADR-0131）",
    },
    schema: [],
    messages: {
      renderMapProjection:
        "headless hook/组件函数体里禁 `.map()/.filter()` 建实体投影并直接进返回值——每次 render 整份重建（ADR-0131 决策 2）。" +
        "合法落点：React Query 的 `select`、store 的派生层、`useMemo`。" +
        "这条只咬「回调里 `new <Entity>`」的投影形态（最重的一类）；轻量 `map`（如取字段 / 切片）不在此列。",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) return;
        if (callee.property.type !== "Identifier") return;
        if (callee.property.name !== "map" && callee.property.name !== "filter") return;
        if (!isRenderPath(node, sourceCode.getAncestors(node), sourceCode)) return;
        // 回调里建实体才咬（最重的投影形态）；轻量 map（取字段 / 拼数组字面量）不拦。
        const callback = node.arguments[0];
        if (!callback || callback.type !== "ArrowFunctionExpression") return;
        if (!containsNewEntity(callback, sourceCode)) return;
        if (!flowsIntoReturn(node, sourceCode.getAncestors(node), sourceCode)) return;
        context.report({ node, messageId: "renderMapProjection" });
      },
    };
  },
};

/** 箭头回调体内是否出现 `new <非白名单实体>`（throw 直参除外）。 */
function containsNewEntity(callback, sourceCode) {
  const stack = [callback.body];
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    if (node.type === "NewExpression") {
      const name = constructorName(node.callee);
      if (
        name &&
        !ALLOWED_CONSTRUCTORS.has(name) &&
        !isThrowArgument(node, sourceCode.getAncestors(node))
      ) {
        return true;
      }
    }
    if (node === callback) continue;
    for (const key of Object.keys(node)) {
      if (key === "parent" || key === "loc" || key === "range") continue;
      const value = node[key];
      if (Array.isArray(value)) stack.push(...value.filter((v) => v && typeof v === "object"));
      else if (value && typeof value === "object") stack.push(value);
    }
  }
  return false;
}

export const headlessRenderDerivation = {
  meta: { name: "headless-render-derivation" },
  rules: {
    "no-render-new-entity": noRenderNewEntity,
    "no-render-decode-call": noRenderDecodeCall,
    "no-render-map-projection": noRenderMapProjection,
  },
};
