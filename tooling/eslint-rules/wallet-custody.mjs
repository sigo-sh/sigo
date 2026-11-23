// wallet-custody.mjs — 钱包托管判别式的纪律闸（#108，定案 #86；值域见 ADR-0207 §1）。
//
// #107 把「这个钱包是托管的还是自持的」从散在两壳与 domain 的 15 处 `walletClientType === "privy"`
// 收敛成 `SessionWallet.custody` 单枚举 + 一组具名谓词。收敛是一次性动作，**长回来是持续压力**：
// 下一个 session 手上有个 `SessionWallet`、想知道能不能静默签，最短路径永远是 `w.custody === "local"`。
// 第一条规则把「读法必须经谓词」从口头约定变成结构上不可复发；
// 第二条（SIGLA-1489 / SIGLA-1706）把已退役的词汇——旧值 `embedded` / `social` / `external`、
// Privy 专有的 `walletIndex`——钉死在仓外。
// （原第三条 `no-privy-string-sniff` 随 Privy 整体退役删除，SIGLA-1706：仓内已无任何包依赖 Privy SDK，
//   `walletClientType` 这份上游词汇没有了产生源；Privy 若要回来得先过新 ADR，届时再按新适配边界立闸。）
//
// 为什么是本地插件而不是 `no-restricted-syntax` 选择器：
//   ① flat config 同 rule key 后者**整体替换**前者——`no-restricted-syntax` 在本仓已被 block 11 /
//      11c / 11d / 12a 四处覆写（且严重度 error/warn 不一），再塞一个带白名单的覆盖块必然打翻其中一份；
//   ② 白名单是**按路径**的，`no-restricted-syntax` 只能靠新开 config 块表达，正好撞上 ①；
//   ③ 独立 ruleId 让红绿环（scripts/wallet-custody-fixtures.mjs）能精确断言是**这条**规则咬的，
//      而不是 `no-restricted-syntax` 这个大杂烩里的某一条。
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");

// 白名单锚点：仓库根由本文件位置推出，**不用 `context.cwd`**——`pnpm lint` 是 turbo 逐包跑的，
// cwd 会是 `packages/uikit` 之类，拿它算相对路径会让白名单在部分调用方式下静默失效。
const REPO_ROOT = toPosix(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));

/** `custody` 判别式的合法读处（相对仓库根）。`/` 结尾 = 目录前缀，否则精确匹配单文件。 */
const DEFAULT_CUSTODY_ALLOW = [
  // 能力谓词的家：signsSilently / needsChainSwitch / canExportPrivateKey / canSpendOutsideApp。
  "contexts/account/src/domain/walletCapabilities.ts",
];

/**
 * 允许出现 `walletIndex` 的文件（相对仓库根）：它曾是 Privy `ConnectedWallet.walletIndex` 的 SDK 字段，
 * 随 Privy 适配器一起删除（SIGLA-1706）⇒ 白名单清空，仓内零处可读。保留 `allow` 选项只为红绿环与将来的真适配器。
 */
const DEFAULT_RETIRED_ALLOW = [];

const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);

/** 文件是否落在白名单内（精确文件 或 `/` 结尾的目录前缀），按仓库根锚定。 */
function isAllowed(filename, allow) {
  const rel = toPosix(path.relative(REPO_ROOT, filename));
  // 跑到仓库外（`..` 开头 / 绝对路径）一律不豁免——白名单指的是仓库里那几个确定位置。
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

/** 剥掉可选链外壳：`w?.custody` 在 ESTree 里是 ChainExpression(MemberExpression)。 */
function unchain(node) {
  return node?.type === "ChainExpression" ? node.expression : node;
}

/** `x.custody` / `x?.custody` / `x["custody"]`？ */
function isCustodyMember(node) {
  const inner = unchain(node);
  if (inner?.type !== "MemberExpression") return false;
  return inner.computed
    ? inner.property.type === "Literal" && inner.property.value === "custody"
    : inner.property.type === "Identifier" && inner.property.name === "custody";
}

/**
 * 判别式的取值字面量——`WalletCustody` 全值域（ADR-0177 / ADR-0207：`local` / `phone`）。
 * 值域扩了而这里不扩，新值的裸比较就整片漏网。
 */
const CUSTODY_VALUES = new Set(["local", "phone"]);

/**
 * 已退役的取值：`no-retired-custody-vocabulary` 在全仓（含测试）咬它。
 * `embedded`（SIGLA-1489 删）；`social`（Privy TEE 托管）/ `external`（外部钱包）随 Web 删 Privy 与外部钱包登录退役
 * （SIGLA-1706，ADR-0202 §3 / ADR-0207 §8）。
 */
const RETIRED_CUSTODY_VALUES = new Set(["embedded", "social", "external"]);

function isCustodyValue(node) {
  return node?.type === "Literal" && CUSTODY_VALUES.has(node.value);
}

/** 解构出来的 `custody` 标识符——`const { custody } = w` 之后的比较仍是裸读。 */
function isCustodyIdentifier(node) {
  return node?.type === "Identifier" && node.name === "custody";
}

const noBareCustodyComparison = {
  meta: {
    type: "problem",
    docs: {
      description:
        "`custody` 判别式只准在 walletCapabilities（+ master/agent 两处选取池）里读，调用点一律走具名谓词",
    },
    schema: allowSchema,
    messages: {
      bareCustody:
        "禁把 `custody` 判别式与取值字面量裸比较（#107 / 定案 #86）：调用点该读的是**意图**不是实现。" +
        "能不能静默签 → `signsSilently(w)`；签前要不要切链 → `needsChainSwitch(w)`；" +
        "露不露私钥导出入口 → `canExportPrivateKey(w)`；" +
        "外链收到的钱用户能否在 App 外动用（提现目的地是否固定为已连钱包）→ `canSpendOutsideApp(w)`" +
        "（均由 @sigla/account 的 `.` 门发布）。" +
        "真出现新的能力就去 contexts/account/src/domain/walletCapabilities.ts 加谓词——" +
        "把判据留在那一个文件里，将来「app 托管但有活动链」这类钱包出现时调用点一行不动。",
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? DEFAULT_CUSTODY_ALLOW;
    const filename = context.filename ?? context.getFilename();
    if (isAllowed(filename, allow)) return {};

    return {
      // 只咬「判别式 vs 取值字面量」这一形状。两个判别式之间的**值比较**（`a.custody === b.custody`）
      // 谓词表达不了，咬它只会逼下一个人去放宽白名单或编一条假谓词。代价是 `const E = "local"` 这类
      // 别名绕过抓不到——那是刻意规避，不是「最短路径」，交 review。
      BinaryExpression(node) {
        if (!EQUALITY_OPERATORS.has(node.operator)) return;
        const hit =
          (isCustodyMember(node.left) && isCustodyValue(node.right)) ||
          (isCustodyValue(node.left) && isCustodyMember(node.right)) ||
          (isCustodyIdentifier(node.left) && isCustodyValue(node.right)) ||
          (isCustodyValue(node.left) && isCustodyIdentifier(node.right));
        if (hit) context.report({ node, messageId: "bareCustody" });
      },
      // `switch (w.custody)` 是同一件事换个语法外壳——不抓等于留个大门。
      SwitchStatement(node) {
        if (isCustodyMember(node.discriminant) || isCustodyIdentifier(node.discriminant)) {
          context.report({ node: node.discriminant, messageId: "bareCustody" });
        }
      },
    };
  },
};

/** `{ custody: … }` 的属性键？ */
function isCustodyKey(node) {
  return (
    node.type === "Property" &&
    !node.computed &&
    ((node.key.type === "Identifier" && node.key.name === "custody") ||
      (node.key.type === "Literal" && node.key.value === "custody"))
  );
}

const isRetiredCustodyValue = (node) =>
  node?.type === "Literal" && RETIRED_CUSTODY_VALUES.has(node.value);

const noRetiredCustodyVocabulary = {
  meta: {
    type: "problem",
    docs: {
      description:
        "已退役的托管词汇（`custody` 旧值 `embedded` / `social` / `external`、`walletIndex`）不准回到仓内（SIGLA-1489 / SIGLA-1706）",
    },
    schema: allowSchema,
    messages: {
      retiredCustody:
        '`custody` 旧值已删除：`"embedded"`（SIGLA-1489）、`"social"`（Privy TEE 托管）与 `"external"`（外部钱包）' +
        '（SIGLA-1706，ADR-0202 §3 / ADR-0207 §8）。现役值域只有 `"local"`（本机密钥金库 / DEV 本地签名器）' +
        '与 `"phone"`（Web 扫码配对手机）。测试夹具改用现役值。',
      retiredWalletIndex:
        "`walletIndex` 已从发布语言删除（SIGLA-1489）：它是 Privy 专有序号，Privy 适配器已随 Privy 退役删除" +
        "（SIGLA-1706），仓内不再有任何读处。",
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? DEFAULT_RETIRED_ALLOW;
    const filename = context.filename ?? context.getFilename();
    const walletIndexAllowed = isAllowed(filename, allow);
    const isCustodyRead = (n) => isCustodyMember(n) || isCustodyIdentifier(n);

    return {
      // `{ custody: "embedded" }` —— 造 SessionWallet / 测试夹具的那一处。
      Property(node) {
        if (isCustodyKey(node) && isRetiredCustodyValue(node.value)) {
          context.report({ node: node.value, messageId: "retiredCustody" });
        }
      },
      // `w.custody === "embedded"` / `custody !== "embedded"` —— 白名单文件也不放过，旧值已无处可读。
      BinaryExpression(node) {
        if (!EQUALITY_OPERATORS.has(node.operator)) return;
        if (
          (isCustodyRead(node.left) && isRetiredCustodyValue(node.right)) ||
          (isRetiredCustodyValue(node.left) && isCustodyRead(node.right))
        ) {
          context.report({ node, messageId: "retiredCustody" });
        }
      },
      // `w.custody = "embedded"`
      AssignmentExpression(node) {
        if (isCustodyRead(node.left) && isRetiredCustodyValue(node.right)) {
          context.report({ node: node.right, messageId: "retiredCustody" });
        }
      },
      // `switch (w.custody) { case "embedded": … }`
      SwitchStatement(node) {
        if (!isCustodyRead(node.discriminant)) return;
        for (const c of node.cases) {
          if (isRetiredCustodyValue(c.test))
            context.report({ node: c.test, messageId: "retiredCustody" });
        }
      },
      // 标识符形态（属性键 / 成员访问 / 解构 / 参数名）一网打尽；字符串形态 `w["walletIndex"]` 同咬。
      Identifier(node) {
        if (!walletIndexAllowed && node.name === "walletIndex") {
          context.report({ node, messageId: "retiredWalletIndex" });
        }
      },
      Literal(node) {
        if (!walletIndexAllowed && node.value === "walletIndex") {
          context.report({ node, messageId: "retiredWalletIndex" });
        }
      },
    };
  },
};

export const walletCustody = {
  rules: {
    "no-bare-custody-comparison": noBareCustodyComparison,
    "no-retired-custody-vocabulary": noRetiredCustodyVocabulary,
  },
};
