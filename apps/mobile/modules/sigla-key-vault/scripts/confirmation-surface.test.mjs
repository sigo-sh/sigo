// 原生确认面的入参面守卫（iOS SIGLA-1502 / Android SIGLA-1503）：JS 能交给确认档签名的只有地址 + 整批 payload，外加
// 配对登录批的非签名上下文（ADR-0208 §3，字段钉死、只随 Rust 判定的配对登录批渲染）；签名内容只从 Rust preview × 编译期
// 文案构造。Swift / Kotlin 没有单测宿主，这里按源码形态断言，拦「顺手加个 title 参数」。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const IOS_DIR = join(import.meta.dirname, "..", "ios");
const ANDROID_DIR = join(
  import.meta.dirname,
  "..",
  "android",
  "src",
  "main",
  "java",
  "pro",
  "sigla",
  "keyvault",
);

function swift(name) {
  return readFileSync(join(IOS_DIR, name), "utf8");
}

function kotlin(name) {
  return readFileSync(join(ANDROID_DIR, name), "utf8");
}

/** `class <name> : Record { … }` 里的 `@Field val` 名。 */
function kotlinRecordFields(source, name) {
  const body = new RegExp(`class ${name} : Record \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1];
  if (body === undefined) throw new Error(`missing Record ${name}`);
  return [...body.matchAll(/@Field val (\w+)/g)].map((match) => match[1] ?? "");
}

/**
 * `message` / `requestId` 是 Sigla 用户登录步骤的 payload（iOS SIGLA-1630 / Android SIGLA-1702）；构建环境不是入参，原生从包内配置读。
 * 末两项是 Sigla Bot 委托授权的 attestation（SIGLA-1828）：服务端请求原文 + 签名，由 Rust 验签，不进任何渲染。
 */
const STEP_FIELDS = [
  "kind",
  "typedDataJson",
  "transaction",
  "intent",
  "message",
  "requestId",
  "authorizationJson",
  "attestation",
];
/** 配对登录的非签名上下文（ADR-0208 §3）：只这几项，原生面标注来源。 */
const PAIRING_CONTEXT_FIELDS = [
  "computer",
  "city",
  "sameNetwork",
  "accountName",
  "replacedComputer",
  "replacedAgentName",
];
/** 两端的内容构造都拒：非配对登录批带上下文、签了设备 agent 却与报来的顶替对象名不一致。 */
const PAIRING_CONTEXT_REJECTIONS = [
  "pairing context on a batch that is not a pairing login",
  "replaced agent name does not match the signed device agent",
];
const TRANSACTION_FIELDS = [
  "chainId",
  "nonce",
  "gasLimit",
  "maxFeePerGas",
  "maxPriorityFeePerGas",
  "to",
  "value",
  "data",
];
const INTENT_FIELDS = [
  "chainId",
  "amount",
  "maxFee",
  "nonce",
  "gasLimit",
  "maxFeePerGas",
  "maxPriorityFeePerGas",
];

/** `struct <name>: Record { … }` 里的 `@Field var` 名。 */
function recordFields(source, name) {
  const body = new RegExp(`struct ${name}: Record \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1];
  if (body === undefined) throw new Error(`missing Record ${name}`);
  return [...body.matchAll(/@Field var (\w+)/g)].map((match) => match[1] ?? "");
}

describe("iOS confirmAndSign 入参面", () => {
  const module = swift("SiglaKeyVaultModule.swift");

  it("JS 入口只收地址、整批步骤与可空的配对上下文", () => {
    expect(module).toContain(
      "(address: String, steps: [BatchStepInput], pairing: PairingContextInput?, promise: Promise) in",
    );
  });

  it("步骤 Record 只有 payload 字段，配对上下文 Record 字段钉死", () => {
    expect(recordFields(module, "BatchStepInput")).toEqual(STEP_FIELDS);
    expect(recordFields(module, "PairingContextInput")).toEqual(PAIRING_CONTEXT_FIELDS);
    expect(recordFields(module, "EvmTransactionInput")).toEqual(TRANSACTION_FIELDS);
    expect(recordFields(module, "CctpDepositIntentInput")).toEqual(INTENT_FIELDS);
  });

  it("登录步骤的构建环境只从 Info.plist 读，JS 无从指定", () => {
    expect(module).toContain(
      'Bundle.main.object(forInfoDictionaryKey: "SiglaUserAuthEnvironment")',
    );
    expect(module).not.toMatch(/@Field var environment/);
  });

  it("确认面内容只由 Rust preview、原生文案与原生 agent 判定构造", () => {
    const content = swift("SigningConfirmationContent.swift");
    expect(content).toContain(
      "previews: [ConfirmationPreview], strings: NativeSigningStrings, isLocalAgent: (String) -> Bool,\n    pairingContext: PairingContext?",
    );
    for (const reason of PAIRING_CONTEXT_REJECTIONS) expect(content).toContain(reason);
    expect(swift("SigningConfirmationWindow.swift")).toContain(
      "static func confirm(_ content: ConfirmationContent) throws -> LAContext",
    );
    const service = swift("KeyVaultService.swift");
    expect(service).toContain("previews: prepared.steps().map { ConfirmationPreview($0.preview) }");
    expect(service).toContain(".forLocale(Locale.preferredLanguages.first");
  });

  it("通用样式首屏只由 Rust 摘要构造，缺摘要失败关闭（ADR-0250）", () => {
    const content = swift("SigningConfirmationContent.swift");
    expect(content).toContain(
      'throw ConfirmationContentError(missing: "\\(preview.action).summary")',
    );
    expect(content).not.toMatch(/\.bot\b|BotConfirmation/);
    expect(swift("KeyVaultService.swift")).toContain(
      "summary: preview.summary.map(IntentSummary.init)",
    );
  });

  it("签名会话已从 iOS 壳删除", () => {
    for (const file of readdirSync(IOS_DIR).filter((name) => name.endsWith(".swift"))) {
      expect(swift(file), file).not.toMatch(
        /SigningSession|openSigningSession|closeSigningSession/,
      );
    }
  });
});

describe("Android confirmAndSign 入参面", () => {
  const module = kotlin("SiglaKeyVaultModule.kt");

  it("JS 入口只收地址、整批步骤与可空的配对上下文", () => {
    expect(module).toContain(
      'AsyncFunction("confirmAndSign") Coroutine { address: String, steps: List<BatchStepInput>, pairing: PairingContextInput? ->',
    );
  });

  it("步骤 Record 只有 payload 字段，配对上下文 Record 字段钉死（与 iOS 同表）", () => {
    expect(kotlinRecordFields(module, "BatchStepInput")).toEqual(STEP_FIELDS);
    expect(kotlinRecordFields(module, "PairingContextInput")).toEqual(PAIRING_CONTEXT_FIELDS);
    expect(kotlinRecordFields(module, "EvmTransactionInput")).toEqual(TRANSACTION_FIELDS);
    expect(kotlinRecordFields(module, "CctpDepositIntentInput")).toEqual(INTENT_FIELDS);
  });

  it("登录步骤的构建环境只从 manifest meta-data 读，JS 无从指定（SIGLA-1702）", () => {
    expect(module).toContain('"pro.sigla.keyvault.USER_AUTH_ENVIRONMENT"');
    expect(module).toContain("BatchStep.SiweLogin(login, challenge, loginEnvironment())");
    expect(module).not.toMatch(/@Field val environment/);
  });

  it("确认面内容只由 Rust preview、原生文案与原生 agent 判定构造", () => {
    const content = kotlin("SigningConfirmationContent.kt");
    expect(content).toContain(
      "previews: List<ConfirmationPreview>,\n    strings: NativeSigningStrings,\n    isLocalAgent: (String) -> Boolean,\n    pairingContext: PairingContext?,",
    );
    for (const reason of PAIRING_CONTEXT_REJECTIONS) expect(content).toContain(reason);
    const activity = kotlin("SigningConfirmationActivity.kt");
    expect(activity).toContain(
      "suspend fun confirm(host: Activity, content: ConfirmationContent, cipher: Cipher): Cipher",
    );
    // Intent 只带一次性 token，没有任何内容 extra
    expect([...activity.matchAll(/putExtra\(/g)]).toHaveLength(1);
    const service = kotlin("KeyVaultService.kt");
    expect(service).toContain(
      "previews = prepared.steps().map { it.preview.toConfirmationPreview() }",
    );
    expect(service).toContain("NativeSigningStrings.forLocale(Resources.getSystem()");
  });

  it("通用样式首屏只由 Rust 摘要构造，缺摘要失败关闭（ADR-0250，与 iOS 同规则）", () => {
    const content = kotlin("SigningConfirmationContent.kt");
    expect(content).toContain('throw ConfirmationContentException("${preview.action}.summary")');
    expect(content).not.toMatch(/BotConfirmation|val bot\b/);
    expect(kotlin("KeyVaultService.kt")).toContain("summary = summary?.toIntentSummary()");
  });

  it("防截屏 / 防覆盖在 Activity 上", () => {
    const activity = kotlin("SigningConfirmationActivity.kt");
    expect(activity).toContain("window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)");
    expect(activity).toContain("filterTouchesWhenObscured = true");
    expect(activity).toContain("FLAG_WINDOW_IS_PARTIALLY_OBSCURED");
    expect(activity).toContain("window.setHideOverlayWindows(true)");
  });

  it("签名会话与单条确认档签名已从 Android 壳删除", () => {
    for (const file of readdirSync(ANDROID_DIR).filter((name) => name.endsWith(".kt"))) {
      expect(kotlin(file), file).not.toMatch(
        /SigningSession|openSigningSession|closeSigningSession|signEvmTransaction|previewTypedData|previewEvmTransaction/,
      );
    }
  });
});

describe("详情折叠区的 agent 名（SIGLA-1937）", () => {
  it("两壳都把 approveAgent 的 agentName 去掉 ` valid_until <ms>` 后缀再显示", () => {
    const ios = swift("SigningConfirmationContent.swift");
    expect(ios).toContain(
      'case (approveAgent, "agentName"):\n        // wire 名带 ` valid_until <ms>` 有效期后缀，详情里只显示名字本身（SIGLA-1937）\n        row = row.replacingValue(agentNameWithoutExpiry(field.value))',
    );
    expect(ios).toContain('name.range(of: " valid_until ", options: .backwards)');
    const android = kotlin("SigningConfirmationContent.kt");
    expect(android).toContain(
      'preview.action == APPROVE_AGENT && name == "agentName" -> row.replacingValue(agentNameWithoutExpiry(value))',
    );
    expect(android).toContain('Regex(" valid_until [0-9]{13}$")');
  });
});
