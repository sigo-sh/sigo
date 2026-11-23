// no-direct-id-lib.mjs — ID 生成库单门闸（SIGLA-1931；决策见 SIGLA-1926 约定 4 与 9）。
//
// 2026-11-02 数据模型评审发现仓内 ID 生成四种混用。约定收口为：新业务 ID 一律 ULID，仓内唯一实现是
// `@sigla/shared-kernel` 的 `newUlid()`（Worker 代码面走 `/server` 门）；幂等命令的 `operationId`
// 用 `withOperationId(cmd)` 盖戳。收敛是一次性动作，**长回来是持续压力**：下一个人要个 ID，
// 最短路径永远是 `pnpm add ulid` / `import { v4 } from "uuid"`。本闸把「ID 只从 kernel 取」变成结构上不可复发。
//
// 只管**第三方 ID 库的 import**（`ulid` / `ulidx` / `uuid` / `nanoid` 及其子路径，静态 / 类型 / 动态 /
// require / export-from 一律咬）。平台 `crypto.randomUUID()` **不咬**：USER_DB 的 `user_id` 是 UUID 且已是
// 稳定外部标识、`billing_customers.apple_app_account_token` Apple 要求 UUID——既有 UUID 列不迁（票面裁定）。
//
// 为什么是本地插件而不是 `no-restricted-imports`：
//   ① flat config 同 rule key 后者**整体替换**前者——`no-restricted-imports` 在本仓已被 block 12 / 12m / 12b /
//      12a / 13 多处按路径覆写（禁列各不相同），再塞一块罩全仓的覆盖必然顶掉其中一份的禁列；
//   ② 豁免是**按路径**的（只有 shared-kernel 自己将来可以包一层第三方实现），`no-restricted-imports` 只能靠
//      新开 config 块表达，正好撞上 ①；
//   ③ 独立 ruleId 让红绿环（scripts/no-direct-id-lib-fixtures.mjs）能精确断言是**这条**规则咬的。
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");

// 白名单锚点：仓库根由本文件位置推出，**不用 `context.cwd`**——`pnpm lint` 是 turbo 逐包跑的，
// cwd 会是 `packages/uikit` 之类，拿它算相对路径会让白名单在部分调用方式下静默失效。
const REPO_ROOT = toPosix(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));

/** 被禁的第三方 ID 库（包根名）。子路径（`uuid/v4`、`nanoid/non-secure`）按包根归并。 */
export const BANNED_ID_LIBS = ["ulid", "ulidx", "uuid", "nanoid"];

/**
 * 准 import 这些库的位置（相对仓库根；`/` 结尾 = 目录前缀，否则精确匹配单文件）。
 * 只有 kernel 自己：`newUlid()` 当前零依赖，这个口留给将来万一要包一层第三方实现时用——
 * 包也只能包在 kernel 里，消费方永远只见 `newUlid()`。
 */
const DEFAULT_ALLOW = ["packages/shared-kernel/"];

/** 文件是否落在白名单内（精确文件 或 `/` 结尾的目录前缀），按仓库根锚定。 */
function isAllowed(filename, allow) {
  const rel = toPosix(path.relative(REPO_ROOT, filename));
  // 跑到仓库外（`..` 开头 / 绝对路径）一律不豁免——白名单指的是仓库里那几个确定位置。
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  return allow.some((entry) => (entry.endsWith("/") ? rel.startsWith(entry) : rel === entry));
}

/** 模块说明符 → 被禁包根名；不是被禁库（含相对路径 / 别的包）返回 null。 */
export function bannedIdLib(source) {
  if (typeof source !== "string") return null;
  if (source.startsWith(".") || source.startsWith("/")) return null;
  const root = source.startsWith("@")
    ? source.split("/").slice(0, 2).join("/")
    : source.split("/")[0];
  return BANNED_ID_LIBS.includes(root) ? root : null;
}

/** 字面量模块说明符（`"uuid"` / 无插值模板串 `` `uuid` ``）取值；带表达式的动态路径不判。 */
function literalSource(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (
    node.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0].value.cooked;
  }
  return null;
}

const noDirectIdLib = {
  meta: {
    type: "problem",
    docs: {
      description:
        "禁直接 import 第三方 ID 库（ulid / ulidx / uuid / nanoid）：新业务 ID 一律走 @sigla/shared-kernel 的 newUlid()",
    },
    schema: [
      {
        type: "object",
        properties: { allow: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      directIdLib:
        "禁直接 import `{{lib}}`（SIGLA-1931，SIGLA-1926 约定 4 / 9）：新业务 ID 一律 ULID，仓内唯一实现是 " +
        "`@sigla/shared-kernel` 的 `newUlid()`（Worker 代码面走 `@sigla/shared-kernel/server` 门），" +
        "品牌类型 `Ulid`、守卫 `isUlid(value)`；幂等命令的 `operationId` 用 `withOperationId(cmd)` 盖戳。" +
        "既有 UUID 列（USER_DB `user_id`、Apple `appAccountToken`）继续用平台 `crypto.randomUUID()`，不引第三方库。" +
        "真要换底层实现，只能包在 shared-kernel 里，消费方仍只见 `newUlid()`。",
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? DEFAULT_ALLOW;
    const filename = context.filename ?? context.getFilename();
    if (isAllowed(filename, allow)) return {};

    const check = (node, sourceNode) => {
      const lib = bannedIdLib(literalSource(sourceNode));
      if (lib) context.report({ node, messageId: "directIdLib", data: { lib } });
    };

    return {
      // `import … from "uuid"` / `import type … from "uuid"`（类型 import 同咬：耦合的是库，不是运行时）。
      ImportDeclaration(node) {
        check(node.source, node.source);
      },
      // `export { v4 } from "uuid"` / `export * from "ulid"`——re-export 是换个名字放行，同咬。
      ExportNamedDeclaration(node) {
        if (node.source) check(node.source, node.source);
      },
      ExportAllDeclaration(node) {
        check(node.source, node.source);
      },
      // `await import("nanoid")`
      ImportExpression(node) {
        check(node.source, node.source);
      },
      // `require("uuid")`（配置脚本 / CJS 残留）。
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments[0]
        ) {
          check(node.arguments[0], node.arguments[0]);
        }
      },
    };
  },
};

export const noDirectIdLibPlugin = {
  rules: { "no-direct-id-lib": noDirectIdLib },
};
