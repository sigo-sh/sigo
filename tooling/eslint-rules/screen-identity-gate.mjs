// screen-identity-gate.mjs — screens 不得自判身份（SIGLA-824，父票 SIGLA-820，落 ADR-0141）。
//
// SIGLA-822/823 把「身份未定出骨架 / 确已未认证才出连接钱包 CTA」收敛进 `AuthGate` 单一渲染门，
// 但收敛是一次性动作，**长回来是持续压力**：下一个屏想知道「用户登录了没」，最短路径永远是
// 自己拿 `useReadIdentity()` 读一把、比一下 `status`。这条闸把「读法只准走渲染门 / auth platform
// 层的派生 hook」从口头约定变成结构上不可复发。
//
// 两条独立 ruleId（不进 `no-restricted-syntax`）：
//   ① `no-screen-identity-hook`——`apps/mobile/src/screens/**` 内直接调用 `useReadIdentity`。
//   ② `no-screen-identity-comparison`——同罩面内对身份的 `status` / `provenance` 做等值比较
//      （含 switch）。
//
// 🔒 `status` 全仓另有十几个无关状态机同名字段（`outcome.status` / `credit.status` /
// `result.status` …），泛化到「任意 `.status` 成员」在真实存量扫描里会把它们全部误伤
// （实测：order-form / chart / positions 等 9 个文件零涉身份，纯因变量名撞了 `status`）。
// 故只咬**根对象变量名恰为 `identity`**（含解构 `const { status } = identity`，经作用域回溯
// 找到声明处的 init 标识符）——这是全仓 `const identity = useReadIdentity()` 的统一命名惯例，
// 迁移完成后 screens/** 内不应再出现任何叫 `identity` 的变量。`provenance` 全仓无同名碰撞，
// 但为一致性同一套判据。
// 唯一合法读处是渲染门与 auth platform 层——两者同住 `apps/mobile/src/platform/auth/`
// （`AuthGate.tsx` 是渲染门本体，`readIdentityContext.ts` 是 context 定义），故白名单是单一目录前缀。
//
// 白名单锚点：仓库根由本文件位置推出，**不用 `context.cwd`**——`pnpm lint` 是 turbo 逐包跑的，
// cwd 会是 `apps/mobile` 之类，拿它算相对路径会让白名单在部分调用方式下静默失效
// （同 wallet-custody.mjs 顶注这条纪律）。
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");

const REPO_ROOT = toPosix(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));

/** 唯一合法读处（相对仓库根，`/` 结尾 = 目录前缀）：渲染门 + auth platform 层同住一处。 */
const DEFAULT_ALLOW = ["apps/mobile/src/platform/auth/"];

const READ_IDENTITY_HOOK = "useReadIdentity";
/** 全仓统一命名惯例（`const identity = useReadIdentity()`）——判据的根变量名锚点。 */
const IDENTITY_VAR_NAME = "identity";
const IDENTITY_DISCRIMINANT_KEYS = new Set(["status", "provenance"]);
const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);

/** 文件是否落在白名单内（目录前缀），按仓库根锚定。 */
function isAllowed(filename, allow) {
  const rel = toPosix(path.relative(REPO_ROOT, filename));
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  return allow.some((entry) => (entry.endsWith("/") ? rel.startsWith(entry) : rel === entry));
}

const allowSchema = [
  {
    type: "object",
    properties: { allow: { type: "array", items: { type: "string" } } },
    additionalProperties: false,
  },
];

const FIX_GUIDANCE =
  "身份该怎么读见 `apps/mobile/src/platform/auth/AuthGate.tsx`：只要地址 → `useAuthedAddress()`；" +
  "还要 `loginMethod`/`email`（显示名派生）→ `useAuthedWalletIdentity()`；要自己在 " +
  "pending/guest/authed 三态间分叉渲染 → `useAuthGateBranch()` 或直接套 `<AuthGate>`。" +
  "三者都不重新发明分支，缺哪个派生就去 `AuthGate.tsx` 加，别在调用点裸读（SIGLA-824 / ADR-0141）。";

const noScreenIdentityHook = {
  meta: {
    type: "problem",
    docs: {
      description:
        "screens/** 不得直接调用 useReadIdentity——身份读法只准走渲染门 / auth platform 层",
    },
    schema: allowSchema,
    messages: {
      bareHook: `screens/** 内禁直接调用 \`${READ_IDENTITY_HOOK}\`：这是「屏自己判身份」的最短路径，正是本组三处塌陷（SIGLA-820）的成因。${FIX_GUIDANCE}`,
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? DEFAULT_ALLOW;
    const filename = context.filename ?? context.getFilename();
    if (isAllowed(filename, allow)) return {};

    return {
      Identifier(node) {
        if (node.name !== READ_IDENTITY_HOOK) return;
        // 只咬「调用」这个形状（`useReadIdentity()`），import 说明符本身另有更早更准的报错
        // （未使用变量），咬两遍没有额外信息量。
        const parent = node.parent;
        if (parent?.type === "CallExpression" && parent.callee === node) {
          context.report({ node, messageId: "bareHook" });
        }
      },
    };
  },
};

/** 剥掉可选链外壳：`w?.status` 在 ESTree 里是 ChainExpression(MemberExpression)。 */
function unchain(node) {
  return node?.type === "ChainExpression" ? node.expression : node;
}

/** `identity.status` / `identity?.status` / `identity["status"]`（`provenance` 同理）？根对象变量名须恰为 `identity`。 */
function isIdentityDiscriminantMember(node) {
  const inner = unchain(node);
  if (inner?.type !== "MemberExpression") return false;
  if (inner.object.type !== "Identifier" || inner.object.name !== IDENTITY_VAR_NAME) return false;
  if (inner.computed) {
    return (
      inner.property.type === "Literal" && IDENTITY_DISCRIMINANT_KEYS.has(inner.property.value)
    );
  }
  return (
    inner.property.type === "Identifier" && IDENTITY_DISCRIMINANT_KEYS.has(inner.property.name)
  );
}

/**
 * 解构出来的 `status` / `provenance` 标识符——`const { status } = identity` 之后的比较仍是裸读。
 * 经作用域回溯到声明处，只认 `init` 恰为 `identity` 标识符的对象解构（`const { status } = identity`），
 * 避免误伤 `const { status } = someOtherThing` 这类同名巧合。
 */
function isIdentityDiscriminantIdentifier(context, node) {
  if (node?.type !== "Identifier" || !IDENTITY_DISCRIMINANT_KEYS.has(node.name)) return false;
  let scope = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.variables.find((v) => v.name === node.name);
    if (variable !== undefined) {
      return variable.defs.some((def) => {
        if (def.type !== "Variable") return false;
        const declarator = def.node;
        return (
          declarator.id.type === "ObjectPattern" &&
          declarator.init?.type === "Identifier" &&
          declarator.init.name === IDENTITY_VAR_NAME
        );
      });
    }
    scope = scope.upper;
  }
  return false;
}

/** 判别式的取值字面量（字符串枚举成员，如 `"authenticated"` / `"restored"`）。 */
function isDiscriminantValue(node) {
  return node?.type === "Literal" && typeof node.value === "string";
}

const noScreenIdentityComparison = {
  meta: {
    type: "problem",
    docs: {
      description:
        "screens/** 不得对身份的 status / provenance 做裸比较——渲染分叉只准走 AuthGate 的三分支",
    },
    schema: allowSchema,
    messages: {
      bareComparison: `screens/** 内禁把身份的 \`status\`/\`provenance\` 与取值字面量裸比较：调用点该读的是**能不能渲染**不是**判别式实现**。${FIX_GUIDANCE}`,
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? DEFAULT_ALLOW;
    const filename = context.filename ?? context.getFilename();
    if (isAllowed(filename, allow)) return {};

    return {
      BinaryExpression(node) {
        if (!EQUALITY_OPERATORS.has(node.operator)) return;
        const hit =
          (isIdentityDiscriminantMember(node.left) && isDiscriminantValue(node.right)) ||
          (isDiscriminantValue(node.left) && isIdentityDiscriminantMember(node.right)) ||
          (isIdentityDiscriminantIdentifier(context, node.left) &&
            isDiscriminantValue(node.right)) ||
          (isDiscriminantValue(node.left) && isIdentityDiscriminantIdentifier(context, node.right));
        if (hit) context.report({ node, messageId: "bareComparison" });
      },
      // `switch (identity.status)` 是同一件事换个语法外壳——不抓等于留个大门。
      SwitchStatement(node) {
        if (
          isIdentityDiscriminantMember(node.discriminant) ||
          isIdentityDiscriminantIdentifier(context, node.discriminant)
        ) {
          context.report({ node: node.discriminant, messageId: "bareComparison" });
        }
      },
    };
  },
};

export const screenIdentityGate = {
  rules: {
    "no-screen-identity-hook": noScreenIdentityHook,
    "no-screen-identity-comparison": noScreenIdentityComparison,
  },
};
