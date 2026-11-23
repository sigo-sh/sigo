import Foundation

// 原生确认面的展示内容（SIGLA-1502）：Rust `SigningPreview` × 编译期文案 → 逐行要渲染的文本。纯函数、不碰 UIKit，
// 签名内容只来自 Rust preview 与原生自己的判定（agent 是否本机静默 key），JS 没有任何字段能流进签名行（父票决策 1 / 6）。
// 唯一例外是配对登录批（ADR-0208 §3，修订 ADR-0178）：JS 可递入非签名上下文（电脑名 / 位置 / 网络 / 顶替对象 / 本机账户名），
// 只在 Rust 判定为 `PreviewNote.pairingLogin` 的批上渲染、标注来源，不与签名字段混排；其余批带上下文即拒。
// Sigla Bot 委托授权批（SIGLA-1828，ADR-0188 §2.4 步骤 5）只认 Rust 的 `PreviewNote.botAgentAuthorization`（attestation 已验签）：
// 换 bot 专属文案、不以原始地址作主信息，签名全字段收进默认折叠的签名详情；JS 无任何字段能触发这一样式。
// 通用样式（ADR-0250，SIGLA-2095）：首屏 = Rust `PreviewSummary`（意图 / 金额 / 流向 / 目的地址 / 风险档）× 编译期文案，
// 不做字符串插值——标题是固定文案，金额与地址各自是独立 label；原始字段全部收进默认折叠的「Signature details」。
// 电脑发来的待签请求带的电脑上下文只渲染成「发起方」卡并标注来源，不与签名内容混排。
// 展示规则：值原样取 Rust 字符串（金额不换算、不截断）；20 字节地址按 4 位分组全长显示（Rust 已给 EIP-55 形态）；
// 只有枚举 / 布尔与空串哨兵改写成文案。任何动作 / 字段查不到文案 ⇒ 抛错，整个确认面不亮（失败关闭）。

/// 一步 preview 的原生形态（由 UniFFI 的 `SigningPreview` 转来；拆开是为了让本文件不依赖生成绑定、可独立编译测试）。
struct ConfirmationPreview {
  let action: String
  let chainId: UInt64
  let fields: [(name: String, value: String)]
  /// `PreviewNote.ownHyperEvmDestination`：SendAsset 转到签名者自己的 HyperEVM 地址。
  let ownHyperEvmDestination: Bool
  /// `PreviewNote.pairingLogin`：整批是扫码配对登录（只挂在登录步骤上）。
  let pairingLogin: PairingLoginNote?
  /// `PreviewNote.botAgentAuthorization`：这一步是 attestation 已验签的 Sigla Bot 委托授权。
  let botAuthorization: BotAuthorizationNote?
  /// `PreviewNote.agentRemoval`：同名 approveAgent 指向零地址 = 移除这把 agent（SIGLA-1394）。
  var agentRemoval: Bool = false
  /// Rust `SigningPreview.summary`：确认档每一步都有（静默档没有，不进确认面）。
  var summary: IntentSummary?
}

/// Rust `PreviewSummary` 的原生形态（拆开的理由同 `ConfirmationPreview`）。原生端不对其做任何金融算术。
struct IntentSummary: Equatable {
  enum Intent: Equatable {
    case signIn, createAccountAndSignIn, enableTrading, authorizeDeviceAgent, authorizeBot, revokeBot, removeAgent, approveBuilderFee
    case withdrawUsdc, withdrawUsdcCctp, sendSpotToken, sendAsset, transferToOwnHyperEvm
    case transferBetweenPerpsAndSpot, stakingDeposit, stakingWithdraw, delegate, undelegate
    case linkStakingAccount, changeAccountMode, depositUsdc, approveUsdcForCoreDeposit
    case depositUsdcToCore, moveHypeToCore
  }
  enum Risk: Int, Comparable, Equatable {
    case low = 0, fundsOut, grantOrIrreversible
    static func < (lhs: Risk, rhs: Risk) -> Bool { lhs.rawValue < rhs.rawValue }
  }
  enum Endpoint: Equatable { case hyperliquid, perps, spot, staking, validator, arbitrum, hyperEvm }
  struct Amount: Equatable {
    let value: String
    let unit: String
  }

  let intent: Intent
  let risk: Risk
  /// 人类可读金额与单位（Rust 已换算），各自是独立 label。
  let amount: Amount?
  let from: Endpoint?
  let to: Endpoint?
  /// EIP-55 目的地址 / 被授权者 / validator / 对端账户。
  let destination: String?
}

/// Rust 验签后给出的 Bot 授权摘要（`PreviewNote.botAgentAuthorization` 的原生形态）。
struct BotAuthorizationNote: Equatable {
  enum Kind: Equatable { case activate, rotate, revoke }
  let kind: Kind
  let validUntilMs: UInt64
}

/// Rust 从签名内容推出的配对登录摘要（`PairingLoginSummary` 的原生形态）。
struct PairingLoginNote: Equatable {
  /// 签名者（EIP-55）。
  let account: String
  /// 授权给电脑的设备 agent 名（不含 ` valid_until` 后缀）；未入金的批只有登录，为 nil。
  let agentName: String?
}

/// 配对登录的非签名上下文（ADR-0208 §3）：server 报来的电脑信息与顶替对象 + 本机账户名，经 JS 传入。
/// 全部可缺：缺了降级成「未知」，不阻断签名。Rust 不为其背书，原生面标注来源。
struct PairingContext: Equatable {
  var computer: String?
  var city: String?
  /// 与本机同一出口 IP；nil = 不知道（按异网警示）。
  var sameNetwork: Bool?
  /// 本机给这个账户起的名字：与 Rust 给的地址分两行展示，不混在同一字段里。
  var accountName: String?
  var replacedComputer: String?
  /// 顶替对象的 agent 名：批里签了设备 agent 时必须与 Rust 摘要里的名字一致，否则整批拒。
  var replacedAgentName: String?
}

/// 配对样式一屏（ADR-0208 §3）。签名全字段仍在 `ConfirmationContent.steps`，收进默认折叠的「签名详情」。
struct PairingConfirmation: Equatable {
  /// 电脑卡：名称 / 位置与网络 / 异网警示 / 来源标注（这一块全是非签名上下文）。
  let computer: String
  let location: String
  let locationIsWarning: Bool
  let checkComputer: String?
  let reportedBy: String
  let accountLabel: String
  let accountName: String?
  /// 短地址（`0x7a3f…9c2e`），全长在签名详情里。
  let accountAddress: String
  let replacement: PairingReplacement?
  /// 范围卡：可交易 / 未入金由 Rust 摘要推出；不能提现转账、30 天是策略钉死的固定事实（agent 无提现权、到期 30 天 ± 10 min）。
  let scope: [PairingScopeLine]
  let detailsTitle: String
}

struct PairingReplacement: Equatable {
  let label: String
  let computer: String
  let reason: String
}

struct PairingScopeLine: Equatable {
  enum Kind: Equatable { case allowed, denied, duration }
  let kind: Kind
  let text: String
}

struct ConfirmationRow: Equatable {
  /// Rust 字段原文名（a11y id 用）；合成行（链 ID）为 `chainId`。
  let field: String
  let label: String
  let value: String
  /// 地址 / 数字用等宽体。
  let monospaced: Bool
  /// 值下方的补充说明（如「本机交易 agent」、被改写成文案的地址原文）。
  let caption: String?
  /// caption 是否按警示色渲染。
  let captionIsWarning: Bool
}

struct ConfirmationStep: Equatable {
  let title: String
  let rows: [ConfirmationRow]
  /// 红色警示（授权外部设备 / staking 关联不可撤销）。
  let warnings: [String]
}

/// 通用意图样式一屏（ADR-0250 §1）。每个字段都是独立 label：没有任何一处把 Rust 的值拼进文案。
struct IntentScreen: Equatable {
  let risk: IntentSummary.Risk
  /// SF Symbol 名。
  let icon: String
  let title: String
  let amount: IntentAmount?
  let flow: IntentFlow?
  let requester: RequesterCard?
  let destination: IntentDestination?
  let facts: [IntentFact]
  let scope: [PairingScopeLine]
  let warning: IntentWarning?
  let batch: IntentBatch?
  let detailsTitle: String
  let vaultName: String
  let expiresIn: String
}

struct IntentAmount: Equatable {
  let value: String
  let unit: String
}

struct IntentFlow: Equatable {
  let from: String
  let to: String
}

/// 发起方卡：电脑上报的非签名上下文（ADR-0250 §5），来源标注是编译期文案。
struct RequesterCard: Equatable {
  let computer: String
  let location: String
  let locationIsWarning: Bool
  let reportedBy: String
}

/// 目的地址卡：`groups` 按 4 位分组（首组含 `0x`），首末组加重；全长不省略。
struct IntentDestination: Equatable {
  let label: String
  let groups: [String]
}

struct IntentFact: Equatable {
  let label: String
  let value: String
}

struct IntentWarning: Equatable {
  let title: String
  /// 说明句；没有就只显示标题。
  let body: String?
  /// 授权他人 / 不可撤销档用红色，资金离开档用警示橙。
  let isDanger: Bool
}

/// 批次步骤：「N 签名 · 一次 Face ID」，步骤标题是各动作的固定文案。
struct IntentBatch: Equatable {
  let title: String
  let count: String
  let caption: String
  let steps: [String]
}

struct ConfirmationContent: Equatable {
  let title: String
  /// 非 nil ⇒ 按配对样式渲染（`steps` 收进签名详情）。
  let pairing: PairingConfirmation?
  /// 非 nil ⇒ 按通用意图样式渲染（`steps` 收进签名详情）。与 `pairing` 互斥。
  let intent: IntentScreen?
  /// 「第 n / N 步」的前缀词；一步的批不显示步号。
  let stepLabel: String
  let steps: [ConfirmationStep]
  let confirm: String
  let cancel: String
  /// 系统认证面的说明（LAContext.localizedReason）。
  let presenceReason: String
}

struct ConfirmationContentError: Error, Equatable {
  /// 缺文案的动作或 `动作.字段`。
  let missing: String
}

/// JS 递入的配对上下文与签名内容对不上：不是配对登录批却带了上下文 / 顶替对象的 agent 名与签的不一致。
struct PairingContextError: Error, Equatable {
  let reason: String
}

enum ConfirmationContentBuilder {
  private static let approveAgent = "HyperliquidTransaction:ApproveAgent"
  private static let linkStakingUser = "HyperliquidTransaction:LinkStakingUser"
  private static let sendAsset = "HyperliquidTransaction:SendAsset"
  private static let userSetAbstraction = "HyperliquidTransaction:UserSetAbstraction"
  private static let hyperliquidPrefix = "HyperliquidTransaction:"

  /// 上下文里单个字段的展示上限（字符）：报来的名字只是标签，超长截断，防止挤掉签名内容或伪造多行文案。
  private static let contextMaxLength = 48

  static func build(
    previews: [ConfirmationPreview], strings: NativeSigningStrings, isLocalAgent: (String) -> Bool,
    pairingContext: PairingContext?, formatDate: (UInt64) -> String = defaultDate
  ) throws -> ConfirmationContent {
    let note = previews.lazy.compactMap(\.pairingLogin).first
    // 配对样式要两边都在：Rust 判定（签名内容）+ JS 递入上下文（这是电脑配对，不是本机自己的登录）。本机 users 登录签的
    // `[siweLogin]` 与未入金的配对批逐字节相同，Rust 分不出，无上下文即按普通样式展示。上下文里的字段可缺，缺了降级。
    var pairing: PairingConfirmation?
    if let note, let pairingContext {
      pairing = try pairingConfirmation(note, context: pairingContext, strings: strings)
    }
    let steps = try previews.map { try step($0, strings: strings, isLocalAgent: isLocalAgent) }
    if let pairing {
      return ConfirmationContent(
        title: strings.pairingTitle, pairing: pairing, intent: nil, stepLabel: strings.step, steps: steps,
        confirm: strings.pairingConfirm, cancel: strings.cancel, presenceReason: strings.presenceReason)
    }
    // 非配对批带电脑上下文 ⇒ 电脑发来的待签请求（ADR-0250 §5）：只渲染成发起方卡。账户名 / 顶替对象只属于配对登录。
    if let pairingContext, pairingContext.accountName != nil || pairingContext.replacedComputer != nil
      || pairingContext.replacedAgentName != nil
    {
      throw PairingContextError(reason: "pairing context on a batch that is not a pairing login")
    }
    let screen = try intentScreen(
      previews: previews, steps: steps, requester: pairingContext, strings: strings, formatDate: formatDate)
    return ConfirmationContent(
      title: screen.title, pairing: nil, intent: screen.screen, stepLabel: strings.step, steps: steps,
      confirm: screen.confirm, cancel: strings.cancel, presenceReason: strings.presenceReason)
  }

  /// 建号确认面（SIG-232，ADR-0362 §2）：新地址加进本机的那一次确认，确认即签发 Sigla 登录预授权。没有签名内容——首屏只有
  /// Rust 给的意图摘要（`accountCreationSummary`）× 编译期文案，「签名详情」不出现。摘要不是建号意图 ⇒ 失败关闭。
  static func accountCreation(summary: IntentSummary, strings: NativeSigningStrings) throws -> ConfirmationContent {
    guard summary.intent == .createAccountAndSignIn else {
      throw ConfirmationContentError(missing: "accountCreation.summary")
    }
    let preview = ConfirmationPreview(
      action: "accountCreation", chainId: 0, fields: [], ownHyperEvmDestination: false, pairingLogin: nil,
      botAuthorization: nil, summary: summary)
    let screen = try intentScreen(
      previews: [preview], steps: [], requester: nil, strings: strings, formatDate: defaultDate)
    return ConfirmationContent(
      title: screen.title, pairing: nil, intent: screen.screen, stepLabel: strings.step, steps: [],
      confirm: screen.confirm, cancel: strings.cancel, presenceReason: strings.presenceReason)
  }

  /// 通用样式：主意图取整批里风险档最高的一步（同档取最前），首屏全部来自它的 Rust 摘要 + 固定文案，其余步骤首屏只列标题。
  /// 批内风险档 ≥ FundsOut 的步骤至多一步（撤销批除外，只减权限），由 Rust `batch.rs` `check_composition` 保证（SIGLA-2116），
  /// 故首屏不会藏起第二笔资金外流 / 授权的金额与地址。
  /// 确认档的每一步 Rust 都给摘要；缺了就失败关闭，不退回字段平铺。
  private static func intentScreen(
    previews: [ConfirmationPreview], steps: [ConfirmationStep], requester: PairingContext?,
    strings: NativeSigningStrings, formatDate: (UInt64) -> String
  ) throws -> (screen: IntentScreen, title: String, confirm: String) {
    var primary: (index: Int, summary: IntentSummary)?
    for (index, preview) in previews.enumerated() {
      guard let summary = preview.summary else { throw ConfirmationContentError(missing: "\(preview.action).summary") }
      if primary == nil || summary.risk > primary!.summary.risk { primary = (index, summary) }
    }
    guard let primary else { throw ConfirmationContentError(missing: "summary") }
    let summary = primary.summary
    let preview = previews[primary.index]
    let texts = strings.intentTexts(summary.intent)

    var scope: [PairingScopeLine] = []
    var warning: IntentWarning?
    var facts: [IntentFact] = []
    switch summary.intent {
    case .signIn:
      scope = [
        PairingScopeLine(kind: .denied, text: strings.scopeSignInNoTrade),
        PairingScopeLine(kind: .duration, text: strings.scopeDuration30Days),
      ]
    case .createAccountAndSignIn:
      scope = [
        PairingScopeLine(kind: .denied, text: strings.scopeCreateAccountNoPermissions),
        PairingScopeLine(kind: .duration, text: strings.scopeDuration30Days),
      ]
    case .enableTrading:
      scope = [
        PairingScopeLine(kind: .allowed, text: strings.scopeEnableTradingTrade),
        PairingScopeLine(kind: .denied, text: strings.scopeNoFunds),
        PairingScopeLine(kind: .duration, text: strings.scopeDuration180Days),
      ]
    case .authorizeDeviceAgent:
      scope = [
        PairingScopeLine(kind: .allowed, text: strings.scopeDeviceTrade),
        PairingScopeLine(kind: .denied, text: strings.scopeNoFunds),
        PairingScopeLine(kind: .duration, text: strings.scopeDuration30Days),
      ]
      warning = IntentWarning(
        title: strings.warningGrantExternalTitle, body: strings.warningGrantExternalBody, isDanger: true)
    case .authorizeBot:
      scope = [
        PairingScopeLine(kind: .allowed, text: strings.botScopeTrade),
        PairingScopeLine(kind: .denied, text: strings.botScopeNoFunds),
      ]
      // 到期时刻来自 Rust 验签后的 Bot 授权摘要
      if let bot = preview.botAuthorization {
        scope.append(
          PairingScopeLine(kind: .duration, text: "\(strings.botScopeValidUntil) \(formatDate(bot.validUntilMs))"))
      }
    case .revokeBot:
      scope = [PairingScopeLine(kind: .denied, text: strings.botRevokeScope)]
    case .removeAgent:
      scope = [PairingScopeLine(kind: .denied, text: strings.scopeRemoveAgent)]
    case .linkStakingAccount:
      warning = IntentWarning(title: strings.warningLinkStakingTitle, body: strings.linkStakingWarning, isDanger: true)
    case .withdrawUsdc, .withdrawUsdcCctp:
      warning = IntentWarning(title: strings.warningWithdrawTitle, body: strings.warningWithdrawBody, isDanger: false)
    case .sendSpotToken, .sendAsset:
      warning = IntentWarning(title: strings.warningTransferTitle, body: strings.warningTransferBody, isDanger: false)
    case .transferToOwnHyperEvm:
      facts = [IntentFact(label: strings.destinationRecipient, value: strings.ownHyperEvmDestination)]
    case .changeAccountMode:
      // 新账户模式：取 Rust preview 的 `abstraction` 字段，枚举改写成固定文案
      if let field = preview.fields.first(where: { $0.name == "abstraction" }),
        let label = strings.label(forField: field.name, action: preview.action)
      {
        facts = [IntentFact(label: label, value: abstraction(field.value, strings: strings))]
      }
    case .approveBuilderFee, .transferBetweenPerpsAndSpot, .stakingDeposit, .stakingWithdraw, .delegate, .undelegate,
      .depositUsdc, .approveUsdcForCoreDeposit, .depositUsdcToCore, .moveHypeToCore:
      // 首屏没有额外的 scope / 警示；列全是为了新增意图时编译器逼着在这里表态
      break
    }

    let destination = summary.destination.map {
      IntentDestination(label: strings.destinationLabel(summary.intent), groups: addressGroups($0))
    }
    let flow: IntentFlow? =
      if let from = summary.from, let to = summary.to {
        IntentFlow(from: strings.flowLabel(from), to: strings.flowLabel(to))
      } else {
        nil
      }
    let batch: IntentBatch? =
      steps.count > 1
      ? IntentBatch(
        title: strings.batchSignatures, count: String(steps.count), caption: strings.batchOneFaceId,
        steps: steps.map(\.title))
      : nil
    let requesterCard = requester.map { makeRequesterCard($0, strings: strings) }
    let screen = IntentScreen(
      risk: summary.risk, icon: icon(summary.intent), title: texts.title,
      amount: summary.amount.map { IntentAmount(value: $0.value, unit: $0.unit) }, flow: flow,
      requester: requesterCard, destination: destination, facts: facts, scope: scope, warning: warning,
      batch: batch, detailsTitle: strings.pairingDetails, vaultName: strings.vaultName,
      expiresIn: strings.requestExpiresIn)
    return (screen, texts.title, texts.confirm)
  }

  /// 发起方卡（电脑上报）：名称 / 位置与网络；异网与「不知道」同按需要当面核对处理。
  private static func makeRequesterCard(_ context: PairingContext, strings: NativeSigningStrings) -> RequesterCard {
    let network = context.sameNetwork.map { $0 ? strings.pairingSameNetwork : strings.pairingDifferentNetwork }
    let location = [sanitized(context.city) ?? strings.pairingUnknownLocation, network].compactMap { $0 }
    return RequesterCard(
      computer: sanitized(context.computer) ?? strings.pairingUnknownComputer,
      location: location.joined(separator: " · "), locationIsWarning: context.sameNetwork != true,
      reportedBy: strings.pairingReportedByComputer)
  }

  private static func icon(_ intent: IntentSummary.Intent) -> String {
    switch intent {
    case .signIn: return "person.crop.circle"
    case .createAccountAndSignIn: return "person.crop.circle.badge.plus"
    case .enableTrading: return "chart.line.uptrend.xyaxis"
    case .authorizeDeviceAgent, .linkStakingAccount: return "exclamationmark.triangle"
    case .authorizeBot, .revokeBot: return "sparkles"
    case .removeAgent: return "key"
    case .approveBuilderFee: return "percent"
    case .withdrawUsdc, .withdrawUsdcCctp, .sendSpotToken, .sendAsset: return "arrow.up"
    case .transferToOwnHyperEvm, .transferBetweenPerpsAndSpot: return "arrow.left.arrow.right"
    case .stakingDeposit, .stakingWithdraw, .delegate, .undelegate: return "square.stack.3d.up"
    case .changeAccountMode: return "gearshape"
    case .depositUsdc: return "arrow.down"
    case .approveUsdcForCoreDeposit: return "checkmark.seal"
    case .depositUsdcToCore, .moveHypeToCore: return "arrow.right.circle"
    }
  }

  /// 地址卡分组：`0x` 连同第一组 4 位（6 字符），之后每 4 位一组；全长不省略。非地址原样一组。
  static func addressGroups(_ value: String) -> [String] {
    guard isAddress(value) else { return [value] }
    let chars = Array(value)
    var groups = [String(chars[0..<6])]
    var index = 6
    while index < chars.count {
      groups.append(String(chars[index..<min(index + 4, chars.count)]))
      index += 4
    }
    return groups
  }

  private static func pairingConfirmation(
    _ note: PairingLoginNote, context: PairingContext, strings: NativeSigningStrings
  ) throws -> PairingConfirmation {
    // 签了设备 agent ⇒ 顶替就是同名重批，名字必须对得上；只签登录（未入金）时顶替只结束旧会话，无签名内容可核对
    if let replaced = context.replacedAgentName, let signed = note.agentName, replaced != signed {
      throw PairingContextError(reason: "replaced agent name does not match the signed device agent")
    }
    let network = context.sameNetwork.map { $0 ? strings.pairingSameNetwork : strings.pairingDifferentNetwork }
    let location = [sanitized(context.city) ?? strings.pairingUnknownLocation, network].compactMap { $0 }
    // 只有确认同网才不警示：异网与「不知道」一样按需要当面核对处理
    let warning = context.sameNetwork != true
    let replacement = context.replacedAgentName.map { _ in
      PairingReplacement(
        label: strings.pairingLogsOut,
        computer: sanitized(context.replacedComputer) ?? strings.pairingUnknownComputer,
        reason: strings.pairingLimitReached)
    }
    return PairingConfirmation(
      computer: sanitized(context.computer) ?? strings.pairingUnknownComputer,
      location: location.joined(separator: " · "),
      locationIsWarning: warning,
      checkComputer: warning ? strings.pairingCheckComputer : nil,
      reportedBy: strings.pairingReportedByComputer,
      accountLabel: strings.pairingLogsInAs,
      accountName: sanitized(context.accountName),
      accountAddress: shortAddress(note.account),
      replacement: replacement,
      scope: [
        PairingScopeLine(
          kind: .allowed, text: note.agentName == nil ? strings.pairingScopeUnfunded : strings.pairingScopeTrade),
        PairingScopeLine(kind: .denied, text: strings.pairingScopeNoFunds),
        PairingScopeLine(kind: .duration, text: strings.pairingScopeDuration),
      ],
      detailsTitle: strings.pairingDetails)
  }

  /// 到期日：当前语言的中等日期 + 短时间（如「2027年1月29日 16:01」）。
  static func defaultDate(_ ms: UInt64) -> String {
    let formatter = DateFormatter()
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    return formatter.string(from: Date(timeIntervalSince1970: TimeInterval(ms) / 1000))
  }

  /// 上下文字段：控制字符换成空格、折叠空白、去首尾、截到 `contextMaxLength`；空即 nil（按缺失降级）。
  private static func sanitized(_ value: String?) -> String? {
    guard let value else { return nil }
    let flattened = value.unicodeScalars.map {
      // Cc 控制字符与 Cf 格式字符（bidi override / isolate、零宽字符）都换空格，与 Android 同规则，防设备名视觉伪造
      CharacterSet.controlCharacters.contains($0) || $0.properties.generalCategory == .format ? " " : String($0)
    }.joined()
    let collapsed = flattened.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    guard !collapsed.isEmpty else { return nil }
    return collapsed.count > contextMaxLength ? String(collapsed.prefix(contextMaxLength - 1)) + "…" : collapsed
  }

  /// `0x7a3f…9c2e`：首屏账户行；全长分组地址在签名详情的登录步骤里。
  private static func shortAddress(_ address: String) -> String {
    guard isAddress(address) else { return address }
    return String(address.prefix(6)) + "…" + String(address.suffix(4))
  }

  private static func step(
    _ preview: ConfirmationPreview, strings: NativeSigningStrings, isLocalAgent: (String) -> Bool
  ) throws -> ConfirmationStep {
    guard let actionTitle = strings.title(forAction: preview.action) else {
      throw ConfirmationContentError(missing: preview.action)
    }
    let title = preview.agentRemoval ? strings.agentRemovalTitle : actionTitle
    var warnings: [String] = []
    var rows: [ConfirmationRow] = []
    for field in preview.fields {
      guard let label = strings.label(forField: field.name, action: preview.action) else {
        throw ConfirmationContentError(missing: "\(preview.action).\(field.name)")
      }
      var row = ConfirmationRow(
        field: field.name, label: label, value: displayValue(field.value),
        monospaced: isMonospaced(field.value), caption: nil, captionIsWarning: false)
      switch (preview.action, field.name) {
      case (approveAgent, "agentName"):
        // wire 名带 ` valid_until <ms>` 有效期后缀，详情里只显示名字本身（SIGLA-1937）
        row = row.replacingValue(agentNameWithoutExpiry(field.value))
      case (approveAgent, "agentAddress") where preview.agentRemoval:
        // 零地址无人能签：移除，不是授权外部设备
        row = row.with(caption: strings.agentRemovalAddress, warning: false)
      case (approveAgent, "agentAddress") where preview.botAuthorization != nil:
        // 验签通过的 bot 委托 key：标「Sigla Bot」，不按外部设备警示
        row = row.with(caption: strings.agentBot, warning: false)
      case (approveAgent, "agentAddress"):
        let local = isLocalAgent(field.value)
        row = row.with(caption: local ? strings.agentLocal : strings.agentExternal, warning: !local)
        if !local { warnings.append(strings.agentExternalWarning) }
      case (linkStakingUser, "isFinalize"):
        row = row.replacingValue(
          bool(field.value, true: strings.linkStakingFinalize, false: strings.linkStakingRequest))
      case (sendAsset, "destination") where preview.ownHyperEvmDestination:
        row = row.replacingValue(strings.ownHyperEvmDestination).with(caption: row.value, warning: false)
      case (userSetAbstraction, "abstraction"):
        row = row.replacingValue(abstraction(field.value, strings: strings))
      case (_, "toPerp"):
        row = row.replacingValue(bool(field.value, true: strings.toPerpTrue, false: strings.toPerpFalse))
      case (_, "isUndelegate"):
        row = row.replacingValue(bool(field.value, true: strings.undelegate, false: strings.delegate))
      case (_, "sourceDex"), (_, "destinationDex"):
        // EVM 侧 `usdcCoreDeposit.destinationDex` 是数字 index，原样；只有 HL typed data 的 dex 名改写
        if preview.action.hasPrefix(hyperliquidPrefix) {
          switch field.value {
          case "": row = row.replacingValue(strings.dexPerps)
          case "spot": row = row.replacingValue(strings.dexSpot)
          default: break
          }
        }
      case (_, "fromSubAccount") where field.value.isEmpty:
        row = row.replacingValue(strings.noSubAccount)
      default:
        break
      }
      rows.append(row)
    }
    if preview.action == linkStakingUser { warnings.append(strings.linkStakingWarning) }
    // typed data 的 preview 不含链 ID（在 domain 里），补一行；EVM 交易 / CCTP 意图的字段里已有
    if !preview.fields.contains(where: { $0.name == "chainId" }) {
      let chainId = String(preview.chainId)
      rows.append(
        ConfirmationRow(
          field: "chainId", label: strings.chainId, value: chainId, monospaced: true, caption: nil,
          captionIsWarning: false))
    }
    return ConfirmationStep(title: title, rows: rows, warnings: warnings)
  }

  /// `0x` + 40 位十六进制 ⇒ 地址。
  static func isAddress(_ value: String) -> Bool {
    guard value.hasPrefix("0x") else { return false }
    let hex = value.dropFirst(2)
    return hex.count == 40 && hex.allSatisfy(\.isHexDigit)
  }

  /// 去掉 HL agent 名的 ` valid_until <13 位毫秒>` 后缀；不是这个形状的原样返回（SIGLA-1937）。
  static func agentNameWithoutExpiry(_ name: String) -> String {
    guard let separator = name.range(of: " valid_until ", options: .backwards) else { return name }
    let millis = name[separator.upperBound...]
    guard millis.count == 13, millis.allSatisfy({ $0.isASCII && $0.isNumber }) else { return name }
    return String(name[..<separator.lowerBound])
  }

  /// 地址按 4 位分组（`0x` 贴第一组），全长不省略；其余原样。
  static func displayValue(_ value: String) -> String {
    guard isAddress(value) else { return value }
    let hex = Array(value.dropFirst(2))
    let groups = stride(from: 0, to: hex.count, by: 4).map { String(hex[$0..<min($0 + 4, hex.count)]) }
    return "0x" + groups.joined(separator: " ")
  }

  private static func isMonospaced(_ value: String) -> Bool {
    isAddress(value) || (!value.isEmpty && value.allSatisfy { $0.isNumber || $0 == "." })
  }

  /// 只认 Rust 给出的 `true` / `false` 字面量；其余原样（策略只放布尔，到这里是防御）。
  private static func bool(_ value: String, true yes: String, false no: String) -> String {
    switch value {
    case "true": return yes
    case "false": return no
    default: return value
    }
  }

  private static func abstraction(_ value: String, strings: NativeSigningStrings) -> String {
    switch value {
    case "unifiedAccount": return strings.abstractionUnifiedAccount
    case "portfolioMargin": return strings.abstractionPortfolioMargin
    case "disabled": return strings.abstractionDisabled
    default: return value
    }
  }
}

extension ConfirmationRow {
  fileprivate func replacingValue(_ text: String) -> ConfirmationRow {
    ConfirmationRow(
      field: field, label: label, value: text, monospaced: false, caption: caption,
      captionIsWarning: captionIsWarning)
  }

  fileprivate func with(caption text: String, warning: Bool) -> ConfirmationRow {
    ConfirmationRow(
      field: field, label: label, value: value, monospaced: monospaced, caption: text,
      captionIsWarning: warning)
  }
}

extension NativeSigningStrings {
  /// 意图 → 固定标题与主按钮文案（`tests/native_strings.rs::intent_keys` 的镜像）。Bot / 移除 agent 沿用既有专属文案。
  fileprivate func intentTexts(_ intent: IntentSummary.Intent) -> (title: String, confirm: String) {
    switch intent {
    case .signIn: return (intentSignInTitle, intentSignInCta)
    case .createAccountAndSignIn: return (intentCreateAccountAndSignInTitle, intentCreateAccountAndSignInCta)
    case .enableTrading: return (intentEnableTradingTitle, intentEnableTradingCta)
    case .authorizeDeviceAgent: return (intentAuthorizeDeviceAgentTitle, intentAuthorizeDeviceAgentCta)
    case .authorizeBot: return (botTitle, botConfirm)
    case .revokeBot: return (botRevokeTitle, botRevokeConfirm)
    case .removeAgent: return (agentRemovalTitle, intentRemoveAgentCta)
    case .approveBuilderFee: return (intentApproveBuilderFeeTitle, intentApproveBuilderFeeCta)
    case .withdrawUsdc: return (intentWithdrawUsdcTitle, intentWithdrawUsdcCta)
    case .withdrawUsdcCctp: return (intentWithdrawUsdcCctpTitle, intentWithdrawUsdcCctpCta)
    case .sendSpotToken: return (intentSendSpotTokenTitle, intentSendSpotTokenCta)
    case .sendAsset: return (intentSendAssetTitle, intentSendAssetCta)
    case .transferToOwnHyperEvm: return (intentTransferToOwnHyperEvmTitle, intentTransferToOwnHyperEvmCta)
    case .transferBetweenPerpsAndSpot:
      return (intentTransferBetweenPerpsAndSpotTitle, intentTransferBetweenPerpsAndSpotCta)
    case .stakingDeposit: return (intentStakingDepositTitle, intentStakingDepositCta)
    case .stakingWithdraw: return (intentStakingWithdrawTitle, intentStakingWithdrawCta)
    case .delegate: return (intentDelegateTitle, intentDelegateCta)
    case .undelegate: return (intentUndelegateTitle, intentUndelegateCta)
    case .linkStakingAccount: return (intentLinkStakingAccountTitle, intentLinkStakingAccountCta)
    case .changeAccountMode: return (intentChangeAccountModeTitle, intentChangeAccountModeCta)
    case .depositUsdc: return (intentDepositUsdcTitle, intentDepositUsdcCta)
    case .approveUsdcForCoreDeposit:
      return (intentApproveUsdcForCoreDepositTitle, intentApproveUsdcForCoreDepositCta)
    case .depositUsdcToCore: return (intentDepositUsdcToCoreTitle, intentDepositUsdcToCoreCta)
    case .moveHypeToCore: return (intentMoveHypeToCoreTitle, intentMoveHypeToCoreCta)
    }
  }

  /// 目的地址卡的标签：按地址的角色选固定文案。
  fileprivate func destinationLabel(_ intent: IntentSummary.Intent) -> String {
    switch intent {
    case .enableTrading, .authorizeDeviceAgent: return destinationAgent
    case .delegate, .undelegate: return destinationValidator
    case .linkStakingAccount: return destinationAccount
    default: return destinationRecipient
    }
  }

  fileprivate func flowLabel(_ endpoint: IntentSummary.Endpoint) -> String {
    switch endpoint {
    case .hyperliquid: return flowHyperliquid
    case .perps: return flowPerps
    case .spot: return flowSpot
    case .staking: return flowStaking
    case .validator: return flowValidator
    case .arbitrum: return flowArbitrum
    case .hyperEvm: return flowHyperEvm
    }
  }
}
