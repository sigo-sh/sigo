package pro.sigla.keyvault

import java.text.BreakIterator

// 原生确认面的展示内容（SIGLA-1503，与 iOS SigningConfirmationContent.swift 逐条同规则）：Rust `SigningPreview` × 编译期文案 →
// 逐行要渲染的文本。纯 Kotlin、不碰 android.*，签名内容只来自 Rust preview 与原生自己的判定（agent 是否本机静默 key），
// JS 没有任何字段能流进签名行（父票决策 1 / 6）。唯一例外是配对登录批（ADR-0208 §3，修订 ADR-0178）：JS 可递入非签名
// 上下文（电脑名 / 位置 / 网络 / 顶替对象 / 本机账户名），只在 Rust 判定为 `PreviewNote.PairingLogin` 的批上渲染、标注来源，
// 不与签名字段混排；其余批带上下文即拒。Sigla Bot 委托授权批（SIGLA-1828）只认 Rust 的 `PreviewNote.BotAgentAuthorization`
// （attestation 已验签）：换 bot 专属文案、不以原始地址作主信息，签名全字段收进默认折叠的签名详情。
// 通用样式（ADR-0250，SIGLA-2096，与 iOS 同规则）：首屏 = Rust `PreviewSummary`（意图 / 金额 / 流向 / 目的地址 / 风险档）× 编译期文案，
// 不做字符串插值——标题是固定文案，金额与地址各自是独立 label；原始字段全部收进默认折叠的「Signature details」。
// 电脑发来的待签请求带的电脑上下文只渲染成「发起方」卡并标注来源，不与签名内容混排。
// 展示规则：值原样取 Rust 字符串（金额不换算、不截断）；20 字节地址按 4 位分组全长显示（Rust 已给 EIP-55 形态）；
// 只有枚举 / 布尔与空串哨兵改写成文案。任何动作 / 字段查不到文案 ⇒ 抛错，整个确认面不亮（失败关闭）。

/** 一步 preview 的原生形态（由 UniFFI 的 `SigningPreview` 转来；拆开是为了让本文件不依赖生成绑定）。 */
internal data class ConfirmationPreview(
  val action: String,
  val chainId: ULong,
  val fields: List<Pair<String, String>>,
  /** `PreviewNote.OwnHyperEvmDestination`：SendAsset 转到签名者自己的 HyperEVM 地址。 */
  val ownHyperEvmDestination: Boolean,
  /** `PreviewNote.PairingLogin`：整批是扫码配对登录（只挂在登录步骤上）。 */
  val pairingLogin: PairingLoginNote? = null,
  /** `PreviewNote.BotAgentAuthorization`：这一步是 attestation 已验签的 Sigla Bot 委托授权。 */
  val botAuthorization: BotAuthorizationNote? = null,
  /** `PreviewNote.AgentRemoval`：同名 approveAgent 指向零地址 = 移除这把 agent（SIGLA-1394）。 */
  val agentRemoval: Boolean = false,
  /** Rust `SigningPreview.summary`：确认档每一步都有（静默档没有，不进确认面）。 */
  val summary: IntentSummary? = null,
)

/** Rust `PreviewSummary` 的原生形态（拆开的理由同 `ConfirmationPreview`）。原生端不对其做任何金融算术。 */
internal data class IntentSummary(
  val intent: Intent,
  val risk: Risk,
  /** 人类可读金额与单位（Rust 已换算），各自是独立 label。 */
  val amount: Amount?,
  val from: Endpoint?,
  val to: Endpoint?,
  /** EIP-55 目的地址 / 被授权者 / validator / 对端账户。 */
  val destination: String?,
) {
  enum class Intent {
    SIGN_IN, CREATE_ACCOUNT_AND_SIGN_IN, ENABLE_TRADING, AUTHORIZE_DEVICE_AGENT, AUTHORIZE_BOT, REVOKE_BOT, REMOVE_AGENT, APPROVE_BUILDER_FEE,
    WITHDRAW_USDC, WITHDRAW_USDC_CCTP, SEND_SPOT_TOKEN, SEND_ASSET, TRANSFER_TO_OWN_HYPER_EVM,
    TRANSFER_BETWEEN_PERPS_AND_SPOT, STAKING_DEPOSIT, STAKING_WITHDRAW, DELEGATE, UNDELEGATE,
    LINK_STAKING_ACCOUNT, CHANGE_ACCOUNT_MODE, DEPOSIT_USDC, APPROVE_USDC_FOR_CORE_DEPOSIT,
    DEPOSIT_USDC_TO_CORE, MOVE_HYPE_TO_CORE,
  }

  /** 声明顺序即风险高低（`compareTo`）。 */
  enum class Risk { LOW, FUNDS_OUT, GRANT_OR_IRREVERSIBLE }

  enum class Endpoint { HYPERLIQUID, PERPS, SPOT, STAKING, VALIDATOR, ARBITRUM, HYPER_EVM }

  data class Amount(val value: String, val unit: String)
}

/** Rust 验签后给出的 Bot 授权摘要（`PreviewNote.BotAgentAuthorization` 的原生形态）。 */
internal data class BotAuthorizationNote(val kind: Kind, val validUntilMs: ULong) {
  enum class Kind { ACTIVATE, ROTATE, REVOKE }
}

/** Rust 从签名内容推出的配对登录摘要（`PairingLoginSummary` 的原生形态）。 */
internal data class PairingLoginNote(
  /** 签名者（EIP-55）。 */
  val account: String,
  /** 授权给电脑的设备 agent 名（不含 ` valid_until` 后缀）；未入金的批只有登录，为 null。 */
  val agentName: String?,
)

/**
 * 配对登录的非签名上下文（ADR-0208 §3）：server 报来的电脑信息与顶替对象 + 本机账户名，经 JS 传入。
 * 全部可缺：缺了降级成「未知」，不阻断签名。Rust 不为其背书，原生面标注来源。
 */
internal data class PairingContext(
  val computer: String? = null,
  val city: String? = null,
  /** 与本机同一出口 IP；null = 不知道（按异网警示）。 */
  val sameNetwork: Boolean? = null,
  /** 本机给这个账户起的名字：与 Rust 给的地址分两行展示，不混在同一字段里。 */
  val accountName: String? = null,
  val replacedComputer: String? = null,
  /** 顶替对象的 agent 名：批里签了设备 agent 时必须与 Rust 摘要里的名字一致，否则整批拒。 */
  val replacedAgentName: String? = null,
)

/** 配对样式一屏（ADR-0208 §3）。签名全字段仍在 `ConfirmationContent.steps`，收进默认折叠的「签名详情」。 */
internal data class PairingConfirmation(
  /** 电脑卡：名称 / 位置与网络 / 异网警示 / 来源标注（这一块全是非签名上下文）。 */
  val computer: String,
  val location: String,
  val locationIsWarning: Boolean,
  val checkComputer: String?,
  val reportedBy: String,
  val accountLabel: String,
  val accountName: String?,
  /** 短地址（`0x7a3f…9c2e`），全长在签名详情里。 */
  val accountAddress: String,
  val replacement: PairingReplacement?,
  /** 范围卡：可交易 / 未入金由 Rust 摘要推出；不能提现转账、30 天是策略钉死的固定事实（agent 无提现权、到期 30 天 ± 10 min）。 */
  val scope: List<PairingScopeLine>,
  val detailsTitle: String,
)

internal data class PairingReplacement(val label: String, val computer: String, val reason: String)

internal data class PairingScopeLine(val kind: Kind, val text: String) {
  enum class Kind { ALLOWED, DENIED, DURATION }
}

/** 通用意图样式一屏（ADR-0250 §1）。每个字段都是独立 label：没有任何一处把 Rust 的值拼进文案。 */
internal data class IntentScreen(
  val risk: IntentSummary.Risk,
  val intent: IntentSummary.Intent,
  val title: String,
  val amount: IntentAmount?,
  val flow: IntentFlow?,
  val requester: RequesterCard?,
  val destination: IntentDestination?,
  val facts: List<IntentFact>,
  val scope: List<PairingScopeLine>,
  val warning: IntentWarning?,
  val batch: IntentBatch?,
  val detailsTitle: String,
  val vaultName: String,
  val expiresIn: String,
)

internal data class IntentAmount(val value: String, val unit: String)

internal data class IntentFlow(val from: String, val to: String)

/** 发起方卡：电脑上报的非签名上下文（ADR-0250 §5），来源标注是编译期文案。 */
internal data class RequesterCard(
  val computer: String,
  val location: String,
  val locationIsWarning: Boolean,
  val reportedBy: String,
)

/** 目的地址卡：`groups` 按 4 位分组（首组含 `0x`），首末组加重；全长不省略。 */
internal data class IntentDestination(val label: String, val groups: List<String>)

internal data class IntentFact(val label: String, val value: String)

internal data class IntentWarning(
  val title: String,
  /** 说明句；没有就只显示标题。 */
  val body: String?,
  /** 授权他人 / 不可撤销档用红色，资金离开档用警示橙。 */
  val isDanger: Boolean,
)

/** 批次步骤：「N 签名 · 一次认证」，步骤标题是各动作的固定文案。 */
internal data class IntentBatch(val title: String, val count: String, val caption: String, val steps: List<String>)

internal data class ConfirmationRow(
  /** Rust 字段原文名（view tag / 测试 id 用）；合成行（链 ID）为 `chainId`。 */
  val field: String,
  val label: String,
  val value: String,
  /** 地址 / 数字用等宽体。 */
  val monospaced: Boolean,
  /** 值下方的补充说明（如「本机交易 agent」、被改写成文案的地址原文）。 */
  val caption: String? = null,
  /** caption 是否按警示色渲染。 */
  val captionIsWarning: Boolean = false,
)

internal data class ConfirmationStep(
  val title: String,
  val rows: List<ConfirmationRow>,
  /** 红色警示（授权外部设备 / staking 关联不可撤销）。 */
  val warnings: List<String>,
)

internal data class ConfirmationContent(
  val title: String,
  /** 非 null ⇒ 按配对样式渲染（`steps` 收进签名详情）。 */
  val pairing: PairingConfirmation?,
  /** 非 null ⇒ 按通用意图样式渲染（`steps` 收进签名详情）。与 `pairing` 互斥。 */
  val intent: IntentScreen?,
  /** 「第 n / N 步」的前缀词；一步的批不显示步号。 */
  val stepLabel: String,
  val steps: List<ConfirmationStep>,
  val confirm: String,
  val cancel: String,
  /** 系统认证面（BiometricPrompt）的标题。 */
  val presenceReason: String,
)

/** 缺文案的动作或 `动作.字段`。 */
internal class ConfirmationContentException(val missing: String) : Exception("no native text for $missing")

/** JS 递入的配对上下文与签名内容对不上：不是配对登录批却带了上下文 / 顶替对象的 agent 名与签的不一致。 */
internal class PairingContextException(val reason: String) : Exception(reason)

internal object ConfirmationContentBuilder {
  private const val APPROVE_AGENT = "HyperliquidTransaction:ApproveAgent"
  private const val LINK_STAKING_USER = "HyperliquidTransaction:LinkStakingUser"
  private const val SEND_ASSET = "HyperliquidTransaction:SendAsset"
  private const val USER_SET_ABSTRACTION = "HyperliquidTransaction:UserSetAbstraction"
  private const val HYPERLIQUID_PREFIX = "HyperliquidTransaction:"
  private val VALID_UNTIL_SUFFIX = Regex(" valid_until [0-9]{13}$")

  /** 上下文里单个字段的展示上限（字符）：报来的名字只是标签，超长截断，防止挤掉签名内容或伪造多行文案。 */
  private const val CONTEXT_MAX_LENGTH = 48

  fun build(
    previews: List<ConfirmationPreview>,
    strings: NativeSigningStrings,
    isLocalAgent: (String) -> Boolean,
    pairingContext: PairingContext?,
    formatDate: (ULong) -> String = ::defaultDate,
  ): ConfirmationContent {
    val note = previews.firstNotNullOfOrNull { it.pairingLogin }
    // 配对样式要两边都在：Rust 判定（签名内容）+ JS 递入上下文（这是电脑配对，不是本机自己的登录）。本机 users 登录签的
    // `[siweLogin]` 与未入金的配对批逐字节相同，Rust 分不出，无上下文即按普通样式展示。上下文里的字段可缺，缺了降级。
    val pairing = if (note != null && pairingContext != null) pairingConfirmation(note, pairingContext, strings) else null
    val steps = previews.map { step(it, strings, isLocalAgent) }
    if (pairing != null) {
      return ConfirmationContent(
        title = strings.pairingTitle,
        pairing = pairing,
        intent = null,
        stepLabel = strings.step,
        steps = steps,
        confirm = strings.pairingConfirm,
        cancel = strings.cancel,
        presenceReason = strings.presenceReason,
      )
    }
    // 非配对批带电脑上下文 ⇒ 电脑发来的待签请求（ADR-0250 §5）：只渲染成发起方卡。账户名 / 顶替对象只属于配对登录。
    if (pairingContext != null &&
      (pairingContext.accountName != null || pairingContext.replacedComputer != null || pairingContext.replacedAgentName != null)
    ) {
      throw PairingContextException("pairing context on a batch that is not a pairing login")
    }
    val built = intentScreen(previews, steps, pairingContext, strings, formatDate)
    return ConfirmationContent(
      title = built.screen.title,
      pairing = null,
      intent = built.screen,
      stepLabel = strings.step,
      steps = steps,
      confirm = built.confirm,
      cancel = strings.cancel,
      presenceReason = strings.presenceReason,
    )
  }

  private class BuiltIntent(val screen: IntentScreen, val confirm: String)

  /**
   * 通用样式：主意图取整批里风险档最高的一步（同档取最前），首屏全部来自它的 Rust 摘要 + 固定文案，其余步骤首屏只列标题。
   * 批内风险档 ≥ FundsOut 的步骤至多一步（撤销批除外，只减权限），由 Rust `batch.rs` `check_composition` 保证（SIGLA-2116），
   * 故首屏不会藏起第二笔资金外流 / 授权的金额与地址。缺摘要失败关闭。
   */
  private fun intentScreen(
    previews: List<ConfirmationPreview>,
    steps: List<ConfirmationStep>,
    requester: PairingContext?,
    strings: NativeSigningStrings,
    formatDate: (ULong) -> String,
  ): BuiltIntent {
    var primaryIndex = -1
    var primary: IntentSummary? = null
    previews.forEachIndexed { index, preview ->
      val summary = preview.summary ?: throw ConfirmationContentException("${preview.action}.summary")
      if (primary == null || summary.risk > primary!!.risk) {
        primary = summary
        primaryIndex = index
      }
    }
    val summary = primary ?: throw ConfirmationContentException("summary")
    val preview = previews[primaryIndex]
    val texts = strings.intentTexts(summary.intent)

    var scope = emptyList<PairingScopeLine>()
    var warning: IntentWarning? = null
    var facts = emptyList<IntentFact>()
    when (summary.intent) {
      IntentSummary.Intent.SIGN_IN -> scope = listOf(
        PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.scopeSignInNoTrade),
        PairingScopeLine(PairingScopeLine.Kind.DURATION, strings.scopeDuration30Days),
      )
      // 建号确认面（SIG-232）：Android 原生登录预授权未开放（ADR-0362 §后果），列出只为穷尽
      IntentSummary.Intent.CREATE_ACCOUNT_AND_SIGN_IN -> scope = listOf(
        PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.scopeCreateAccountNoPermissions),
        PairingScopeLine(PairingScopeLine.Kind.DURATION, strings.scopeDuration30Days),
      )
      IntentSummary.Intent.ENABLE_TRADING -> scope = listOf(
        PairingScopeLine(PairingScopeLine.Kind.ALLOWED, strings.scopeEnableTradingTrade),
        PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.scopeNoFunds),
        PairingScopeLine(PairingScopeLine.Kind.DURATION, strings.scopeDuration180Days),
      )
      IntentSummary.Intent.AUTHORIZE_DEVICE_AGENT -> {
        scope = listOf(
          PairingScopeLine(PairingScopeLine.Kind.ALLOWED, strings.scopeDeviceTrade),
          PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.scopeNoFunds),
          PairingScopeLine(PairingScopeLine.Kind.DURATION, strings.scopeDuration30Days),
        )
        warning = IntentWarning(strings.warningGrantExternalTitle, strings.warningGrantExternalBody, isDanger = true)
      }
      IntentSummary.Intent.AUTHORIZE_BOT -> {
        val lines = mutableListOf(
          PairingScopeLine(PairingScopeLine.Kind.ALLOWED, strings.botScopeTrade),
          PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.botScopeNoFunds),
        )
        // 到期时刻来自 Rust 验签后的 Bot 授权摘要
        preview.botAuthorization?.let {
          lines += PairingScopeLine(PairingScopeLine.Kind.DURATION, "${strings.botScopeValidUntil} ${formatDate(it.validUntilMs)}")
        }
        scope = lines
      }
      IntentSummary.Intent.REVOKE_BOT -> scope = listOf(PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.botRevokeScope))
      IntentSummary.Intent.REMOVE_AGENT -> scope = listOf(PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.scopeRemoveAgent))
      IntentSummary.Intent.LINK_STAKING_ACCOUNT ->
        warning = IntentWarning(strings.warningLinkStakingTitle, strings.linkStakingWarning, isDanger = true)
      IntentSummary.Intent.WITHDRAW_USDC, IntentSummary.Intent.WITHDRAW_USDC_CCTP ->
        warning = IntentWarning(strings.warningWithdrawTitle, strings.warningWithdrawBody, isDanger = false)
      IntentSummary.Intent.SEND_SPOT_TOKEN, IntentSummary.Intent.SEND_ASSET ->
        warning = IntentWarning(strings.warningTransferTitle, strings.warningTransferBody, isDanger = false)
      IntentSummary.Intent.TRANSFER_TO_OWN_HYPER_EVM ->
        facts = listOf(IntentFact(strings.destinationRecipient, strings.ownHyperEvmDestination))
      IntentSummary.Intent.CHANGE_ACCOUNT_MODE -> {
        // 新账户模式：取 Rust preview 的 `abstraction` 字段，枚举改写成固定文案
        val field = preview.fields.firstOrNull { it.first == "abstraction" }
        val label = field?.let { strings.label(it.first, preview.action) }
        if (field != null && label != null) facts = listOf(IntentFact(label, abstraction(field.second, strings)))
      }
      // 首屏没有额外的 scope / 警示；列全是为了新增意图时编译器逼着在这里表态
      IntentSummary.Intent.APPROVE_BUILDER_FEE, IntentSummary.Intent.TRANSFER_BETWEEN_PERPS_AND_SPOT,
      IntentSummary.Intent.STAKING_DEPOSIT, IntentSummary.Intent.STAKING_WITHDRAW, IntentSummary.Intent.DELEGATE,
      IntentSummary.Intent.UNDELEGATE, IntentSummary.Intent.DEPOSIT_USDC, IntentSummary.Intent.APPROVE_USDC_FOR_CORE_DEPOSIT,
      IntentSummary.Intent.DEPOSIT_USDC_TO_CORE, IntentSummary.Intent.MOVE_HYPE_TO_CORE,
      -> Unit
    }

    val destination = summary.destination?.let { IntentDestination(strings.destinationLabel(summary.intent), addressGroups(it)) }
    val from = summary.from
    val to = summary.to
    val flow = if (from != null && to != null) IntentFlow(strings.flowLabel(from), strings.flowLabel(to)) else null
    val batch = if (steps.size > 1) {
      IntentBatch(strings.batchSignatures, steps.size.toString(), strings.batchOneFaceId, steps.map { it.title })
    } else {
      null
    }
    val screen = IntentScreen(
      risk = summary.risk,
      intent = summary.intent,
      title = texts.first,
      amount = summary.amount?.let { IntentAmount(it.value, it.unit) },
      flow = flow,
      requester = requester?.let { requesterCard(it, strings) },
      destination = destination,
      facts = facts,
      scope = scope,
      warning = warning,
      batch = batch,
      detailsTitle = strings.pairingDetails,
      vaultName = strings.vaultName,
      expiresIn = strings.requestExpiresIn,
    )
    return BuiltIntent(screen, texts.second)
  }

  /** 发起方卡（电脑上报）：名称 / 位置与网络；异网与「不知道」同按需要当面核对处理。 */
  private fun requesterCard(context: PairingContext, strings: NativeSigningStrings): RequesterCard {
    val network = context.sameNetwork?.let { if (it) strings.pairingSameNetwork else strings.pairingDifferentNetwork }
    val location = listOfNotNull(sanitized(context.city) ?: strings.pairingUnknownLocation, network)
    return RequesterCard(
      computer = sanitized(context.computer) ?: strings.pairingUnknownComputer,
      location = location.joinToString(" \u00B7 "),
      locationIsWarning = context.sameNetwork != true,
      reportedBy = strings.pairingReportedByComputer,
    )
  }

  /** 地址卡分组：`0x` 连同第一组 4 位（6 字符），之后每 4 位一组；全长不省略。非地址原样一组。 */
  fun addressGroups(value: String): List<String> =
    if (!isAddress(value)) listOf(value) else listOf(value.substring(0, 6)) + value.substring(6).chunked(4)

  private fun pairingConfirmation(
    note: PairingLoginNote,
    context: PairingContext,
    strings: NativeSigningStrings,
  ): PairingConfirmation {
    val replaced = context.replacedAgentName
    val signed = note.agentName
    // 签了设备 agent ⇒ 顶替就是同名重批，名字必须对得上；只签登录（未入金）时顶替只结束旧会话，无签名内容可核对
    if (replaced != null && signed != null && replaced != signed) {
      throw PairingContextException("replaced agent name does not match the signed device agent")
    }
    val network = context.sameNetwork?.let { if (it) strings.pairingSameNetwork else strings.pairingDifferentNetwork }
    val location = listOfNotNull(sanitized(context.city) ?: strings.pairingUnknownLocation, network)
    // 只有确认同网才不警示：异网与「不知道」一样按需要当面核对处理
    val warning = context.sameNetwork != true
    return PairingConfirmation(
      computer = sanitized(context.computer) ?: strings.pairingUnknownComputer,
      location = location.joinToString(" · "),
      locationIsWarning = warning,
      checkComputer = if (warning) strings.pairingCheckComputer else null,
      reportedBy = strings.pairingReportedByComputer,
      accountLabel = strings.pairingLogsInAs,
      accountName = sanitized(context.accountName),
      accountAddress = shortAddress(note.account),
      replacement = replaced?.let {
        PairingReplacement(
          strings.pairingLogsOut,
          sanitized(context.replacedComputer) ?: strings.pairingUnknownComputer,
          strings.pairingLimitReached,
        )
      },
      scope = listOf(
        PairingScopeLine(
          PairingScopeLine.Kind.ALLOWED,
          if (note.agentName == null) strings.pairingScopeUnfunded else strings.pairingScopeTrade,
        ),
        PairingScopeLine(PairingScopeLine.Kind.DENIED, strings.pairingScopeNoFunds),
        PairingScopeLine(PairingScopeLine.Kind.DURATION, strings.pairingScopeDuration),
      ),
      detailsTitle = strings.pairingDetails,
    )
  }

  /** 到期日：当前语言的中等日期 + 短时间。 */
  private fun defaultDate(ms: ULong): String =
    java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT)
      .format(java.util.Date(ms.toLong()))

  /** 上下文字段：控制 / 格式字符换成空格、折叠空白、去首尾、截到 `CONTEXT_MAX_LENGTH`；空即 null（按缺失降级）。与 iOS 同规则。 */
  private fun sanitized(value: String?): String? {
    if (value == null) return null
    val flattened = buildString {
      var index = 0
      while (index < value.length) {
        val codePoint = value.codePointAt(index)
        val type = Character.getType(codePoint)
        val blank = type == Character.CONTROL.toInt() || type == Character.FORMAT.toInt() ||
          Character.isWhitespace(codePoint) || Character.isSpaceChar(codePoint)
        if (blank) append(' ') else appendCodePoint(codePoint)
        index += Character.charCount(codePoint)
      }
    }
    val collapsed = flattened.split(' ').filter { it.isNotEmpty() }.joinToString(" ")
    if (collapsed.isEmpty()) return null
    // 按字素簇计数、在簇边界截断（与 Swift `String.count` 同口径），不切开代理对 / 组合字符
    val clusters = BreakIterator.getCharacterInstance().apply { setText(collapsed) }
    val boundaries = generateSequence { clusters.next().takeIf { it != BreakIterator.DONE } }.toList()
    if (boundaries.size <= CONTEXT_MAX_LENGTH) return collapsed
    return collapsed.substring(0, boundaries[CONTEXT_MAX_LENGTH - 2]) + "…"
  }

  /** `0x7a3f…9c2e`：首屏账户行；全长分组地址在签名详情的登录步骤里。 */
  private fun shortAddress(address: String): String =
    if (isAddress(address)) address.take(6) + "…" + address.takeLast(4) else address

  private fun step(
    preview: ConfirmationPreview,
    strings: NativeSigningStrings,
    isLocalAgent: (String) -> Boolean,
  ): ConfirmationStep {
    val actionTitle = strings.title(preview.action) ?: throw ConfirmationContentException(preview.action)
    val title = if (preview.agentRemoval) strings.agentRemovalTitle else actionTitle
    val warnings = mutableListOf<String>()
    val rows = preview.fields.map { (name, value) ->
      val label = strings.label(name, preview.action) ?: throw ConfirmationContentException("${preview.action}.$name")
      val row = ConfirmationRow(name, label, displayValue(value), isMonospaced(value))
      when {
        // wire 名带 ` valid_until <ms>` 有效期后缀，详情里只显示名字本身（SIGLA-1937）
        preview.action == APPROVE_AGENT && name == "agentName" -> row.replacingValue(agentNameWithoutExpiry(value))
        // 零地址无人能签：移除，不是授权外部设备
        preview.action == APPROVE_AGENT && name == "agentAddress" && preview.agentRemoval ->
          row.copy(caption = strings.agentRemovalAddress, captionIsWarning = false)
        // 验签通过的 bot 委托 key：标「Sigla Bot」，不按外部设备警示
        preview.action == APPROVE_AGENT && name == "agentAddress" && preview.botAuthorization != null ->
          row.copy(caption = strings.agentBot, captionIsWarning = false)
        preview.action == APPROVE_AGENT && name == "agentAddress" -> {
          val local = isLocalAgent(value)
          if (!local) warnings += strings.agentExternalWarning
          row.copy(caption = if (local) strings.agentLocal else strings.agentExternal, captionIsWarning = !local)
        }
        preview.action == LINK_STAKING_USER && name == "isFinalize" ->
          row.replacingValue(bool(value, strings.linkStakingFinalize, strings.linkStakingRequest))
        preview.action == SEND_ASSET && name == "destination" && preview.ownHyperEvmDestination ->
          row.replacingValue(strings.ownHyperEvmDestination).copy(caption = row.value, captionIsWarning = false)
        preview.action == USER_SET_ABSTRACTION && name == "abstraction" ->
          row.replacingValue(abstraction(value, strings))
        name == "toPerp" -> row.replacingValue(bool(value, strings.toPerpTrue, strings.toPerpFalse))
        name == "isUndelegate" -> row.replacingValue(bool(value, strings.undelegate, strings.delegate))
        // EVM 侧 `usdcCoreDeposit.destinationDex` 是数字 index，原样；只有 HL typed data 的 dex 名改写
        (name == "sourceDex" || name == "destinationDex") && preview.action.startsWith(HYPERLIQUID_PREFIX) ->
          when (value) {
            "" -> row.replacingValue(strings.dexPerps)
            "spot" -> row.replacingValue(strings.dexSpot)
            else -> row
          }
        name == "fromSubAccount" && value.isEmpty() -> row.replacingValue(strings.noSubAccount)
        else -> row
      }
    }.toMutableList()
    if (preview.action == LINK_STAKING_USER) warnings += strings.linkStakingWarning
    // typed data 的 preview 不含链 ID（在 domain 里），补一行；EVM 交易 / CCTP 意图的字段里已有
    if (preview.fields.none { it.first == "chainId" }) {
      rows += ConfirmationRow("chainId", strings.chainId, preview.chainId.toString(), monospaced = true)
    }
    return ConfirmationStep(title, rows, warnings)
  }

  /** `0x` + 40 位 ASCII 十六进制 ⇒ 地址。 */
  fun isAddress(value: String): Boolean =
    value.length == 42 && value.startsWith("0x") && value.substring(2).all { KeyVaultService.asciiHexDigit(it.code) >= 0 }

  /** 去掉 HL agent 名的 ` valid_until <13 位毫秒>` 后缀；不是这个形状的原样返回（SIGLA-1937）。 */
  fun agentNameWithoutExpiry(name: String): String = VALID_UNTIL_SUFFIX.replace(name, "")

  /** 地址按 4 位分组（`0x` 贴第一组），全长不省略；其余原样。 */
  fun displayValue(value: String): String =
    if (isAddress(value)) "0x" + value.substring(2).chunked(4).joinToString(" ") else value

  private fun isMonospaced(value: String): Boolean =
    isAddress(value) || (value.isNotEmpty() && value.all { it in '0'..'9' || it == '.' })

  /** 只认 Rust 给出的 `true` / `false` 字面量；其余原样（策略只放布尔，到这里是防御）。 */
  private fun bool(value: String, yes: String, no: String): String = when (value) {
    "true" -> yes
    "false" -> no
    else -> value
  }

  private fun abstraction(value: String, strings: NativeSigningStrings): String = when (value) {
    "unifiedAccount" -> strings.abstractionUnifiedAccount
    "portfolioMargin" -> strings.abstractionPortfolioMargin
    "disabled" -> strings.abstractionDisabled
    else -> value
  }

  private fun ConfirmationRow.replacingValue(text: String) = copy(value = text, monospaced = false)
}

/** 意图 → 固定标题与主按钮文案（`tests/native_strings.rs::intent_keys` 的镜像）。Bot / 移除 agent 沿用既有专属文案。 */
private fun NativeSigningStrings.intentTexts(intent: IntentSummary.Intent): Pair<String, String> = when (intent) {
  IntentSummary.Intent.SIGN_IN -> intentSignInTitle to intentSignInCta
  IntentSummary.Intent.CREATE_ACCOUNT_AND_SIGN_IN -> intentCreateAccountAndSignInTitle to intentCreateAccountAndSignInCta
  IntentSummary.Intent.ENABLE_TRADING -> intentEnableTradingTitle to intentEnableTradingCta
  IntentSummary.Intent.AUTHORIZE_DEVICE_AGENT -> intentAuthorizeDeviceAgentTitle to intentAuthorizeDeviceAgentCta
  IntentSummary.Intent.AUTHORIZE_BOT -> botTitle to botConfirm
  IntentSummary.Intent.REVOKE_BOT -> botRevokeTitle to botRevokeConfirm
  IntentSummary.Intent.REMOVE_AGENT -> agentRemovalTitle to intentRemoveAgentCta
  IntentSummary.Intent.APPROVE_BUILDER_FEE -> intentApproveBuilderFeeTitle to intentApproveBuilderFeeCta
  IntentSummary.Intent.WITHDRAW_USDC -> intentWithdrawUsdcTitle to intentWithdrawUsdcCta
  IntentSummary.Intent.WITHDRAW_USDC_CCTP -> intentWithdrawUsdcCctpTitle to intentWithdrawUsdcCctpCta
  IntentSummary.Intent.SEND_SPOT_TOKEN -> intentSendSpotTokenTitle to intentSendSpotTokenCta
  IntentSummary.Intent.SEND_ASSET -> intentSendAssetTitle to intentSendAssetCta
  IntentSummary.Intent.TRANSFER_TO_OWN_HYPER_EVM -> intentTransferToOwnHyperEvmTitle to intentTransferToOwnHyperEvmCta
  IntentSummary.Intent.TRANSFER_BETWEEN_PERPS_AND_SPOT ->
    intentTransferBetweenPerpsAndSpotTitle to intentTransferBetweenPerpsAndSpotCta
  IntentSummary.Intent.STAKING_DEPOSIT -> intentStakingDepositTitle to intentStakingDepositCta
  IntentSummary.Intent.STAKING_WITHDRAW -> intentStakingWithdrawTitle to intentStakingWithdrawCta
  IntentSummary.Intent.DELEGATE -> intentDelegateTitle to intentDelegateCta
  IntentSummary.Intent.UNDELEGATE -> intentUndelegateTitle to intentUndelegateCta
  IntentSummary.Intent.LINK_STAKING_ACCOUNT -> intentLinkStakingAccountTitle to intentLinkStakingAccountCta
  IntentSummary.Intent.CHANGE_ACCOUNT_MODE -> intentChangeAccountModeTitle to intentChangeAccountModeCta
  IntentSummary.Intent.DEPOSIT_USDC -> intentDepositUsdcTitle to intentDepositUsdcCta
  IntentSummary.Intent.APPROVE_USDC_FOR_CORE_DEPOSIT ->
    intentApproveUsdcForCoreDepositTitle to intentApproveUsdcForCoreDepositCta
  IntentSummary.Intent.DEPOSIT_USDC_TO_CORE -> intentDepositUsdcToCoreTitle to intentDepositUsdcToCoreCta
  IntentSummary.Intent.MOVE_HYPE_TO_CORE -> intentMoveHypeToCoreTitle to intentMoveHypeToCoreCta
}

/** 目的地址卡的标签：按地址的角色选固定文案。 */
private fun NativeSigningStrings.destinationLabel(intent: IntentSummary.Intent): String = when (intent) {
  IntentSummary.Intent.ENABLE_TRADING, IntentSummary.Intent.AUTHORIZE_DEVICE_AGENT -> destinationAgent
  IntentSummary.Intent.DELEGATE, IntentSummary.Intent.UNDELEGATE -> destinationValidator
  IntentSummary.Intent.LINK_STAKING_ACCOUNT -> destinationAccount
  else -> destinationRecipient
}

private fun NativeSigningStrings.flowLabel(endpoint: IntentSummary.Endpoint): String = when (endpoint) {
  IntentSummary.Endpoint.HYPERLIQUID -> flowHyperliquid
  IntentSummary.Endpoint.PERPS -> flowPerps
  IntentSummary.Endpoint.SPOT -> flowSpot
  IntentSummary.Endpoint.STAKING -> flowStaking
  IntentSummary.Endpoint.VALIDATOR -> flowValidator
  IntentSummary.Endpoint.ARBITRUM -> flowArbitrum
  IntentSummary.Endpoint.HYPER_EVM -> flowHyperEvm
}
