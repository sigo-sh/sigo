const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);
const ERROR_SHAPE_PROPERTIES = new Set(["name", "code", "message"]);
const STRING_SNIFF_METHODS = new Set(["includes", "startsWith", "endsWith", "match", "search"]);

function unchain(node) {
  return node?.type === "ChainExpression" ? node.expression : node;
}

function memberPropertyName(node) {
  const member = unchain(node);
  if (member?.type !== "MemberExpression") return null;
  if (member.computed) {
    return member.property.type === "Literal" ? member.property.value : null;
  }
  return member.property.type === "Identifier" ? member.property.name : null;
}

function isErrorLike(node) {
  const expression = unchain(node);
  if (expression?.type === "Identifier") {
    return /^(?:error|err|cause|failure|exception|reason)$/i.test(expression.name);
  }
  return expression?.type === "MemberExpression" && memberPropertyName(expression) === "error";
}

function isRawErrorShape(node) {
  const member = unchain(node);
  return (
    member?.type === "MemberExpression" &&
    ERROR_SHAPE_PROPERTIES.has(memberPropertyName(member)) &&
    isErrorLike(member.object)
  );
}

function isShapeMember(node) {
  const member = unchain(node);
  return (
    member?.type === "MemberExpression" && ERROR_SHAPE_PROPERTIES.has(memberPropertyName(member))
  );
}

function isWalletShapeComparison(shape, other) {
  const property = memberPropertyName(shape);
  if (other?.type !== "Literal") return false;
  if (property === "code") return other.value === 4001;
  if (property === "name") return typeof other.value === "string" && /Error$/.test(other.value);
  return (
    property === "message" &&
    typeof other.value === "string" &&
    /reject|denied|chain|deposit|agent|nonce|contract wallet/i.test(other.value)
  );
}

const noRawWalletErrorShape = {
  meta: {
    type: "problem",
    docs: { description: "壳层钱包错误只能消费 account domain 发布的 WalletErrorKind" },
    schema: [],
    messages: {
      rawShape:
        "禁在壳层判断钱包错误的 name/code/message：统一调用 @sigla/account 的 classifyWalletError，再消费闭合 WalletErrorKind。",
    },
  },
  create(context) {
    return {
      BinaryExpression(node) {
        if (!EQUALITY_OPERATORS.has(node.operator)) return;
        const hit =
          isRawErrorShape(node.left) ||
          isRawErrorShape(node.right) ||
          (isShapeMember(node.left) && isWalletShapeComparison(node.left, node.right)) ||
          (isShapeMember(node.right) && isWalletShapeComparison(node.right, node.left));
        if (hit) {
          context.report({ node, messageId: "rawShape" });
        }
      },
      CallExpression(node) {
        const callee = unchain(node.callee);
        if (callee?.type !== "MemberExpression") return;
        const receiver = unchain(callee.object);
        const isRegexTest =
          callee.object.type === "Literal" &&
          callee.object.regex != null &&
          memberPropertyName(callee) !== null &&
          (memberPropertyName(callee) === "test" || memberPropertyName(callee) === "exec");
        const hasShapeArgument =
          isRegexTest && node.arguments.some((argument) => isShapeMember(argument));
        const isShapeSniff =
          isShapeMember(receiver) && STRING_SNIFF_METHODS.has(memberPropertyName(callee));
        if (isShapeSniff || hasShapeArgument) {
          context.report({ node, messageId: "rawShape" });
        }
      },
      SwitchStatement(node) {
        if (isRawErrorShape(node.discriminant)) {
          context.report({ node: node.discriminant, messageId: "rawShape" });
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || !isErrorLike(node.init)) return;
        const hasRawShape = node.id.properties.some(
          (property) =>
            property.type === "Property" &&
            property.key.type === "Identifier" &&
            ERROR_SHAPE_PROPERTIES.has(property.key.name),
        );
        if (hasRawShape) context.report({ node: node.id, messageId: "rawShape" });
      },
      IfStatement(node) {
        if (isRawErrorShape(node.test)) context.report({ node: node.test, messageId: "rawShape" });
      },
    };
  },
};

export const walletErrorShape = {
  rules: { "no-raw-wallet-error-shape": noRawWalletErrorShape },
};
