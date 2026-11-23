// 生成物，勿手改（SIGLA-1501）。源头：modules/sigla-key-vault/i18n/native-signing/<locale>.json
// 重新生成：pnpm --filter mobile native-strings:gen；CI 以 native-strings:check 比对源头与本文件。
//
// 原生确认面文案编译进二进制常量，JS 运行时没有任何路径能读写它（父票 SIGLA-1492 决策 6）。
// 动作 / 字段按 Rust `SigningPreview` 的原文名查；查不到（nil / null）= 不在放行表内，调用方必须失败关闭。

import Foundation

struct NativeSigningStrings {
  struct Action {
    let title: String
    /// 只放与共享字段标签不同的覆盖项。
    let fieldLabels: [String: String]
  }

  let title: String
  let step: String
  let confirm: String
  let cancel: String
  let presenceReason: String
  let chainId: String
  let agentLocal: String
  let agentExternal: String
  let agentExternalWarning: String
  let ownHyperEvmDestination: String
  let linkStakingRequest: String
  let linkStakingFinalize: String
  let linkStakingWarning: String
  let toPerpTrue: String
  let toPerpFalse: String
  let delegate: String
  let undelegate: String
  let abstractionUnifiedAccount: String
  let abstractionPortfolioMargin: String
  let abstractionDisabled: String
  let dexPerps: String
  let dexSpot: String
  let noSubAccount: String
  let pairingTitle: String
  let pairingConfirm: String
  let pairingReportedByComputer: String
  let pairingUnknownComputer: String
  let pairingUnknownLocation: String
  let pairingSameNetwork: String
  let pairingDifferentNetwork: String
  let pairingCheckComputer: String
  let pairingLogsInAs: String
  let pairingLogsOut: String
  let pairingLimitReached: String
  let pairingScopeTrade: String
  let pairingScopeUnfunded: String
  let pairingScopeNoFunds: String
  let pairingScopeDuration: String
  let pairingDetails: String
  let botTitle: String
  let botRevokeTitle: String
  let botConfirm: String
  let botRevokeConfirm: String
  let botScopeTrade: String
  let botScopeNoFunds: String
  let botScopeValidUntil: String
  let botRevokeScope: String
  let agentBot: String
  let agentRemovalTitle: String
  let agentRemovalAddress: String
  let vaultName: String
  let requestExpiresIn: String
  let intentSignInTitle: String
  let intentSignInCta: String
  let intentCreateAccountAndSignInTitle: String
  let intentCreateAccountAndSignInCta: String
  let intentEnableTradingTitle: String
  let intentEnableTradingCta: String
  let intentAuthorizeDeviceAgentTitle: String
  let intentAuthorizeDeviceAgentCta: String
  let intentApproveBuilderFeeTitle: String
  let intentApproveBuilderFeeCta: String
  let intentWithdrawUsdcTitle: String
  let intentWithdrawUsdcCta: String
  let intentWithdrawUsdcCctpTitle: String
  let intentWithdrawUsdcCctpCta: String
  let intentSendSpotTokenTitle: String
  let intentSendSpotTokenCta: String
  let intentSendAssetTitle: String
  let intentSendAssetCta: String
  let intentTransferToOwnHyperEvmTitle: String
  let intentTransferToOwnHyperEvmCta: String
  let intentTransferBetweenPerpsAndSpotTitle: String
  let intentTransferBetweenPerpsAndSpotCta: String
  let intentStakingDepositTitle: String
  let intentStakingDepositCta: String
  let intentStakingWithdrawTitle: String
  let intentStakingWithdrawCta: String
  let intentDelegateTitle: String
  let intentDelegateCta: String
  let intentUndelegateTitle: String
  let intentUndelegateCta: String
  let intentLinkStakingAccountTitle: String
  let intentLinkStakingAccountCta: String
  let intentChangeAccountModeTitle: String
  let intentChangeAccountModeCta: String
  let intentDepositUsdcTitle: String
  let intentDepositUsdcCta: String
  let intentApproveUsdcForCoreDepositTitle: String
  let intentApproveUsdcForCoreDepositCta: String
  let intentDepositUsdcToCoreTitle: String
  let intentDepositUsdcToCoreCta: String
  let intentMoveHypeToCoreTitle: String
  let intentMoveHypeToCoreCta: String
  let intentRemoveAgentCta: String
  let scopeSignInNoTrade: String
  let scopeCreateAccountNoPermissions: String
  let scopeNoFunds: String
  let scopeDuration30Days: String
  let scopeDuration180Days: String
  let scopeEnableTradingTrade: String
  let scopeDeviceTrade: String
  let scopeRemoveAgent: String
  let flowHyperliquid: String
  let flowPerps: String
  let flowSpot: String
  let flowStaking: String
  let flowValidator: String
  let flowArbitrum: String
  let flowHyperEvm: String
  let destinationRecipient: String
  let destinationAgent: String
  let destinationValidator: String
  let destinationAccount: String
  let batchSignatures: String
  let batchOneFaceId: String
  let warningWithdrawTitle: String
  let warningWithdrawBody: String
  let warningTransferTitle: String
  let warningTransferBody: String
  let warningGrantExternalTitle: String
  let warningGrantExternalBody: String
  let warningLinkStakingTitle: String
  private let fieldLabels: [String: String]
  private let actions: [String: Action]

  /// Rust 放行表外的动作返回 nil：调用方必须失败关闭，不得拿原文顶替。
  func title(forAction action: String) -> String? {
    actions[action]?.title
  }

  /// 动作级覆盖优先，其次共享标签；动作本身不在表内则恒为 nil。
  func label(forField field: String, action: String) -> String? {
    guard let entry = actions[action] else { return nil }
    return entry.fieldLabels[field] ?? fieldLabels[field]
  }

  /// BCP-47 标签（`-` 或 `_` 分隔，大小写不敏感）→ 文案；依次试精确标签、语言-脚本、语言-地区、语言，最后回落源 locale。
  static func forLocale(_ tag: String) -> NativeSigningStrings {
    let parts = tag.replacingOccurrences(of: "_", with: "-").lowercased().split(separator: "-").map(String.init)
    guard let language = parts.first else { return enUS }
    let candidates = [parts.joined(separator: "-")] + parts.dropFirst().map { "\(language)-\($0)" } + [language]
    for candidate in candidates {
      if let locale = fallback[candidate], let strings = byLocale[locale] { return strings }
    }
    return enUS
  }

  private static let fallback: [String: String] = [
    "en-us": "en-US",
    "zh-cn": "zh-CN",
    "zh-tw": "zh-TW",
    "ko-kr": "ko-KR",
    "ja-jp": "ja-JP",
    "es-la": "es-LA",
    "tr-tr": "tr-TR",
    "de-de": "de-DE",
    "fr-fr": "fr-FR",
    "it-it": "it-IT",
    "pt-pt": "pt-PT",
    "fil-ph": "fil-PH",
    "th-th": "th-TH",
    "vi-vn": "vi-VN",
    "ms-my": "ms-MY",
    "id-id": "id-ID",
    "ru-ru": "ru-RU",
    "zh-hant": "zh-TW",
    "zh-hk": "zh-TW",
    "zh-mo": "zh-TW",
    "zh-hans": "zh-CN",
    "en": "en-US",
    "zh": "zh-CN",
    "ko": "ko-KR",
    "ja": "ja-JP",
    "es": "es-LA",
    "tr": "tr-TR",
    "de": "de-DE",
    "fr": "fr-FR",
    "it": "it-IT",
    "pt": "pt-PT",
    "fil": "fil-PH",
    "th": "th-TH",
    "vi": "vi-VN",
    "ms": "ms-MY",
    "id": "id-ID",
    "ru": "ru-RU",
  ]

  private static let byLocale: [String: NativeSigningStrings] = [
    "en-US": enUS,
    "zh-CN": zhCN,
    "zh-TW": zhTW,
    "ko-KR": koKR,
    "ja-JP": jaJP,
    "es-LA": esLA,
    "tr-TR": trTR,
    "de-DE": deDE,
    "fr-FR": frFR,
    "it-IT": itIT,
    "pt-PT": ptPT,
    "fil-PH": filPH,
    "th-TH": thTH,
    "vi-VN": viVN,
    "ms-MY": msMY,
    "id-ID": idID,
    "ru-RU": ruRU,
  ]

  static let enUS = NativeSigningStrings(
    title: "Review signature request",
    step: "Step",
    confirm: "Confirm and sign",
    cancel: "Cancel",
    presenceReason: "Verify your identity to sign",
    chainId: "Chain ID",
    agentLocal: "Trading agent on this device",
    agentExternal: "External device",
    agentExternalWarning: "This lets another device trade on your behalf. Continue only if you are authorizing a device you control.",
    ownHyperEvmDestination: "Your own HyperEVM address",
    linkStakingRequest: "This account asks to become the trading account of the staking account below.",
    linkStakingFinalize: "This staking account confirms the account below as its trading account.",
    linkStakingWarning: "Staking links are permanent and cannot be undone.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "Delegate",
    undelegate: "Undelegate",
    abstractionUnifiedAccount: "Unified Account",
    abstractionPortfolioMargin: "Portfolio Margin",
    abstractionDisabled: "Manual",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "None (main account)",
    pairingTitle: "Log in to Sigla on a computer?",
    pairingConfirm: "Log in",
    pairingReportedByComputer: "Reported by the computer",
    pairingUnknownComputer: "Unknown computer",
    pairingUnknownLocation: "Unknown location",
    pairingSameNetwork: "Same network as this phone",
    pairingDifferentNetwork: "Different network",
    pairingCheckComputer: "Make sure this computer is in front of you.",
    pairingLogsInAs: "Logs in as",
    pairingLogsOut: "Logs out",
    pairingLimitReached: "This account\u{2019}s computer limit is reached",
    pairingScopeTrade: "Trade on this computer",
    pairingScopeUnfunded: "Log in now \u{B7} turn on trading after you deposit",
    pairingScopeNoFunds: "Can\u{2019}t withdraw or transfer funds",
    pairingScopeDuration: "30 days \u{B7} log out anytime in Devices",
    pairingDetails: "Signature details",
    botTitle: "Let Sigla Bot trade for you?",
    botRevokeTitle: "Turn off Sigla Bot trading?",
    botConfirm: "Authorize",
    botRevokeConfirm: "Turn off",
    botScopeTrade: "Place and manage orders for you",
    botScopeNoFunds: "Can\u{2019}t withdraw or transfer funds",
    botScopeValidUntil: "Valid until",
    botRevokeScope: "Sigla Bot can no longer trade for you",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Remove this trading key?",
    agentRemovalAddress: "No one \u{2014} removes this key",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Expires in",
    intentSignInTitle: "Sign in to Sigla?",
    intentSignInCta: "Sign in",
    intentCreateAccountAndSignInTitle: "Add account and sign in to Sigla?",
    intentCreateAccountAndSignInCta: "Add and sign in",
    intentEnableTradingTitle: "Turn on trading on this device?",
    intentEnableTradingCta: "Turn on",
    intentAuthorizeDeviceAgentTitle: "Let another device trade for you?",
    intentAuthorizeDeviceAgentCta: "Authorize",
    intentApproveBuilderFeeTitle: "Approve Sigla\u{2019}s trading fee?",
    intentApproveBuilderFeeCta: "Approve",
    intentWithdrawUsdcTitle: "Withdraw USDC?",
    intentWithdrawUsdcCta: "Withdraw",
    intentWithdrawUsdcCctpTitle: "Withdraw USDC to Arbitrum?",
    intentWithdrawUsdcCctpCta: "Withdraw",
    intentSendSpotTokenTitle: "Send token?",
    intentSendSpotTokenCta: "Send",
    intentSendAssetTitle: "Send asset?",
    intentSendAssetCta: "Send",
    intentTransferToOwnHyperEvmTitle: "Move funds to your HyperEVM address?",
    intentTransferToOwnHyperEvmCta: "Transfer",
    intentTransferBetweenPerpsAndSpotTitle: "Transfer USDC between Perps and Spot?",
    intentTransferBetweenPerpsAndSpotCta: "Transfer",
    intentStakingDepositTitle: "Stake HYPE?",
    intentStakingDepositCta: "Stake",
    intentStakingWithdrawTitle: "Unstake HYPE?",
    intentStakingWithdrawCta: "Unstake",
    intentDelegateTitle: "Delegate HYPE?",
    intentDelegateCta: "Delegate",
    intentUndelegateTitle: "Undelegate HYPE?",
    intentUndelegateCta: "Undelegate",
    intentLinkStakingAccountTitle: "Link a staking account?",
    intentLinkStakingAccountCta: "Link",
    intentChangeAccountModeTitle: "Change account mode?",
    intentChangeAccountModeCta: "Change",
    intentDepositUsdcTitle: "Deposit USDC?",
    intentDepositUsdcCta: "Deposit",
    intentApproveUsdcForCoreDepositTitle: "Allow a USDC deposit to HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Allow",
    intentDepositUsdcToCoreTitle: "Deposit USDC to HyperCore?",
    intentDepositUsdcToCoreCta: "Deposit",
    intentMoveHypeToCoreTitle: "Move HYPE to HyperCore?",
    intentMoveHypeToCoreCta: "Move",
    intentRemoveAgentCta: "Remove",
    scopeSignInNoTrade: "Can\u{2019}t trade or move funds",
    scopeCreateAccountNoPermissions: "Doesn\u{2019}t request trading or transfer permissions",
    scopeNoFunds: "Can\u{2019}t withdraw or transfer funds",
    scopeDuration30Days: "Valid for 30 days",
    scopeDuration180Days: "Valid for 180 days",
    scopeEnableTradingTrade: "Place and manage orders on this device",
    scopeDeviceTrade: "Place and manage orders from that device",
    scopeRemoveAgent: "That key can no longer trade for you",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validator",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Recipient address",
    destinationAgent: "Agent address",
    destinationValidator: "Validator address",
    destinationAccount: "Linked account",
    batchSignatures: "Signatures",
    batchOneFaceId: "One Face ID for all",
    warningWithdrawTitle: "Withdrawals can\u{2019}t be undone",
    warningWithdrawBody: "If the address is wrong, the funds are lost.",
    warningTransferTitle: "Transfers can\u{2019}t be undone",
    warningTransferBody: "Hyperliquid can\u{2019}t reverse a transfer to the wrong account.",
    warningGrantExternalTitle: "Only for a device you control",
    warningGrantExternalBody: "Whoever holds this key can trade your account and lose funds through trading.",
    warningLinkStakingTitle: "Permanent",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid network",
      "agentAddress": "Agent address",
      "agentName": "Agent name",
      "nonce": "Nonce",
      "time": "Nonce (timestamp)",
      "maxFeeRate": "Max builder fee rate",
      "builder": "Builder address",
      "destination": "Recipient",
      "token": "Token",
      "amount": "Amount",
      "toPerp": "Direction",
      "sourceDex": "From",
      "destinationDex": "To",
      "fromSubAccount": "From sub-account",
      "destinationRecipient": "Recipient",
      "addressEncoding": "Address encoding",
      "destinationChainId": "Destination CCTP domain",
      "gasLimit": "Gas limit",
      "data": "Call data",
      "wei": "Amount (HYPE, 8-decimal base units)",
      "validator": "Validator",
      "isUndelegate": "Operation",
      "user": "Account",
      "isFinalize": "Link step",
      "abstraction": "Account mode",
      "to": "Contract",
      "chainId": "Chain ID",
      "recipient": "Recipient",
      "spender": "Spender",
      "maxFeePerGas": "Max fee per gas (wei)",
      "maxPriorityFeePerGas": "Max priority fee per gas (wei)",
      "maxGasCost": "Max network fee (wei)",
      "maxFee": "Max bridge fee (USDC, 6-decimal base units)",
      "siweDomain": "Service",
      "siweAddress": "Signing account",
      "siweStatement": "Statement",
      "siweUri": "Sign-in endpoint",
      "siweVersion": "Message version",
      "siweIssuedAt": "Issued at (UTC)",
      "siweExpirationTime": "Expires at (UTC)",
      "siweRequestId": "Request ID",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Authorize trading agent",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Approve builder fee",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Send spot token",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Withdraw USDC to Arbitrum",
        fieldLabels: [
          "destination": "Recipient on Arbitrum",
          "amount": "Amount (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Transfer USDC between Perps and Spot",
        fieldLabels: [
          "amount": "Amount (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Transfer asset",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Send USDC to Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Move HYPE into staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Move HYPE out of staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "Delegate or undelegate HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Link staking account",
        fieldLabels: [
          "user": "Linked account",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Change account mode",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Deposit USDC from Arbitrum",
        fieldLabels: [
          "token": "USDC contract",
          "recipient": "Hyperliquid bridge",
          "amount": "Amount (USDC, 6-decimal base units)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Deposit USDC from Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Recipient on Hyperliquid",
          "amount": "Amount (USDC, 6-decimal base units)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Approve USDC for HyperCore deposit",
        fieldLabels: [
          "amount": "Approval amount (USDC, 6-decimal base units)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "Deposit USDC from HyperEVM to HyperCore",
        fieldLabels: [
          "amount": "Amount (USDC, 6-decimal base units)",
          "destinationDex": "Destination dex (index)",
        ]
      ),
      "hypeToCore": Action(
        title: "Move HYPE from HyperEVM to HyperCore",
        fieldLabels: [
          "amount": "Amount (HYPE, 18-decimal wei)",
        ]
      ),
      "siglaLogin": Action(
        title: "Sign in to Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let zhCN = NativeSigningStrings(
    title: "\u{6838}\u{5BF9}\u{7B7E}\u{540D}\u{8BF7}\u{6C42}",
    step: "\u{6B65}\u{9AA4}",
    confirm: "\u{786E}\u{8BA4}\u{5E76}\u{7B7E}\u{540D}",
    cancel: "\u{53D6}\u{6D88}",
    presenceReason: "\u{9A8C}\u{8BC1}\u{8EAB}\u{4EFD}\u{4EE5}\u{5B8C}\u{6210}\u{7B7E}\u{540D}",
    chainId: "\u{94FE} ID",
    agentLocal: "\u{672C}\u{673A}\u{4EA4}\u{6613} agent",
    agentExternal: "\u{5916}\u{90E8}\u{8BBE}\u{5907}",
    agentExternalWarning: "\u{8FD9}\u{5C06}\u{6388}\u{6743}\u{53E6}\u{4E00}\u{53F0}\u{8BBE}\u{5907}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}\u{3002}\u{4EC5}\u{5728}\u{4F60}\u{6B63}\u{5728}\u{6388}\u{6743}\u{81EA}\u{5DF1}\u{7684}\u{8BBE}\u{5907}\u{65F6}\u{7EE7}\u{7EED}\u{3002}",
    ownHyperEvmDestination: "\u{4F60}\u{81EA}\u{5DF1}\u{7684} HyperEVM \u{5730}\u{5740}",
    linkStakingRequest: "\u{672C}\u{8D26}\u{6237}\u{7533}\u{8BF7}\u{6210}\u{4E3A}\u{4E0B}\u{65B9}\u{8D28}\u{62BC}\u{8D26}\u{6237}\u{7684}\u{4EA4}\u{6613}\u{8D26}\u{6237}\u{3002}",
    linkStakingFinalize: "\u{672C}\u{8D28}\u{62BC}\u{8D26}\u{6237}\u{786E}\u{8BA4}\u{5C06}\u{4E0B}\u{65B9}\u{8D26}\u{6237}\u{8BBE}\u{4E3A}\u{5176}\u{4EA4}\u{6613}\u{8D26}\u{6237}\u{3002}",
    linkStakingWarning: "\u{8D28}\u{62BC}\u{5173}\u{8054}\u{6C38}\u{4E45}\u{751F}\u{6548}\u{FF0C}\u{65E0}\u{6CD5}\u{89E3}\u{9664}\u{3002}",
    toPerpTrue: "\u{73B0}\u{8D27} \u{2192} \u{6C38}\u{7EED}\u{5408}\u{7EA6}",
    toPerpFalse: "\u{6C38}\u{7EED}\u{5408}\u{7EA6} \u{2192} \u{73B0}\u{8D27}",
    delegate: "\u{59D4}\u{6258}",
    undelegate: "\u{53D6}\u{6D88}\u{59D4}\u{6258}",
    abstractionUnifiedAccount: "\u{7EDF}\u{4E00}\u{8D26}\u{6237}",
    abstractionPortfolioMargin: "\u{7EC4}\u{5408}\u{4FDD}\u{8BC1}\u{91D1}",
    abstractionDisabled: "\u{624B}\u{52A8}",
    dexPerps: "\u{6C38}\u{7EED}\u{5408}\u{7EA6}",
    dexSpot: "\u{73B0}\u{8D27}",
    noSubAccount: "\u{65E0}\u{FF08}\u{4E3B}\u{8D26}\u{6237}\u{FF09}",
    pairingTitle: "\u{5728}\u{7535}\u{8111}\u{4E0A}\u{767B}\u{5F55} Sigla\u{FF1F}",
    pairingConfirm: "\u{767B}\u{5F55}",
    pairingReportedByComputer: "\u{7531}\u{7535}\u{8111}\u{4E0A}\u{62A5}",
    pairingUnknownComputer: "\u{672A}\u{77E5}\u{7535}\u{8111}",
    pairingUnknownLocation: "\u{672A}\u{77E5}\u{4F4D}\u{7F6E}",
    pairingSameNetwork: "\u{4E0E}\u{672C}\u{673A}\u{540C}\u{4E00}\u{7F51}\u{7EDC}",
    pairingDifferentNetwork: "\u{4E0D}\u{540C}\u{7F51}\u{7EDC}",
    pairingCheckComputer: "\u{8BF7}\u{786E}\u{8BA4}\u{8FD9}\u{53F0}\u{7535}\u{8111}\u{5C31}\u{5728}\u{4F60}\u{9762}\u{524D}\u{3002}",
    pairingLogsInAs: "\u{767B}\u{5F55}\u{8D26}\u{6237}",
    pairingLogsOut: "\u{5C06}\u{9000}\u{51FA}",
    pairingLimitReached: "\u{6B64}\u{8D26}\u{6237}\u{7684}\u{7535}\u{8111}\u{6570}\u{91CF}\u{5DF2}\u{8FBE}\u{4E0A}\u{9650}",
    pairingScopeTrade: "\u{53EF}\u{5728}\u{8FD9}\u{53F0}\u{7535}\u{8111}\u{4E0A}\u{4EA4}\u{6613}",
    pairingScopeUnfunded: "\u{73B0}\u{5728}\u{767B}\u{5F55} \u{B7} \u{5165}\u{91D1}\u{540E}\u{5728}\u{7535}\u{8111}\u{4E0A}\u{5F00}\u{542F}\u{4EA4}\u{6613}",
    pairingScopeNoFunds: "\u{4E0D}\u{80FD}\u{63D0}\u{73B0}\u{6216}\u{8F6C}\u{8D26}",
    pairingScopeDuration: "30 \u{5929} \u{B7} \u{53EF}\u{968F}\u{65F6}\u{5728}\u{8BBE}\u{5907}\u{7BA1}\u{7406}\u{4E2D}\u{9000}\u{51FA}",
    pairingDetails: "\u{7B7E}\u{540D}\u{8BE6}\u{60C5}",
    botTitle: "\u{6388}\u{6743} Sigla Bot \u{4EE3}\u{4F60}\u{4E0B}\u{5355}\u{FF1F}",
    botRevokeTitle: "\u{505C}\u{7528} Sigla Bot \u{4EA4}\u{6613}\u{FF1F}",
    botConfirm: "\u{6388}\u{6743}",
    botRevokeConfirm: "\u{505C}\u{7528}",
    botScopeTrade: "\u{4EE3}\u{4F60}\u{4E0B}\u{5355}\u{548C}\u{7BA1}\u{7406}\u{8BA2}\u{5355}",
    botScopeNoFunds: "\u{4E0D}\u{80FD}\u{63D0}\u{73B0}\u{6216}\u{8F6C}\u{8D26}",
    botScopeValidUntil: "\u{5230}\u{671F}",
    botRevokeScope: "Sigla Bot \u{5C06}\u{4E0D}\u{80FD}\u{518D}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "\u{79FB}\u{9664}\u{8FD9}\u{628A}\u{4EA4}\u{6613}\u{5BC6}\u{94A5}\u{FF1F}",
    agentRemovalAddress: "\u{65E0}\u{4EBA}\u{6301}\u{6709}\u{2014}\u{2014}\u{79FB}\u{9664}\u{8FD9}\u{628A}\u{5BC6}\u{94A5}",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "\u{5269}\u{4F59}\u{65F6}\u{95F4}",
    intentSignInTitle: "\u{767B}\u{5F55} Sigla\u{FF1F}",
    intentSignInCta: "\u{767B}\u{5F55}",
    intentCreateAccountAndSignInTitle: "\u{6DFB}\u{52A0}\u{8D26}\u{6237}\u{5E76}\u{767B}\u{5F55} Sigla\u{FF1F}",
    intentCreateAccountAndSignInCta: "\u{6DFB}\u{52A0}\u{5E76}\u{767B}\u{5F55}",
    intentEnableTradingTitle: "\u{5728}\u{6B64}\u{8BBE}\u{5907}\u{4E0A}\u{5F00}\u{542F}\u{4EA4}\u{6613}\u{FF1F}",
    intentEnableTradingCta: "\u{5F00}\u{542F}",
    intentAuthorizeDeviceAgentTitle: "\u{8BA9}\u{53E6}\u{4E00}\u{53F0}\u{8BBE}\u{5907}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}\u{FF1F}",
    intentAuthorizeDeviceAgentCta: "\u{6388}\u{6743}",
    intentApproveBuilderFeeTitle: "\u{6279}\u{51C6} Sigla \u{7684}\u{4EA4}\u{6613}\u{8D39}\u{7528}\u{FF1F}",
    intentApproveBuilderFeeCta: "\u{6279}\u{51C6}",
    intentWithdrawUsdcTitle: "\u{63D0}\u{73B0} USDC\u{FF1F}",
    intentWithdrawUsdcCta: "\u{63D0}\u{73B0}",
    intentWithdrawUsdcCctpTitle: "\u{63D0}\u{73B0} USDC \u{5230} Arbitrum\u{FF1F}",
    intentWithdrawUsdcCctpCta: "\u{63D0}\u{73B0}",
    intentSendSpotTokenTitle: "\u{53D1}\u{9001}\u{4EE3}\u{5E01}\u{FF1F}",
    intentSendSpotTokenCta: "\u{53D1}\u{9001}",
    intentSendAssetTitle: "\u{53D1}\u{9001}\u{8D44}\u{4EA7}\u{FF1F}",
    intentSendAssetCta: "\u{53D1}\u{9001}",
    intentTransferToOwnHyperEvmTitle: "\u{5C06}\u{8D44}\u{91D1}\u{8F6C}\u{5230}\u{4F60}\u{7684} HyperEVM \u{5730}\u{5740}\u{FF1F}",
    intentTransferToOwnHyperEvmCta: "\u{8F6C}\u{8D26}",
    intentTransferBetweenPerpsAndSpotTitle: "\u{5728}\u{6C38}\u{7EED}\u{5408}\u{7EA6}\u{4E0E}\u{73B0}\u{8D27}\u{95F4}\u{5212}\u{8F6C} USDC\u{FF1F}",
    intentTransferBetweenPerpsAndSpotCta: "\u{5212}\u{8F6C}",
    intentStakingDepositTitle: "\u{8D28}\u{62BC} HYPE\u{FF1F}",
    intentStakingDepositCta: "\u{8D28}\u{62BC}",
    intentStakingWithdrawTitle: "\u{89E3}\u{9664}\u{8D28}\u{62BC} HYPE\u{FF1F}",
    intentStakingWithdrawCta: "\u{89E3}\u{9664}\u{8D28}\u{62BC}",
    intentDelegateTitle: "\u{59D4}\u{6258} HYPE\u{FF1F}",
    intentDelegateCta: "\u{59D4}\u{6258}",
    intentUndelegateTitle: "\u{53D6}\u{6D88}\u{59D4}\u{6258} HYPE\u{FF1F}",
    intentUndelegateCta: "\u{53D6}\u{6D88}\u{59D4}\u{6258}",
    intentLinkStakingAccountTitle: "\u{5173}\u{8054}\u{8D28}\u{62BC}\u{8D26}\u{6237}\u{FF1F}",
    intentLinkStakingAccountCta: "\u{5173}\u{8054}",
    intentChangeAccountModeTitle: "\u{5207}\u{6362}\u{8D26}\u{6237}\u{6A21}\u{5F0F}\u{FF1F}",
    intentChangeAccountModeCta: "\u{5207}\u{6362}",
    intentDepositUsdcTitle: "\u{5145}\u{503C} USDC\u{FF1F}",
    intentDepositUsdcCta: "\u{5145}\u{503C}",
    intentApproveUsdcForCoreDepositTitle: "\u{5141}\u{8BB8}\u{5411} HyperCore \u{5145}\u{503C} USDC\u{FF1F}",
    intentApproveUsdcForCoreDepositCta: "\u{5141}\u{8BB8}",
    intentDepositUsdcToCoreTitle: "\u{5145}\u{503C} USDC \u{5230} HyperCore\u{FF1F}",
    intentDepositUsdcToCoreCta: "\u{5145}\u{503C}",
    intentMoveHypeToCoreTitle: "\u{5C06} HYPE \u{8F6C}\u{5230} HyperCore\u{FF1F}",
    intentMoveHypeToCoreCta: "\u{8F6C}\u{5165}",
    intentRemoveAgentCta: "\u{79FB}\u{9664}",
    scopeSignInNoTrade: "\u{4E0D}\u{80FD}\u{4EA4}\u{6613}\u{6216}\u{8F6C}\u{79FB}\u{8D44}\u{91D1}",
    scopeCreateAccountNoPermissions: "\u{4E0D}\u{8BF7}\u{6C42}\u{4EA4}\u{6613}\u{6216}\u{8F6C}\u{8D26}\u{6743}\u{9650}",
    scopeNoFunds: "\u{4E0D}\u{80FD}\u{63D0}\u{73B0}\u{6216}\u{8F6C}\u{8D26}",
    scopeDuration30Days: "\u{6709}\u{6548}\u{671F} 30 \u{5929}",
    scopeDuration180Days: "\u{6709}\u{6548}\u{671F} 180 \u{5929}",
    scopeEnableTradingTrade: "\u{53EF}\u{5728}\u{6B64}\u{8BBE}\u{5907}\u{4E0A}\u{4E0B}\u{5355}\u{548C}\u{7BA1}\u{7406}\u{8BA2}\u{5355}",
    scopeDeviceTrade: "\u{53EF}\u{5728}\u{8BE5}\u{8BBE}\u{5907}\u{4E0A}\u{4E0B}\u{5355}\u{548C}\u{7BA1}\u{7406}\u{8BA2}\u{5355}",
    scopeRemoveAgent: "\u{8BE5}\u{5BC6}\u{94A5}\u{5C06}\u{4E0D}\u{80FD}\u{518D}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "\u{6C38}\u{7EED}\u{5408}\u{7EA6}",
    flowSpot: "\u{73B0}\u{8D27}",
    flowStaking: "\u{8D28}\u{62BC}",
    flowValidator: "\u{9A8C}\u{8BC1}\u{8005}",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "\u{6536}\u{6B3E}\u{5730}\u{5740}",
    destinationAgent: "Agent \u{5730}\u{5740}",
    destinationValidator: "\u{9A8C}\u{8BC1}\u{8005}\u{5730}\u{5740}",
    destinationAccount: "\u{5173}\u{8054}\u{8D26}\u{6237}",
    batchSignatures: "\u{7B7E}\u{540D}",
    batchOneFaceId: "\u{4E00}\u{6B21} Face ID \u{5168}\u{90E8}\u{786E}\u{8BA4}",
    warningWithdrawTitle: "\u{63D0}\u{73B0}\u{65E0}\u{6CD5}\u{64A4}\u{9500}",
    warningWithdrawBody: "\u{5982}\u{679C}\u{5730}\u{5740}\u{6709}\u{8BEF}\u{FF0C}\u{8D44}\u{91D1}\u{5C06}\u{4E22}\u{5931}\u{3002}",
    warningTransferTitle: "\u{8F6C}\u{8D26}\u{65E0}\u{6CD5}\u{64A4}\u{9500}",
    warningTransferBody: "Hyperliquid \u{65E0}\u{6CD5}\u{64A4}\u{56DE}\u{8F6C}\u{5165}\u{9519}\u{8BEF}\u{8D26}\u{6237}\u{7684}\u{8F6C}\u{8D26}\u{3002}",
    warningGrantExternalTitle: "\u{4EC5}\u{9650}\u{4F60}\u{63A7}\u{5236}\u{7684}\u{8BBE}\u{5907}",
    warningGrantExternalBody: "\u{6301}\u{6709}\u{6B64}\u{5BC6}\u{94A5}\u{7684}\u{4EBA}\u{53EF}\u{4EE5}\u{7528}\u{4F60}\u{7684}\u{8D26}\u{6237}\u{4EA4}\u{6613}\u{FF0C}\u{5E76}\u{53EF}\u{80FD}\u{56E0}\u{4EA4}\u{6613}\u{800C}\u{635F}\u{5931}\u{8D44}\u{91D1}\u{3002}",
    warningLinkStakingTitle: "\u{6C38}\u{4E45}\u{751F}\u{6548}",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid \u{7F51}\u{7EDC}",
      "agentAddress": "Agent \u{5730}\u{5740}",
      "agentName": "Agent \u{540D}\u{79F0}",
      "nonce": "Nonce",
      "time": "Nonce\u{FF08}\u{65F6}\u{95F4}\u{6233}\u{FF09}",
      "maxFeeRate": "builder \u{8D39}\u{7387}\u{4E0A}\u{9650}",
      "builder": "Builder \u{5730}\u{5740}",
      "destination": "\u{6536}\u{6B3E}\u{5730}\u{5740}",
      "token": "\u{4EE3}\u{5E01}",
      "amount": "\u{6570}\u{91CF}",
      "toPerp": "\u{65B9}\u{5411}",
      "sourceDex": "\u{8F6C}\u{51FA}",
      "destinationDex": "\u{8F6C}\u{5165}",
      "fromSubAccount": "\u{8F6C}\u{51FA}\u{5B50}\u{8D26}\u{6237}",
      "destinationRecipient": "\u{6536}\u{6B3E}\u{5730}\u{5740}",
      "addressEncoding": "\u{5730}\u{5740}\u{7F16}\u{7801}",
      "destinationChainId": "\u{76EE}\u{6807} CCTP domain",
      "gasLimit": "Gas \u{4E0A}\u{9650}",
      "data": "\u{8C03}\u{7528}\u{6570}\u{636E}",
      "wei": "\u{6570}\u{91CF}\u{FF08}HYPE\u{FF0C}8 \u{4F4D}\u{5C0F}\u{6570}\u{6700}\u{5C0F}\u{5355}\u{4F4D}\u{FF09}",
      "validator": "\u{9A8C}\u{8BC1}\u{8005}",
      "isUndelegate": "\u{64CD}\u{4F5C}",
      "user": "\u{8D26}\u{6237}",
      "isFinalize": "\u{5173}\u{8054}\u{6B65}\u{9AA4}",
      "abstraction": "\u{8D26}\u{6237}\u{6A21}\u{5F0F}",
      "to": "\u{5408}\u{7EA6}",
      "chainId": "\u{94FE} ID",
      "recipient": "\u{6536}\u{6B3E}\u{65B9}",
      "spender": "\u{6388}\u{6743}\u{5BF9}\u{8C61}",
      "maxFeePerGas": "\u{5355}\u{4F4D} Gas \u{6700}\u{9AD8}\u{8D39}\u{7528}\u{FF08}wei\u{FF09}",
      "maxPriorityFeePerGas": "\u{5355}\u{4F4D} Gas \u{6700}\u{9AD8}\u{4F18}\u{5148}\u{8D39}\u{FF08}wei\u{FF09}",
      "maxGasCost": "\u{6700}\u{9AD8}\u{7F51}\u{7EDC}\u{8D39}\u{FF08}wei\u{FF09}",
      "maxFee": "\u{8DE8}\u{94FE}\u{6865}\u{8D39}\u{7528}\u{4E0A}\u{9650}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6570}\u{6700}\u{5C0F}\u{5355}\u{4F4D}\u{FF09}",
      "siweDomain": "\u{670D}\u{52A1}",
      "siweAddress": "\u{7B7E}\u{540D}\u{8D26}\u{6237}",
      "siweStatement": "\u{58F0}\u{660E}",
      "siweUri": "\u{767B}\u{5F55}\u{5730}\u{5740}",
      "siweVersion": "\u{6D88}\u{606F}\u{7248}\u{672C}",
      "siweIssuedAt": "\u{7B7E}\u{53D1}\u{65F6}\u{95F4}\u{FF08}UTC\u{FF09}",
      "siweExpirationTime": "\u{8FC7}\u{671F}\u{65F6}\u{95F4}\u{FF08}UTC\u{FF09}",
      "siweRequestId": "\u{8BF7}\u{6C42} ID",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "\u{6388}\u{6743}\u{4EA4}\u{6613} agent",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "\u{6279}\u{51C6} builder \u{8D39}\u{7528}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "\u{53D1}\u{9001}\u{73B0}\u{8D27}\u{4EE3}\u{5E01}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "\u{63D0}\u{73B0} USDC \u{5230} Arbitrum",
        fieldLabels: [
          "destination": "Arbitrum \u{6536}\u{6B3E}\u{5730}\u{5740}",
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{FF09}",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "\u{5728}\u{6C38}\u{7EED}\u{5408}\u{7EA6}\u{4E0E}\u{73B0}\u{8D27}\u{95F4}\u{5212}\u{8F6C} USDC",
        fieldLabels: [
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{FF09}",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "\u{5212}\u{8F6C}\u{8D44}\u{4EA7}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "\u{53D1}\u{9001} USDC \u{5230} Arbitrum\u{FF08}CCTP\u{FF09}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "\u{5C06} HYPE \u{8F6C}\u{5165}\u{8D28}\u{62BC}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "\u{5C06} HYPE \u{8F6C}\u{51FA}\u{8D28}\u{62BC}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "\u{59D4}\u{6258}\u{6216}\u{53D6}\u{6D88}\u{59D4}\u{6258} HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "\u{5173}\u{8054}\u{8D28}\u{62BC}\u{8D26}\u{6237}",
        fieldLabels: [
          "user": "\u{5173}\u{8054}\u{8D26}\u{6237}",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "\u{5207}\u{6362}\u{8D26}\u{6237}\u{6A21}\u{5F0F}",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "\u{4ECE} Arbitrum \u{5145}\u{503C} USDC",
        fieldLabels: [
          "token": "USDC \u{5408}\u{7EA6}",
          "recipient": "Hyperliquid \u{8DE8}\u{94FE}\u{6865}",
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6570}\u{6700}\u{5C0F}\u{5355}\u{4F4D}\u{FF09}",
        ]
      ),
      "cctpDeposit": Action(
        title: "\u{4ECE} Arbitrum \u{5145}\u{503C} USDC\u{FF08}CCTP\u{FF09}",
        fieldLabels: [
          "recipient": "Hyperliquid \u{6536}\u{6B3E}\u{5730}\u{5740}",
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6570}\u{6700}\u{5C0F}\u{5355}\u{4F4D}\u{FF09}",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "\u{6388}\u{6743} USDC \u{7528}\u{4E8E}\u{5145}\u{503C}\u{5230} HyperCore",
        fieldLabels: [
          "amount": "\u{6388}\u{6743}\u{6570}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6570}\u{6700}\u{5C0F}\u{5355}\u{4F4D}\u{FF09}",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "\u{4ECE} HyperEVM \u{5145}\u{503C} USDC \u{5230} HyperCore",
        fieldLabels: [
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6570}\u{6700}\u{5C0F}\u{5355}\u{4F4D}\u{FF09}",
          "destinationDex": "\u{76EE}\u{6807} dex\u{FF08}\u{5E8F}\u{53F7}\u{FF09}",
        ]
      ),
      "hypeToCore": Action(
        title: "\u{5C06} HYPE \u{4ECE} HyperEVM \u{8F6C}\u{5230} HyperCore",
        fieldLabels: [
          "amount": "\u{6570}\u{91CF}\u{FF08}HYPE\u{FF0C}18 \u{4F4D}\u{5C0F}\u{6570} wei\u{FF09}",
        ]
      ),
      "siglaLogin": Action(
        title: "\u{767B}\u{5F55} Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let zhTW = NativeSigningStrings(
    title: "\u{6838}\u{5C0D}\u{7C3D}\u{540D}\u{8ACB}\u{6C42}",
    step: "\u{6B65}\u{9A5F}",
    confirm: "\u{78BA}\u{8A8D}\u{4E26}\u{7C3D}\u{540D}",
    cancel: "\u{53D6}\u{6D88}",
    presenceReason: "\u{9A57}\u{8B49}\u{8EAB}\u{5206}\u{4EE5}\u{5B8C}\u{6210}\u{7C3D}\u{540D}",
    chainId: "\u{93C8} ID",
    agentLocal: "\u{672C}\u{6A5F}\u{4EA4}\u{6613} agent",
    agentExternal: "\u{5916}\u{90E8}\u{88DD}\u{7F6E}",
    agentExternalWarning: "\u{9019}\u{5C07}\u{6388}\u{6B0A}\u{53E6}\u{4E00}\u{53F0}\u{88DD}\u{7F6E}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}\u{3002}\u{50C5}\u{5728}\u{4F60}\u{6B63}\u{5728}\u{6388}\u{6B0A}\u{81EA}\u{5DF1}\u{7684}\u{88DD}\u{7F6E}\u{6642}\u{7E7C}\u{7E8C}\u{3002}",
    ownHyperEvmDestination: "\u{4F60}\u{81EA}\u{5DF1}\u{7684} HyperEVM \u{5730}\u{5740}",
    linkStakingRequest: "\u{672C}\u{5E33}\u{6236}\u{7533}\u{8ACB}\u{6210}\u{70BA}\u{4E0B}\u{65B9}\u{8CEA}\u{62BC}\u{5E33}\u{6236}\u{7684}\u{4EA4}\u{6613}\u{5E33}\u{6236}\u{3002}",
    linkStakingFinalize: "\u{672C}\u{8CEA}\u{62BC}\u{5E33}\u{6236}\u{78BA}\u{8A8D}\u{5C07}\u{4E0B}\u{65B9}\u{5E33}\u{6236}\u{8A2D}\u{70BA}\u{5176}\u{4EA4}\u{6613}\u{5E33}\u{6236}\u{3002}",
    linkStakingWarning: "\u{8CEA}\u{62BC}\u{9023}\u{7D50}\u{6C38}\u{4E45}\u{751F}\u{6548}\u{FF0C}\u{7121}\u{6CD5}\u{89E3}\u{9664}\u{3002}",
    toPerpTrue: "\u{73FE}\u{8CA8} \u{2192} \u{6C38}\u{7E8C}\u{5408}\u{7D04}",
    toPerpFalse: "\u{6C38}\u{7E8C}\u{5408}\u{7D04} \u{2192} \u{73FE}\u{8CA8}",
    delegate: "\u{59D4}\u{8A17}",
    undelegate: "\u{53D6}\u{6D88}\u{59D4}\u{8A17}",
    abstractionUnifiedAccount: "\u{7D71}\u{4E00}\u{5E33}\u{6236}",
    abstractionPortfolioMargin: "\u{6295}\u{8CC7}\u{7D44}\u{5408}\u{4FDD}\u{8B49}\u{91D1}",
    abstractionDisabled: "\u{624B}\u{52D5}",
    dexPerps: "\u{6C38}\u{7E8C}\u{5408}\u{7D04}",
    dexSpot: "\u{73FE}\u{8CA8}",
    noSubAccount: "\u{7121}\u{FF08}\u{4E3B}\u{5E33}\u{6236}\u{FF09}",
    pairingTitle: "\u{5728}\u{96FB}\u{8166}\u{4E0A}\u{767B}\u{5165} Sigla\u{FF1F}",
    pairingConfirm: "\u{767B}\u{5165}",
    pairingReportedByComputer: "\u{7531}\u{96FB}\u{8166}\u{56DE}\u{5831}",
    pairingUnknownComputer: "\u{672A}\u{77E5}\u{96FB}\u{8166}",
    pairingUnknownLocation: "\u{672A}\u{77E5}\u{4F4D}\u{7F6E}",
    pairingSameNetwork: "\u{8207}\u{672C}\u{6A5F}\u{540C}\u{4E00}\u{7DB2}\u{8DEF}",
    pairingDifferentNetwork: "\u{4E0D}\u{540C}\u{7DB2}\u{8DEF}",
    pairingCheckComputer: "\u{8ACB}\u{78BA}\u{8A8D}\u{9019}\u{53F0}\u{96FB}\u{8166}\u{5C31}\u{5728}\u{4F60}\u{9762}\u{524D}\u{3002}",
    pairingLogsInAs: "\u{767B}\u{5165}\u{5E33}\u{6236}",
    pairingLogsOut: "\u{5C07}\u{767B}\u{51FA}",
    pairingLimitReached: "\u{6B64}\u{5E33}\u{6236}\u{7684}\u{96FB}\u{8166}\u{6578}\u{91CF}\u{5DF2}\u{9054}\u{4E0A}\u{9650}",
    pairingScopeTrade: "\u{53EF}\u{5728}\u{9019}\u{53F0}\u{96FB}\u{8166}\u{4E0A}\u{4EA4}\u{6613}",
    pairingScopeUnfunded: "\u{73FE}\u{5728}\u{767B}\u{5165} \u{B7} \u{5165}\u{91D1}\u{5F8C}\u{5728}\u{96FB}\u{8166}\u{4E0A}\u{958B}\u{555F}\u{4EA4}\u{6613}",
    pairingScopeNoFunds: "\u{4E0D}\u{80FD}\u{63D0}\u{9818}\u{6216}\u{8F49}\u{5E33}",
    pairingScopeDuration: "30 \u{5929} \u{B7} \u{53EF}\u{96A8}\u{6642}\u{5728}\u{88DD}\u{7F6E}\u{7BA1}\u{7406}\u{4E2D}\u{767B}\u{51FA}",
    pairingDetails: "\u{7C3D}\u{540D}\u{8A73}\u{60C5}",
    botTitle: "\u{6388}\u{6B0A} Sigla Bot \u{4EE3}\u{4F60}\u{4E0B}\u{55AE}\u{FF1F}",
    botRevokeTitle: "\u{505C}\u{7528} Sigla Bot \u{4EA4}\u{6613}\u{FF1F}",
    botConfirm: "\u{6388}\u{6B0A}",
    botRevokeConfirm: "\u{505C}\u{7528}",
    botScopeTrade: "\u{4EE3}\u{4F60}\u{4E0B}\u{55AE}\u{548C}\u{7BA1}\u{7406}\u{8A02}\u{55AE}",
    botScopeNoFunds: "\u{4E0D}\u{80FD}\u{63D0}\u{9818}\u{6216}\u{8F49}\u{5E33}",
    botScopeValidUntil: "\u{5230}\u{671F}",
    botRevokeScope: "Sigla Bot \u{5C07}\u{4E0D}\u{80FD}\u{518D}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "\u{79FB}\u{9664}\u{9019}\u{628A}\u{4EA4}\u{6613}\u{5BC6}\u{9470}\u{FF1F}",
    agentRemovalAddress: "\u{7121}\u{4EBA}\u{6301}\u{6709}\u{2014}\u{2014}\u{79FB}\u{9664}\u{9019}\u{628A}\u{5BC6}\u{9470}",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "\u{5269}\u{9918}\u{6642}\u{9593}",
    intentSignInTitle: "\u{767B}\u{5165} Sigla\u{FF1F}",
    intentSignInCta: "\u{767B}\u{5165}",
    intentCreateAccountAndSignInTitle: "\u{65B0}\u{589E}\u{5E33}\u{6236}\u{4E26}\u{767B}\u{5165} Sigla\u{FF1F}",
    intentCreateAccountAndSignInCta: "\u{65B0}\u{589E}\u{4E26}\u{767B}\u{5165}",
    intentEnableTradingTitle: "\u{5728}\u{6B64}\u{88DD}\u{7F6E}\u{4E0A}\u{958B}\u{555F}\u{4EA4}\u{6613}\u{FF1F}",
    intentEnableTradingCta: "\u{958B}\u{555F}",
    intentAuthorizeDeviceAgentTitle: "\u{8B93}\u{53E6}\u{4E00}\u{53F0}\u{88DD}\u{7F6E}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}\u{FF1F}",
    intentAuthorizeDeviceAgentCta: "\u{6388}\u{6B0A}",
    intentApproveBuilderFeeTitle: "\u{6838}\u{51C6} Sigla \u{7684}\u{4EA4}\u{6613}\u{8CBB}\u{7528}\u{FF1F}",
    intentApproveBuilderFeeCta: "\u{6838}\u{51C6}",
    intentWithdrawUsdcTitle: "\u{63D0}\u{9818} USDC\u{FF1F}",
    intentWithdrawUsdcCta: "\u{63D0}\u{9818}",
    intentWithdrawUsdcCctpTitle: "\u{63D0}\u{9818} USDC \u{5230} Arbitrum\u{FF1F}",
    intentWithdrawUsdcCctpCta: "\u{63D0}\u{9818}",
    intentSendSpotTokenTitle: "\u{50B3}\u{9001}\u{4EE3}\u{5E63}\u{FF1F}",
    intentSendSpotTokenCta: "\u{50B3}\u{9001}",
    intentSendAssetTitle: "\u{50B3}\u{9001}\u{8CC7}\u{7522}\u{FF1F}",
    intentSendAssetCta: "\u{50B3}\u{9001}",
    intentTransferToOwnHyperEvmTitle: "\u{5C07}\u{8CC7}\u{91D1}\u{8F49}\u{5230}\u{4F60}\u{7684} HyperEVM \u{5730}\u{5740}\u{FF1F}",
    intentTransferToOwnHyperEvmCta: "\u{8F49}\u{5E33}",
    intentTransferBetweenPerpsAndSpotTitle: "\u{5728}\u{6C38}\u{7E8C}\u{5408}\u{7D04}\u{8207}\u{73FE}\u{8CA8}\u{9593}\u{5283}\u{8F49} USDC\u{FF1F}",
    intentTransferBetweenPerpsAndSpotCta: "\u{5283}\u{8F49}",
    intentStakingDepositTitle: "\u{8CEA}\u{62BC} HYPE\u{FF1F}",
    intentStakingDepositCta: "\u{8CEA}\u{62BC}",
    intentStakingWithdrawTitle: "\u{89E3}\u{9664}\u{8CEA}\u{62BC} HYPE\u{FF1F}",
    intentStakingWithdrawCta: "\u{89E3}\u{9664}\u{8CEA}\u{62BC}",
    intentDelegateTitle: "\u{59D4}\u{8A17} HYPE\u{FF1F}",
    intentDelegateCta: "\u{59D4}\u{8A17}",
    intentUndelegateTitle: "\u{53D6}\u{6D88}\u{59D4}\u{8A17} HYPE\u{FF1F}",
    intentUndelegateCta: "\u{53D6}\u{6D88}\u{59D4}\u{8A17}",
    intentLinkStakingAccountTitle: "\u{9023}\u{7D50}\u{8CEA}\u{62BC}\u{5E33}\u{6236}\u{FF1F}",
    intentLinkStakingAccountCta: "\u{9023}\u{7D50}",
    intentChangeAccountModeTitle: "\u{5207}\u{63DB}\u{5E33}\u{6236}\u{6A21}\u{5F0F}\u{FF1F}",
    intentChangeAccountModeCta: "\u{5207}\u{63DB}",
    intentDepositUsdcTitle: "\u{5165}\u{91D1} USDC\u{FF1F}",
    intentDepositUsdcCta: "\u{5165}\u{91D1}",
    intentApproveUsdcForCoreDepositTitle: "\u{5141}\u{8A31}\u{5411} HyperCore \u{5165}\u{91D1} USDC\u{FF1F}",
    intentApproveUsdcForCoreDepositCta: "\u{5141}\u{8A31}",
    intentDepositUsdcToCoreTitle: "\u{5165}\u{91D1} USDC \u{5230} HyperCore\u{FF1F}",
    intentDepositUsdcToCoreCta: "\u{5165}\u{91D1}",
    intentMoveHypeToCoreTitle: "\u{5C07} HYPE \u{8F49}\u{5230} HyperCore\u{FF1F}",
    intentMoveHypeToCoreCta: "\u{8F49}\u{5165}",
    intentRemoveAgentCta: "\u{79FB}\u{9664}",
    scopeSignInNoTrade: "\u{4E0D}\u{80FD}\u{4EA4}\u{6613}\u{6216}\u{8F49}\u{79FB}\u{8CC7}\u{91D1}",
    scopeCreateAccountNoPermissions: "\u{4E0D}\u{8981}\u{6C42}\u{4EA4}\u{6613}\u{6216}\u{8F49}\u{5E33}\u{6B0A}\u{9650}",
    scopeNoFunds: "\u{4E0D}\u{80FD}\u{63D0}\u{9818}\u{6216}\u{8F49}\u{5E33}",
    scopeDuration30Days: "\u{6709}\u{6548}\u{671F} 30 \u{5929}",
    scopeDuration180Days: "\u{6709}\u{6548}\u{671F} 180 \u{5929}",
    scopeEnableTradingTrade: "\u{53EF}\u{5728}\u{6B64}\u{88DD}\u{7F6E}\u{4E0A}\u{4E0B}\u{55AE}\u{548C}\u{7BA1}\u{7406}\u{8A02}\u{55AE}",
    scopeDeviceTrade: "\u{53EF}\u{5728}\u{8A72}\u{88DD}\u{7F6E}\u{4E0A}\u{4E0B}\u{55AE}\u{548C}\u{7BA1}\u{7406}\u{8A02}\u{55AE}",
    scopeRemoveAgent: "\u{8A72}\u{5BC6}\u{9470}\u{5C07}\u{4E0D}\u{80FD}\u{518D}\u{4EE3}\u{4F60}\u{4EA4}\u{6613}",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "\u{6C38}\u{7E8C}\u{5408}\u{7D04}",
    flowSpot: "\u{73FE}\u{8CA8}",
    flowStaking: "\u{8CEA}\u{62BC}",
    flowValidator: "\u{9A57}\u{8B49}\u{8005}",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "\u{6536}\u{6B3E}\u{5730}\u{5740}",
    destinationAgent: "Agent \u{5730}\u{5740}",
    destinationValidator: "\u{9A57}\u{8B49}\u{8005}\u{5730}\u{5740}",
    destinationAccount: "\u{9023}\u{7D50}\u{5E33}\u{6236}",
    batchSignatures: "\u{7C3D}\u{540D}",
    batchOneFaceId: "\u{4E00}\u{6B21} Face ID \u{5168}\u{90E8}\u{78BA}\u{8A8D}",
    warningWithdrawTitle: "\u{63D0}\u{9818}\u{7121}\u{6CD5}\u{5FA9}\u{539F}",
    warningWithdrawBody: "\u{5982}\u{679C}\u{5730}\u{5740}\u{6709}\u{8AA4}\u{FF0C}\u{8CC7}\u{91D1}\u{5C07}\u{6703}\u{907A}\u{5931}\u{3002}",
    warningTransferTitle: "\u{8F49}\u{5E33}\u{7121}\u{6CD5}\u{5FA9}\u{539F}",
    warningTransferBody: "Hyperliquid \u{7121}\u{6CD5}\u{64A4}\u{56DE}\u{8F49}\u{5165}\u{932F}\u{8AA4}\u{5E33}\u{6236}\u{7684}\u{8F49}\u{5E33}\u{3002}",
    warningGrantExternalTitle: "\u{50C5}\u{9650}\u{4F60}\u{63A7}\u{5236}\u{7684}\u{88DD}\u{7F6E}",
    warningGrantExternalBody: "\u{6301}\u{6709}\u{6B64}\u{5BC6}\u{9470}\u{7684}\u{4EBA}\u{53EF}\u{4EE5}\u{7528}\u{4F60}\u{7684}\u{5E33}\u{6236}\u{4EA4}\u{6613}\u{FF0C}\u{4E26}\u{53EF}\u{80FD}\u{56E0}\u{4EA4}\u{6613}\u{800C}\u{640D}\u{5931}\u{8CC7}\u{91D1}\u{3002}",
    warningLinkStakingTitle: "\u{6C38}\u{4E45}\u{751F}\u{6548}",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid \u{7DB2}\u{8DEF}",
      "agentAddress": "Agent \u{5730}\u{5740}",
      "agentName": "Agent \u{540D}\u{7A31}",
      "nonce": "Nonce",
      "time": "Nonce\u{FF08}\u{6642}\u{9593}\u{6233}\u{8A18}\u{FF09}",
      "maxFeeRate": "builder \u{8CBB}\u{7387}\u{4E0A}\u{9650}",
      "builder": "Builder \u{5730}\u{5740}",
      "destination": "\u{6536}\u{6B3E}\u{5730}\u{5740}",
      "token": "\u{4EE3}\u{5E63}",
      "amount": "\u{6578}\u{91CF}",
      "toPerp": "\u{65B9}\u{5411}",
      "sourceDex": "\u{8F49}\u{51FA}",
      "destinationDex": "\u{8F49}\u{5165}",
      "fromSubAccount": "\u{8F49}\u{51FA}\u{5B50}\u{5E33}\u{6236}",
      "destinationRecipient": "\u{6536}\u{6B3E}\u{5730}\u{5740}",
      "addressEncoding": "\u{5730}\u{5740}\u{7DE8}\u{78BC}",
      "destinationChainId": "\u{76EE}\u{6A19} CCTP domain",
      "gasLimit": "Gas \u{4E0A}\u{9650}",
      "data": "\u{547C}\u{53EB}\u{8CC7}\u{6599}",
      "wei": "\u{6578}\u{91CF}\u{FF08}HYPE\u{FF0C}8 \u{4F4D}\u{5C0F}\u{6578}\u{6700}\u{5C0F}\u{55AE}\u{4F4D}\u{FF09}",
      "validator": "\u{9A57}\u{8B49}\u{8005}",
      "isUndelegate": "\u{64CD}\u{4F5C}",
      "user": "\u{5E33}\u{6236}",
      "isFinalize": "\u{9023}\u{7D50}\u{6B65}\u{9A5F}",
      "abstraction": "\u{5E33}\u{6236}\u{6A21}\u{5F0F}",
      "to": "\u{5408}\u{7D04}",
      "chainId": "\u{93C8} ID",
      "recipient": "\u{6536}\u{6B3E}\u{65B9}",
      "spender": "\u{6388}\u{6B0A}\u{5C0D}\u{8C61}",
      "maxFeePerGas": "\u{55AE}\u{4F4D} Gas \u{6700}\u{9AD8}\u{8CBB}\u{7528}\u{FF08}wei\u{FF09}",
      "maxPriorityFeePerGas": "\u{55AE}\u{4F4D} Gas \u{6700}\u{9AD8}\u{512A}\u{5148}\u{8CBB}\u{FF08}wei\u{FF09}",
      "maxGasCost": "\u{6700}\u{9AD8}\u{7DB2}\u{8DEF}\u{8CBB}\u{FF08}wei\u{FF09}",
      "maxFee": "\u{8DE8}\u{93C8}\u{6A4B}\u{8CBB}\u{7528}\u{4E0A}\u{9650}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6578}\u{6700}\u{5C0F}\u{55AE}\u{4F4D}\u{FF09}",
      "siweDomain": "\u{670D}\u{52D9}",
      "siweAddress": "\u{7C3D}\u{540D}\u{5E33}\u{6236}",
      "siweStatement": "\u{8072}\u{660E}",
      "siweUri": "\u{767B}\u{5165}\u{4F4D}\u{5740}",
      "siweVersion": "\u{8A0A}\u{606F}\u{7248}\u{672C}",
      "siweIssuedAt": "\u{7C3D}\u{767C}\u{6642}\u{9593}\u{FF08}UTC\u{FF09}",
      "siweExpirationTime": "\u{5230}\u{671F}\u{6642}\u{9593}\u{FF08}UTC\u{FF09}",
      "siweRequestId": "\u{8ACB}\u{6C42} ID",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "\u{6388}\u{6B0A}\u{4EA4}\u{6613} agent",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "\u{6838}\u{51C6} builder \u{8CBB}\u{7528}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "\u{50B3}\u{9001}\u{73FE}\u{8CA8}\u{4EE3}\u{5E63}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "\u{63D0}\u{9818} USDC \u{5230} Arbitrum",
        fieldLabels: [
          "destination": "Arbitrum \u{6536}\u{6B3E}\u{5730}\u{5740}",
          "amount": "\u{6578}\u{91CF}\u{FF08}USDC\u{FF09}",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "\u{5728}\u{6C38}\u{7E8C}\u{5408}\u{7D04}\u{8207}\u{73FE}\u{8CA8}\u{9593}\u{5283}\u{8F49} USDC",
        fieldLabels: [
          "amount": "\u{6578}\u{91CF}\u{FF08}USDC\u{FF09}",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "\u{5283}\u{8F49}\u{8CC7}\u{7522}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "\u{50B3}\u{9001} USDC \u{5230} Arbitrum\u{FF08}CCTP\u{FF09}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "\u{5C07} HYPE \u{8F49}\u{5165}\u{8CEA}\u{62BC}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "\u{5C07} HYPE \u{8F49}\u{51FA}\u{8CEA}\u{62BC}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "\u{59D4}\u{8A17}\u{6216}\u{53D6}\u{6D88}\u{59D4}\u{8A17} HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "\u{9023}\u{7D50}\u{8CEA}\u{62BC}\u{5E33}\u{6236}",
        fieldLabels: [
          "user": "\u{9023}\u{7D50}\u{5E33}\u{6236}",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "\u{5207}\u{63DB}\u{5E33}\u{6236}\u{6A21}\u{5F0F}",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "\u{5F9E} Arbitrum \u{5165}\u{91D1} USDC",
        fieldLabels: [
          "token": "USDC \u{5408}\u{7D04}",
          "recipient": "Hyperliquid \u{8DE8}\u{93C8}\u{6A4B}",
          "amount": "\u{6578}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6578}\u{6700}\u{5C0F}\u{55AE}\u{4F4D}\u{FF09}",
        ]
      ),
      "cctpDeposit": Action(
        title: "\u{5F9E} Arbitrum \u{5165}\u{91D1} USDC\u{FF08}CCTP\u{FF09}",
        fieldLabels: [
          "recipient": "Hyperliquid \u{6536}\u{6B3E}\u{5730}\u{5740}",
          "amount": "\u{6578}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6578}\u{6700}\u{5C0F}\u{55AE}\u{4F4D}\u{FF09}",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "\u{6388}\u{6B0A} USDC \u{7528}\u{65BC}\u{5165}\u{91D1}\u{5230} HyperCore",
        fieldLabels: [
          "amount": "\u{6388}\u{6B0A}\u{6578}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6578}\u{6700}\u{5C0F}\u{55AE}\u{4F4D}\u{FF09}",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "\u{5F9E} HyperEVM \u{5165}\u{91D1} USDC \u{5230} HyperCore",
        fieldLabels: [
          "amount": "\u{6578}\u{91CF}\u{FF08}USDC\u{FF0C}6 \u{4F4D}\u{5C0F}\u{6578}\u{6700}\u{5C0F}\u{55AE}\u{4F4D}\u{FF09}",
          "destinationDex": "\u{76EE}\u{6A19} dex\u{FF08}\u{5E8F}\u{865F}\u{FF09}",
        ]
      ),
      "hypeToCore": Action(
        title: "\u{5C07} HYPE \u{5F9E} HyperEVM \u{8F49}\u{5230} HyperCore",
        fieldLabels: [
          "amount": "\u{6578}\u{91CF}\u{FF08}HYPE\u{FF0C}18 \u{4F4D}\u{5C0F}\u{6578} wei\u{FF09}",
        ]
      ),
      "siglaLogin": Action(
        title: "\u{767B}\u{5165} Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let koKR = NativeSigningStrings(
    title: "\u{C11C}\u{BA85} \u{C694}\u{CCAD} \u{D655}\u{C778}",
    step: "\u{B2E8}\u{ACC4}",
    confirm: "\u{D655}\u{C778} \u{D6C4} \u{C11C}\u{BA85}",
    cancel: "\u{CDE8}\u{C18C}",
    presenceReason: "\u{C11C}\u{BA85}\u{D558}\u{B824}\u{BA74} \u{BCF8}\u{C778} \u{C778}\u{C99D}\u{C744} \u{D558}\u{C138}\u{C694}",
    chainId: "\u{CCB4}\u{C778} ID",
    agentLocal: "\u{C774} \u{AE30}\u{AE30}\u{C758} \u{AC70}\u{B798} \u{C5D0}\u{C774}\u{C804}\u{D2B8}",
    agentExternal: "\u{C678}\u{BD80} \u{AE30}\u{AE30}",
    agentExternalWarning: "\u{B2E4}\u{B978} \u{AE30}\u{AE30}\u{AC00} \u{D68C}\u{C6D0}\u{B2D8}\u{C744} \u{B300}\u{C2E0}\u{D574} \u{AC70}\u{B798}\u{D560} \u{C218} \u{C788}\u{AC8C} \u{B429}\u{B2C8}\u{B2E4}. \u{BCF8}\u{C778}\u{C774} \u{AD00}\u{B9AC}\u{D558}\u{B294} \u{AE30}\u{AE30}\u{B97C} \u{C2B9}\u{C778}\u{D558}\u{B294} \u{ACBD}\u{C6B0}\u{C5D0}\u{B9CC} \u{ACC4}\u{C18D}\u{D558}\u{C138}\u{C694}.",
    ownHyperEvmDestination: "\u{BCF8}\u{C778}\u{C758} HyperEVM \u{C8FC}\u{C18C}",
    linkStakingRequest: "\u{C774} \u{ACC4}\u{C815}\u{C744} \u{C544}\u{B798} \u{C2A4}\u{D14C}\u{C774}\u{D0B9} \u{ACC4}\u{C815}\u{C758} \u{AC70}\u{B798} \u{ACC4}\u{C815}\u{C73C}\u{B85C} \u{C5F0}\u{ACB0}\u{D558}\u{B3C4}\u{B85D} \u{C694}\u{CCAD}\u{D569}\u{B2C8}\u{B2E4}.",
    linkStakingFinalize: "\u{C774} \u{C2A4}\u{D14C}\u{C774}\u{D0B9} \u{ACC4}\u{C815}\u{C774} \u{C544}\u{B798} \u{ACC4}\u{C815}\u{C744} \u{AC70}\u{B798} \u{ACC4}\u{C815}\u{C73C}\u{B85C} \u{D655}\u{C815}\u{D569}\u{B2C8}\u{B2E4}.",
    linkStakingWarning: "\u{C2A4}\u{D14C}\u{C774}\u{D0B9} \u{C5F0}\u{ACB0}\u{C740} \u{C601}\u{AD6C}\u{C801}\u{C774}\u{BA70} \u{D574}\u{C81C}\u{D560} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}.",
    toPerpTrue: "\u{D604}\u{BB3C} \u{2192} \u{BB34}\u{AE30}\u{D55C} \u{C120}\u{BB3C}",
    toPerpFalse: "\u{BB34}\u{AE30}\u{D55C} \u{C120}\u{BB3C} \u{2192} \u{D604}\u{BB3C}",
    delegate: "\u{C704}\u{C784}",
    undelegate: "\u{C704}\u{C784} \u{D574}\u{C81C}",
    abstractionUnifiedAccount: "\u{D1B5}\u{D569} \u{ACC4}\u{C815}",
    abstractionPortfolioMargin: "\u{D3EC}\u{D2B8}\u{D3F4}\u{B9AC}\u{C624} \u{B9C8}\u{C9C4}",
    abstractionDisabled: "\u{C218}\u{B3D9}",
    dexPerps: "\u{BB34}\u{AE30}\u{D55C} \u{C120}\u{BB3C}",
    dexSpot: "\u{D604}\u{BB3C}",
    noSubAccount: "\u{C5C6}\u{C74C}(\u{BA54}\u{C778} \u{ACC4}\u{C815})",
    pairingTitle: "\u{CEF4}\u{D4E8}\u{D130}\u{C5D0}\u{C11C} Sigla\u{C5D0} \u{B85C}\u{ADF8}\u{C778}\u{D560}\u{AE4C}\u{C694}?",
    pairingConfirm: "\u{B85C}\u{ADF8}\u{C778}",
    pairingReportedByComputer: "\u{CEF4}\u{D4E8}\u{D130}\u{AC00} \u{BCF4}\u{ACE0}\u{D55C} \u{C815}\u{BCF4}",
    pairingUnknownComputer: "\u{C54C} \u{C218} \u{C5C6}\u{B294} \u{CEF4}\u{D4E8}\u{D130}",
    pairingUnknownLocation: "\u{C54C} \u{C218} \u{C5C6}\u{B294} \u{C704}\u{CE58}",
    pairingSameNetwork: "\u{C774} \u{D734}\u{B300}\u{D3F0}\u{ACFC} \u{AC19}\u{C740} \u{B124}\u{D2B8}\u{C6CC}\u{D06C}",
    pairingDifferentNetwork: "\u{B2E4}\u{B978} \u{B124}\u{D2B8}\u{C6CC}\u{D06C}",
    pairingCheckComputer: "\u{C774} \u{CEF4}\u{D4E8}\u{D130}\u{AC00} \u{B208}\u{C55E}\u{C5D0} \u{C788}\u{B294}\u{C9C0} \u{D655}\u{C778}\u{D558}\u{C138}\u{C694}.",
    pairingLogsInAs: "\u{B85C}\u{ADF8}\u{C778} \u{ACC4}\u{C815}",
    pairingLogsOut: "\u{B85C}\u{ADF8}\u{C544}\u{C6C3}\u{B418}\u{B294} \u{AE30}\u{AE30}",
    pairingLimitReached: "\u{C774} \u{ACC4}\u{C815}\u{C758} \u{CEF4}\u{D4E8}\u{D130} \u{C218}\u{AC00} \u{D55C}\u{B3C4}\u{C5D0} \u{B3C4}\u{B2EC}\u{D588}\u{C2B5}\u{B2C8}\u{B2E4}",
    pairingScopeTrade: "\u{C774} \u{CEF4}\u{D4E8}\u{D130}\u{C5D0}\u{C11C} \u{AC70}\u{B798} \u{AC00}\u{B2A5}",
    pairingScopeUnfunded: "\u{C9C0}\u{AE08} \u{B85C}\u{ADF8}\u{C778} \u{B7} \u{C785}\u{AE08} \u{D6C4} \u{CEF4}\u{D4E8}\u{D130}\u{C5D0}\u{C11C} \u{AC70}\u{B798} \u{CF1C}\u{AE30}",
    pairingScopeNoFunds: "\u{CD9C}\u{AE08} \u{B610}\u{B294} \u{C1A1}\u{AE08} \u{BD88}\u{AC00}",
    pairingScopeDuration: "30\u{C77C} \u{B7} \u{AE30}\u{AE30} \u{AD00}\u{B9AC}\u{C5D0}\u{C11C} \u{C5B8}\u{C81C}\u{B4E0} \u{B85C}\u{ADF8}\u{C544}\u{C6C3}",
    pairingDetails: "\u{C11C}\u{BA85} \u{C0C1}\u{C138}",
    botTitle: "Sigla Bot\u{C774} \u{B300}\u{C2E0} \u{AC70}\u{B798}\u{D558}\u{B3C4}\u{B85D} \u{D5C8}\u{C6A9}\u{D560}\u{AE4C}\u{C694}?",
    botRevokeTitle: "Sigla Bot \u{AC70}\u{B798}\u{B97C} \u{B04C}\u{AE4C}\u{C694}?",
    botConfirm: "\u{C2B9}\u{C778}",
    botRevokeConfirm: "\u{B044}\u{AE30}",
    botScopeTrade: "\u{B300}\u{C2E0} \u{C8FC}\u{BB38}\u{C744} \u{B123}\u{ACE0} \u{AD00}\u{B9AC}\u{D569}\u{B2C8}\u{B2E4}",
    botScopeNoFunds: "\u{CD9C}\u{AE08}\u{C774}\u{B098} \u{C774}\u{CCB4}\u{B294} \u{D560} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}",
    botScopeValidUntil: "\u{B9CC}\u{B8CC}\u{C77C}",
    botRevokeScope: "Sigla Bot\u{C774} \u{B354} \u{C774}\u{C0C1} \u{B300}\u{C2E0} \u{AC70}\u{B798}\u{D560} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "\u{C774} \u{AC70}\u{B798} \u{D0A4}\u{B97C} \u{C0AD}\u{C81C}\u{D560}\u{AE4C}\u{C694}?",
    agentRemovalAddress: "\u{C5C6}\u{C74C} \u{2014} \u{C774} \u{D0A4}\u{B97C} \u{C0AD}\u{C81C}\u{D569}\u{B2C8}\u{B2E4}",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "\u{B9CC}\u{B8CC}\u{AE4C}\u{C9C0}",
    intentSignInTitle: "Sigla\u{C5D0} \u{B85C}\u{ADF8}\u{C778}\u{D560}\u{AE4C}\u{C694}?",
    intentSignInCta: "\u{B85C}\u{ADF8}\u{C778}",
    intentCreateAccountAndSignInTitle: "\u{ACC4}\u{C815}\u{C744} \u{CD94}\u{AC00}\u{D558}\u{ACE0} Sigla\u{C5D0} \u{B85C}\u{ADF8}\u{C778}\u{D560}\u{AE4C}\u{C694}?",
    intentCreateAccountAndSignInCta: "\u{CD94}\u{AC00}\u{D558}\u{ACE0} \u{B85C}\u{ADF8}\u{C778}",
    intentEnableTradingTitle: "\u{C774} \u{AE30}\u{AE30}\u{C5D0}\u{C11C} \u{AC70}\u{B798}\u{B97C} \u{CF24}\u{AE4C}\u{C694}?",
    intentEnableTradingCta: "\u{CF1C}\u{AE30}",
    intentAuthorizeDeviceAgentTitle: "\u{B2E4}\u{B978} \u{AE30}\u{AE30}\u{AC00} \u{B300}\u{C2E0} \u{AC70}\u{B798}\u{D558}\u{B3C4}\u{B85D} \u{D560}\u{AE4C}\u{C694}?",
    intentAuthorizeDeviceAgentCta: "\u{C2B9}\u{C778}",
    intentApproveBuilderFeeTitle: "Sigla \u{AC70}\u{B798} \u{C218}\u{C218}\u{B8CC}\u{B97C} \u{C2B9}\u{C778}\u{D560}\u{AE4C}\u{C694}?",
    intentApproveBuilderFeeCta: "\u{C2B9}\u{C778}",
    intentWithdrawUsdcTitle: "USDC\u{B97C} \u{CD9C}\u{AE08}\u{D560}\u{AE4C}\u{C694}?",
    intentWithdrawUsdcCta: "\u{CD9C}\u{AE08}",
    intentWithdrawUsdcCctpTitle: "USDC\u{B97C} Arbitrum\u{C73C}\u{B85C} \u{CD9C}\u{AE08}\u{D560}\u{AE4C}\u{C694}?",
    intentWithdrawUsdcCctpCta: "\u{CD9C}\u{AE08}",
    intentSendSpotTokenTitle: "\u{D1A0}\u{D070}\u{C744} \u{BCF4}\u{B0BC}\u{AE4C}\u{C694}?",
    intentSendSpotTokenCta: "\u{BCF4}\u{B0B4}\u{AE30}",
    intentSendAssetTitle: "\u{C790}\u{C0B0}\u{C744} \u{BCF4}\u{B0BC}\u{AE4C}\u{C694}?",
    intentSendAssetCta: "\u{BCF4}\u{B0B4}\u{AE30}",
    intentTransferToOwnHyperEvmTitle: "\u{C790}\u{AE08}\u{C744} \u{BCF8}\u{C778}\u{C758} HyperEVM \u{C8FC}\u{C18C}\u{B85C} \u{C62E}\u{AE38}\u{AE4C}\u{C694}?",
    intentTransferToOwnHyperEvmCta: "\u{C774}\u{CCB4}",
    intentTransferBetweenPerpsAndSpotTitle: "USDC\u{B97C} \u{BB34}\u{AE30}\u{D55C} \u{C120}\u{BB3C}\u{ACFC} \u{D604}\u{BB3C} \u{C0AC}\u{C774}\u{C5D0}\u{C11C} \u{C774}\u{CCB4}\u{D560}\u{AE4C}\u{C694}?",
    intentTransferBetweenPerpsAndSpotCta: "\u{C774}\u{CCB4}",
    intentStakingDepositTitle: "HYPE\u{B97C} \u{C2A4}\u{D14C}\u{C774}\u{D0B9}\u{D560}\u{AE4C}\u{C694}?",
    intentStakingDepositCta: "\u{C2A4}\u{D14C}\u{C774}\u{D0B9}",
    intentStakingWithdrawTitle: "HYPE \u{C2A4}\u{D14C}\u{C774}\u{D0B9}\u{C744} \u{D574}\u{C81C}\u{D560}\u{AE4C}\u{C694}?",
    intentStakingWithdrawCta: "\u{D574}\u{C81C}",
    intentDelegateTitle: "HYPE\u{B97C} \u{C704}\u{C784}\u{D560}\u{AE4C}\u{C694}?",
    intentDelegateCta: "\u{C704}\u{C784}",
    intentUndelegateTitle: "HYPE \u{C704}\u{C784}\u{C744} \u{D574}\u{C81C}\u{D560}\u{AE4C}\u{C694}?",
    intentUndelegateCta: "\u{C704}\u{C784} \u{D574}\u{C81C}",
    intentLinkStakingAccountTitle: "\u{C2A4}\u{D14C}\u{C774}\u{D0B9} \u{ACC4}\u{C815}\u{C744} \u{C5F0}\u{ACB0}\u{D560}\u{AE4C}\u{C694}?",
    intentLinkStakingAccountCta: "\u{C5F0}\u{ACB0}",
    intentChangeAccountModeTitle: "\u{ACC4}\u{C815} \u{BAA8}\u{B4DC}\u{B97C} \u{BCC0}\u{ACBD}\u{D560}\u{AE4C}\u{C694}?",
    intentChangeAccountModeCta: "\u{BCC0}\u{ACBD}",
    intentDepositUsdcTitle: "USDC\u{B97C} \u{C785}\u{AE08}\u{D560}\u{AE4C}\u{C694}?",
    intentDepositUsdcCta: "\u{C785}\u{AE08}",
    intentApproveUsdcForCoreDepositTitle: "HyperCore\u{B85C}\u{C758} USDC \u{C785}\u{AE08}\u{C744} \u{D5C8}\u{C6A9}\u{D560}\u{AE4C}\u{C694}?",
    intentApproveUsdcForCoreDepositCta: "\u{D5C8}\u{C6A9}",
    intentDepositUsdcToCoreTitle: "USDC\u{B97C} HyperCore\u{C5D0} \u{C785}\u{AE08}\u{D560}\u{AE4C}\u{C694}?",
    intentDepositUsdcToCoreCta: "\u{C785}\u{AE08}",
    intentMoveHypeToCoreTitle: "HYPE\u{B97C} HyperCore\u{B85C} \u{C62E}\u{AE38}\u{AE4C}\u{C694}?",
    intentMoveHypeToCoreCta: "\u{C774}\u{B3D9}",
    intentRemoveAgentCta: "\u{C0AD}\u{C81C}",
    scopeSignInNoTrade: "\u{AC70}\u{B798}\u{D558}\u{AC70}\u{B098} \u{C790}\u{AE08}\u{C744} \u{C62E}\u{AE38} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}",
    scopeCreateAccountNoPermissions: "\u{AC70}\u{B798} \u{B610}\u{B294} \u{C774}\u{CCB4} \u{AD8C}\u{D55C}\u{C744} \u{C694}\u{CCAD}\u{D558}\u{C9C0} \u{C54A}\u{C2B5}\u{B2C8}\u{B2E4}",
    scopeNoFunds: "\u{CD9C}\u{AE08}\u{C774}\u{B098} \u{C774}\u{CCB4}\u{B294} \u{D560} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}",
    scopeDuration30Days: "30\u{C77C}\u{AC04} \u{C720}\u{D6A8}",
    scopeDuration180Days: "180\u{C77C}\u{AC04} \u{C720}\u{D6A8}",
    scopeEnableTradingTrade: "\u{C774} \u{AE30}\u{AE30}\u{C5D0}\u{C11C} \u{C8FC}\u{BB38}\u{C744} \u{B123}\u{ACE0} \u{AD00}\u{B9AC}\u{D569}\u{B2C8}\u{B2E4}",
    scopeDeviceTrade: "\u{D574}\u{B2F9} \u{AE30}\u{AE30}\u{C5D0}\u{C11C} \u{C8FC}\u{BB38}\u{C744} \u{B123}\u{ACE0} \u{AD00}\u{B9AC}\u{D569}\u{B2C8}\u{B2E4}",
    scopeRemoveAgent: "\u{D574}\u{B2F9} \u{D0A4}\u{B294} \u{B354} \u{C774}\u{C0C1} \u{B300}\u{C2E0} \u{AC70}\u{B798}\u{D560} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "\u{BB34}\u{AE30}\u{D55C} \u{C120}\u{BB3C}",
    flowSpot: "\u{D604}\u{BB3C}",
    flowStaking: "\u{C2A4}\u{D14C}\u{C774}\u{D0B9}",
    flowValidator: "\u{AC80}\u{C99D}\u{C778}",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "\u{BC1B}\u{B294} \u{C8FC}\u{C18C}",
    destinationAgent: "\u{C5D0}\u{C774}\u{C804}\u{D2B8} \u{C8FC}\u{C18C}",
    destinationValidator: "\u{AC80}\u{C99D}\u{C778} \u{C8FC}\u{C18C}",
    destinationAccount: "\u{C5F0}\u{ACB0}\u{B41C} \u{ACC4}\u{C815}",
    batchSignatures: "\u{C11C}\u{BA85}",
    batchOneFaceId: "Face ID \u{D55C} \u{BC88}\u{C73C}\u{B85C} \u{BAA8}\u{B450} \u{C2B9}\u{C778}",
    warningWithdrawTitle: "\u{CD9C}\u{AE08}\u{C740} \u{B418}\u{B3CC}\u{B9B4} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}",
    warningWithdrawBody: "\u{C8FC}\u{C18C}\u{AC00} \u{C798}\u{BABB}\u{B418}\u{BA74} \u{C790}\u{AE08}\u{C744} \u{C783}\u{AC8C} \u{B429}\u{B2C8}\u{B2E4}.",
    warningTransferTitle: "\u{C774}\u{CCB4}\u{B294} \u{B418}\u{B3CC}\u{B9B4} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}",
    warningTransferBody: "Hyperliquid\u{B294} \u{C798}\u{BABB}\u{B41C} \u{ACC4}\u{C815}\u{C73C}\u{B85C}\u{C758} \u{C774}\u{CCB4}\u{B97C} \u{B418}\u{B3CC}\u{B9B4} \u{C218} \u{C5C6}\u{C2B5}\u{B2C8}\u{B2E4}.",
    warningGrantExternalTitle: "\u{BCF8}\u{C778}\u{C774} \u{AD00}\u{B9AC}\u{D558}\u{B294} \u{AE30}\u{AE30}\u{C5D0}\u{B9CC} \u{C0AC}\u{C6A9}\u{D558}\u{C138}\u{C694}",
    warningGrantExternalBody: "\u{C774} \u{D0A4}\u{B97C} \u{AC00}\u{C9C4} \u{C0AC}\u{B78C}\u{C740} \u{D68C}\u{C6D0}\u{B2D8}\u{C758} \u{ACC4}\u{C815}\u{C73C}\u{B85C} \u{AC70}\u{B798}\u{D560} \u{C218} \u{C788}\u{C73C}\u{BA70}, \u{AC70}\u{B798}\u{B85C} \u{C778}\u{D574} \u{C790}\u{AE08}\u{C744} \u{C783}\u{C744} \u{C218} \u{C788}\u{C2B5}\u{B2C8}\u{B2E4}.",
    warningLinkStakingTitle: "\u{C601}\u{AD6C}\u{C801}",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid \u{B124}\u{D2B8}\u{C6CC}\u{D06C}",
      "agentAddress": "\u{C5D0}\u{C774}\u{C804}\u{D2B8} \u{C8FC}\u{C18C}",
      "agentName": "\u{C5D0}\u{C774}\u{C804}\u{D2B8} \u{C774}\u{B984}",
      "nonce": "Nonce",
      "time": "Nonce(\u{D0C0}\u{C784}\u{C2A4}\u{D0EC}\u{D504})",
      "maxFeeRate": "\u{BE4C}\u{B354} \u{C218}\u{C218}\u{B8CC}\u{C728} \u{C0C1}\u{D55C}",
      "builder": "\u{BE4C}\u{B354} \u{C8FC}\u{C18C}",
      "destination": "\u{BC1B}\u{B294} \u{C8FC}\u{C18C}",
      "token": "\u{D1A0}\u{D070}",
      "amount": "\u{C218}\u{B7C9}",
      "toPerp": "\u{BC29}\u{D5A5}",
      "sourceDex": "\u{BCF4}\u{B0B4}\u{B294} \u{ACF3}",
      "destinationDex": "\u{BC1B}\u{B294} \u{ACF3}",
      "fromSubAccount": "\u{BCF4}\u{B0B4}\u{B294} \u{D558}\u{C704} \u{ACC4}\u{C815}",
      "destinationRecipient": "\u{BC1B}\u{B294} \u{C8FC}\u{C18C}",
      "addressEncoding": "\u{C8FC}\u{C18C} \u{C778}\u{CF54}\u{B529}",
      "destinationChainId": "\u{B300}\u{C0C1} CCTP \u{B3C4}\u{BA54}\u{C778}",
      "gasLimit": "\u{AC00}\u{C2A4} \u{D55C}\u{B3C4}",
      "data": "\u{D638}\u{CD9C} \u{B370}\u{C774}\u{D130}",
      "wei": "\u{C218}\u{B7C9}(HYPE, \u{C18C}\u{C218}\u{C810} 8\u{C790}\u{B9AC} \u{CD5C}\u{C18C} \u{B2E8}\u{C704})",
      "validator": "\u{AC80}\u{C99D}\u{C778}",
      "isUndelegate": "\u{C791}\u{C5C5}",
      "user": "\u{ACC4}\u{C815}",
      "isFinalize": "\u{C5F0}\u{ACB0} \u{B2E8}\u{ACC4}",
      "abstraction": "\u{ACC4}\u{C815} \u{BAA8}\u{B4DC}",
      "to": "\u{CEE8}\u{D2B8}\u{B799}\u{D2B8}",
      "chainId": "\u{CCB4}\u{C778} ID",
      "recipient": "\u{BC1B}\u{B294} \u{ACF3}",
      "spender": "\u{C2B9}\u{C778} \u{B300}\u{C0C1}",
      "maxFeePerGas": "\u{AC00}\u{C2A4}\u{B2F9} \u{CD5C}\u{B300} \u{C218}\u{C218}\u{B8CC}(wei)",
      "maxPriorityFeePerGas": "\u{AC00}\u{C2A4}\u{B2F9} \u{CD5C}\u{B300} \u{C6B0}\u{C120} \u{C218}\u{C218}\u{B8CC}(wei)",
      "maxGasCost": "\u{CD5C}\u{B300} \u{B124}\u{D2B8}\u{C6CC}\u{D06C} \u{C218}\u{C218}\u{B8CC}(wei)",
      "maxFee": "\u{BE0C}\u{B9AC}\u{C9C0} \u{C218}\u{C218}\u{B8CC} \u{C0C1}\u{D55C}(USDC, \u{C18C}\u{C218}\u{C810} 6\u{C790}\u{B9AC} \u{CD5C}\u{C18C} \u{B2E8}\u{C704})",
      "siweDomain": "\u{C11C}\u{BE44}\u{C2A4}",
      "siweAddress": "\u{C11C}\u{BA85} \u{ACC4}\u{C815}",
      "siweStatement": "\u{B0B4}\u{C6A9}",
      "siweUri": "\u{B85C}\u{ADF8}\u{C778} \u{C8FC}\u{C18C}",
      "siweVersion": "\u{BA54}\u{C2DC}\u{C9C0} \u{BC84}\u{C804}",
      "siweIssuedAt": "\u{BC1C}\u{AE09} \u{C2DC}\u{AC01}(UTC)",
      "siweExpirationTime": "\u{B9CC}\u{B8CC} \u{C2DC}\u{AC01}(UTC)",
      "siweRequestId": "\u{C694}\u{CCAD} ID",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "\u{AC70}\u{B798} \u{C5D0}\u{C774}\u{C804}\u{D2B8} \u{C2B9}\u{C778}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "\u{BE4C}\u{B354} \u{C218}\u{C218}\u{B8CC} \u{C2B9}\u{C778}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "\u{D604}\u{BB3C} \u{D1A0}\u{D070} \u{BCF4}\u{B0B4}\u{AE30}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "USDC\u{B97C} Arbitrum\u{C73C}\u{B85C} \u{CD9C}\u{AE08}",
        fieldLabels: [
          "destination": "Arbitrum \u{BC1B}\u{B294} \u{C8FC}\u{C18C}",
          "amount": "\u{C218}\u{B7C9}(USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "\u{BB34}\u{AE30}\u{D55C} \u{C120}\u{BB3C}\u{ACFC} \u{D604}\u{BB3C} \u{AC04} USDC \u{C774}\u{CCB4}",
        fieldLabels: [
          "amount": "\u{C218}\u{B7C9}(USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "\u{C790}\u{C0B0} \u{C774}\u{CCB4}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "USDC\u{B97C} Arbitrum\u{C73C}\u{B85C} \u{BCF4}\u{B0B4}\u{AE30}(CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "HYPE\u{B97C} \u{C2A4}\u{D14C}\u{C774}\u{D0B9}\u{C73C}\u{B85C} \u{C774}\u{B3D9}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "HYPE\u{B97C} \u{C2A4}\u{D14C}\u{C774}\u{D0B9}\u{C5D0}\u{C11C} \u{C774}\u{B3D9}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "HYPE \u{C704}\u{C784} \u{B610}\u{B294} \u{C704}\u{C784} \u{D574}\u{C81C}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "\u{C2A4}\u{D14C}\u{C774}\u{D0B9} \u{ACC4}\u{C815} \u{C5F0}\u{ACB0}",
        fieldLabels: [
          "user": "\u{C5F0}\u{ACB0} \u{ACC4}\u{C815}",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "\u{ACC4}\u{C815} \u{BAA8}\u{B4DC} \u{BCC0}\u{ACBD}",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Arbitrum\u{C5D0}\u{C11C} USDC \u{C785}\u{AE08}",
        fieldLabels: [
          "token": "USDC \u{CEE8}\u{D2B8}\u{B799}\u{D2B8}",
          "recipient": "Hyperliquid \u{BE0C}\u{B9AC}\u{C9C0}",
          "amount": "\u{C218}\u{B7C9}(USDC, \u{C18C}\u{C218}\u{C810} 6\u{C790}\u{B9AC} \u{CD5C}\u{C18C} \u{B2E8}\u{C704})",
        ]
      ),
      "cctpDeposit": Action(
        title: "Arbitrum\u{C5D0}\u{C11C} USDC \u{C785}\u{AE08}(CCTP)",
        fieldLabels: [
          "recipient": "Hyperliquid \u{BC1B}\u{B294} \u{C8FC}\u{C18C}",
          "amount": "\u{C218}\u{B7C9}(USDC, \u{C18C}\u{C218}\u{C810} 6\u{C790}\u{B9AC} \u{CD5C}\u{C18C} \u{B2E8}\u{C704})",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "HyperCore \u{C785}\u{AE08}\u{C6A9} USDC \u{C2B9}\u{C778}",
        fieldLabels: [
          "amount": "\u{C2B9}\u{C778} \u{C218}\u{B7C9}(USDC, \u{C18C}\u{C218}\u{C810} 6\u{C790}\u{B9AC} \u{CD5C}\u{C18C} \u{B2E8}\u{C704})",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "HyperEVM\u{C5D0}\u{C11C} HyperCore\u{B85C} USDC \u{C785}\u{AE08}",
        fieldLabels: [
          "amount": "\u{C218}\u{B7C9}(USDC, \u{C18C}\u{C218}\u{C810} 6\u{C790}\u{B9AC} \u{CD5C}\u{C18C} \u{B2E8}\u{C704})",
          "destinationDex": "\u{B300}\u{C0C1} dex(\u{BC88}\u{D638})",
        ]
      ),
      "hypeToCore": Action(
        title: "HYPE\u{B97C} HyperEVM\u{C5D0}\u{C11C} HyperCore\u{B85C} \u{C774}\u{B3D9}",
        fieldLabels: [
          "amount": "\u{C218}\u{B7C9}(HYPE, \u{C18C}\u{C218}\u{C810} 18\u{C790}\u{B9AC} wei)",
        ]
      ),
      "siglaLogin": Action(
        title: "Sigla\u{C5D0} \u{B85C}\u{ADF8}\u{C778}",
        fieldLabels: [:]
      ),
    ]
  )

  static let jaJP = NativeSigningStrings(
    title: "\u{7F72}\u{540D}\u{30EA}\u{30AF}\u{30A8}\u{30B9}\u{30C8}\u{306E}\u{78BA}\u{8A8D}",
    step: "\u{30B9}\u{30C6}\u{30C3}\u{30D7}",
    confirm: "\u{78BA}\u{8A8D}\u{3057}\u{3066}\u{7F72}\u{540D}",
    cancel: "\u{30AD}\u{30E3}\u{30F3}\u{30BB}\u{30EB}",
    presenceReason: "\u{7F72}\u{540D}\u{3059}\u{308B}\u{306B}\u{306F}\u{672C}\u{4EBA}\u{78BA}\u{8A8D}\u{3092}\u{884C}\u{3063}\u{3066}\u{304F}\u{3060}\u{3055}\u{3044}",
    chainId: "\u{30C1}\u{30A7}\u{30FC}\u{30F3} ID",
    agentLocal: "\u{3053}\u{306E}\u{7AEF}\u{672B}\u{306E}\u{53D6}\u{5F15}\u{30A8}\u{30FC}\u{30B8}\u{30A7}\u{30F3}\u{30C8}",
    agentExternal: "\u{5916}\u{90E8}\u{30C7}\u{30D0}\u{30A4}\u{30B9}",
    agentExternalWarning: "\u{5225}\u{306E}\u{30C7}\u{30D0}\u{30A4}\u{30B9}\u{304C}\u{3042}\u{306A}\u{305F}\u{306E}\u{4EE3}\u{308F}\u{308A}\u{306B}\u{53D6}\u{5F15}\u{3067}\u{304D}\u{308B}\u{3088}\u{3046}\u{306B}\u{306A}\u{308A}\u{307E}\u{3059}\u{3002}\u{3054}\u{81EA}\u{8EAB}\u{3067}\u{7BA1}\u{7406}\u{3057}\u{3066}\u{3044}\u{308B}\u{30C7}\u{30D0}\u{30A4}\u{30B9}\u{3092}\u{627F}\u{8A8D}\u{3059}\u{308B}\u{5834}\u{5408}\u{306E}\u{307F}\u{7D9A}\u{884C}\u{3057}\u{3066}\u{304F}\u{3060}\u{3055}\u{3044}\u{3002}",
    ownHyperEvmDestination: "\u{3054}\u{81EA}\u{8EAB}\u{306E} HyperEVM \u{30A2}\u{30C9}\u{30EC}\u{30B9}",
    linkStakingRequest: "\u{3053}\u{306E}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3092}\u{4E0B}\u{8A18}\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{306E}\u{53D6}\u{5F15}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{306B}\u{3059}\u{308B}\u{3088}\u{3046}\u{7533}\u{8ACB}\u{3057}\u{307E}\u{3059}\u{3002}",
    linkStakingFinalize: "\u{3053}\u{306E}\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{306F}\u{3001}\u{4E0B}\u{8A18}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3092}\u{53D6}\u{5F15}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3068}\u{3057}\u{3066}\u{78BA}\u{5B9A}\u{3057}\u{307E}\u{3059}\u{3002}",
    linkStakingWarning: "\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}\u{9023}\u{643A}\u{306F}\u{6C38}\u{7D9A}\u{7684}\u{3067}\u{3001}\u{89E3}\u{9664}\u{3067}\u{304D}\u{307E}\u{305B}\u{3093}\u{3002}",
    toPerpTrue: "\u{73FE}\u{7269} \u{2192} \u{7121}\u{671F}\u{9650}\u{5148}\u{7269}",
    toPerpFalse: "\u{7121}\u{671F}\u{9650}\u{5148}\u{7269} \u{2192} \u{73FE}\u{7269}",
    delegate: "\u{59D4}\u{4EFB}",
    undelegate: "\u{59D4}\u{4EFB}\u{3092}\u{89E3}\u{9664}",
    abstractionUnifiedAccount: "\u{7D71}\u{5408}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}",
    abstractionPortfolioMargin: "\u{30DD}\u{30FC}\u{30C8}\u{30D5}\u{30A9}\u{30EA}\u{30AA}\u{30DE}\u{30FC}\u{30B8}\u{30F3}",
    abstractionDisabled: "\u{624B}\u{52D5}",
    dexPerps: "\u{7121}\u{671F}\u{9650}\u{5148}\u{7269}",
    dexSpot: "\u{73FE}\u{7269}",
    noSubAccount: "\u{306A}\u{3057}\u{FF08}\u{30E1}\u{30A4}\u{30F3}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{FF09}",
    pairingTitle: "\u{30D1}\u{30BD}\u{30B3}\u{30F3}\u{3067} Sigla \u{306B}\u{30ED}\u{30B0}\u{30A4}\u{30F3}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    pairingConfirm: "\u{30ED}\u{30B0}\u{30A4}\u{30F3}",
    pairingReportedByComputer: "\u{30D1}\u{30BD}\u{30B3}\u{30F3}\u{304B}\u{3089}\u{306E}\u{5831}\u{544A}",
    pairingUnknownComputer: "\u{4E0D}\u{660E}\u{306A}\u{30D1}\u{30BD}\u{30B3}\u{30F3}",
    pairingUnknownLocation: "\u{4E0D}\u{660E}\u{306A}\u{5834}\u{6240}",
    pairingSameNetwork: "\u{3053}\u{306E}\u{30B9}\u{30DE}\u{30DB}\u{3068}\u{540C}\u{3058}\u{30CD}\u{30C3}\u{30C8}\u{30EF}\u{30FC}\u{30AF}",
    pairingDifferentNetwork: "\u{5225}\u{306E}\u{30CD}\u{30C3}\u{30C8}\u{30EF}\u{30FC}\u{30AF}",
    pairingCheckComputer: "\u{3053}\u{306E}\u{30D1}\u{30BD}\u{30B3}\u{30F3}\u{304C}\u{76EE}\u{306E}\u{524D}\u{306B}\u{3042}\u{308B}\u{3053}\u{3068}\u{3092}\u{78BA}\u{8A8D}\u{3057}\u{3066}\u{304F}\u{3060}\u{3055}\u{3044}\u{3002}",
    pairingLogsInAs: "\u{30ED}\u{30B0}\u{30A4}\u{30F3}\u{3059}\u{308B}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}",
    pairingLogsOut: "\u{30ED}\u{30B0}\u{30A2}\u{30A6}\u{30C8}\u{3055}\u{308C}\u{308B}\u{7AEF}\u{672B}",
    pairingLimitReached: "\u{3053}\u{306E}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{306E}\u{30D1}\u{30BD}\u{30B3}\u{30F3}\u{6570}\u{304C}\u{4E0A}\u{9650}\u{306B}\u{9054}\u{3057}\u{3066}\u{3044}\u{307E}\u{3059}",
    pairingScopeTrade: "\u{3053}\u{306E}\u{30D1}\u{30BD}\u{30B3}\u{30F3}\u{3067}\u{53D6}\u{5F15}\u{53EF}\u{80FD}",
    pairingScopeUnfunded: "\u{4ECA}\u{3059}\u{3050}\u{30ED}\u{30B0}\u{30A4}\u{30F3} \u{B7} \u{5165}\u{91D1}\u{5F8C}\u{306B}\u{30D1}\u{30BD}\u{30B3}\u{30F3}\u{3067}\u{53D6}\u{5F15}\u{3092}\u{6709}\u{52B9}\u{5316}",
    pairingScopeNoFunds: "\u{51FA}\u{91D1}\u{30FB}\u{9001}\u{91D1}\u{306F}\u{3067}\u{304D}\u{307E}\u{305B}\u{3093}",
    pairingScopeDuration: "30 \u{65E5}\u{9593} \u{B7} \u{30C7}\u{30D0}\u{30A4}\u{30B9}\u{7BA1}\u{7406}\u{304B}\u{3089}\u{3044}\u{3064}\u{3067}\u{3082}\u{30ED}\u{30B0}\u{30A2}\u{30A6}\u{30C8}\u{53EF}\u{80FD}",
    pairingDetails: "\u{7F72}\u{540D}\u{306E}\u{8A73}\u{7D30}",
    botTitle: "Sigla Bot \u{306B}\u{4EE3}\u{7406}\u{3067}\u{53D6}\u{5F15}\u{3055}\u{305B}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    botRevokeTitle: "Sigla Bot \u{306E}\u{53D6}\u{5F15}\u{3092}\u{30AA}\u{30D5}\u{306B}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    botConfirm: "\u{627F}\u{8A8D}",
    botRevokeConfirm: "\u{30AA}\u{30D5}\u{306B}\u{3059}\u{308B}",
    botScopeTrade: "\u{4EE3}\u{7406}\u{3067}\u{6CE8}\u{6587}\u{3092}\u{51FA}\u{3057}\u{7BA1}\u{7406}\u{3057}\u{307E}\u{3059}",
    botScopeNoFunds: "\u{51FA}\u{91D1}\u{3084}\u{9001}\u{91D1}\u{306F}\u{3067}\u{304D}\u{307E}\u{305B}\u{3093}",
    botScopeValidUntil: "\u{6709}\u{52B9}\u{671F}\u{9650}",
    botRevokeScope: "Sigla Bot \u{306F}\u{4EE3}\u{7406}\u{3067}\u{53D6}\u{5F15}\u{3067}\u{304D}\u{306A}\u{304F}\u{306A}\u{308A}\u{307E}\u{3059}",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "\u{3053}\u{306E}\u{53D6}\u{5F15}\u{30AD}\u{30FC}\u{3092}\u{524A}\u{9664}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    agentRemovalAddress: "\u{306A}\u{3057} \u{2014} \u{3053}\u{306E}\u{30AD}\u{30FC}\u{3092}\u{524A}\u{9664}\u{3057}\u{307E}\u{3059}",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "\u{6709}\u{52B9}\u{671F}\u{9650}\u{307E}\u{3067}",
    intentSignInTitle: "Sigla \u{306B}\u{30ED}\u{30B0}\u{30A4}\u{30F3}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentSignInCta: "\u{30ED}\u{30B0}\u{30A4}\u{30F3}",
    intentCreateAccountAndSignInTitle: "\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3092}\u{8FFD}\u{52A0}\u{3057}\u{3066} Sigla \u{306B}\u{30B5}\u{30A4}\u{30F3}\u{30A4}\u{30F3}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentCreateAccountAndSignInCta: "\u{8FFD}\u{52A0}\u{3057}\u{3066}\u{30B5}\u{30A4}\u{30F3}\u{30A4}\u{30F3}",
    intentEnableTradingTitle: "\u{3053}\u{306E}\u{7AEF}\u{672B}\u{3067}\u{53D6}\u{5F15}\u{3092}\u{6709}\u{52B9}\u{306B}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentEnableTradingCta: "\u{6709}\u{52B9}\u{306B}\u{3059}\u{308B}",
    intentAuthorizeDeviceAgentTitle: "\u{5225}\u{306E}\u{30C7}\u{30D0}\u{30A4}\u{30B9}\u{306B}\u{4EE3}\u{7406}\u{3067}\u{53D6}\u{5F15}\u{3055}\u{305B}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentAuthorizeDeviceAgentCta: "\u{627F}\u{8A8D}",
    intentApproveBuilderFeeTitle: "Sigla \u{306E}\u{53D6}\u{5F15}\u{624B}\u{6570}\u{6599}\u{3092}\u{627F}\u{8A8D}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentApproveBuilderFeeCta: "\u{627F}\u{8A8D}",
    intentWithdrawUsdcTitle: "USDC \u{3092}\u{51FA}\u{91D1}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentWithdrawUsdcCta: "\u{51FA}\u{91D1}",
    intentWithdrawUsdcCctpTitle: "USDC \u{3092} Arbitrum \u{306B}\u{51FA}\u{91D1}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentWithdrawUsdcCctpCta: "\u{51FA}\u{91D1}",
    intentSendSpotTokenTitle: "\u{30C8}\u{30FC}\u{30AF}\u{30F3}\u{3092}\u{9001}\u{91D1}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentSendSpotTokenCta: "\u{9001}\u{91D1}",
    intentSendAssetTitle: "\u{8CC7}\u{7523}\u{3092}\u{9001}\u{91D1}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentSendAssetCta: "\u{9001}\u{91D1}",
    intentTransferToOwnHyperEvmTitle: "\u{8CC7}\u{91D1}\u{3092}\u{3054}\u{81EA}\u{8EAB}\u{306E} HyperEVM \u{30A2}\u{30C9}\u{30EC}\u{30B9}\u{306B}\u{79FB}\u{52D5}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentTransferToOwnHyperEvmCta: "\u{79FB}\u{52D5}",
    intentTransferBetweenPerpsAndSpotTitle: "USDC \u{3092}\u{7121}\u{671F}\u{9650}\u{5148}\u{7269}\u{3068}\u{73FE}\u{7269}\u{306E}\u{9593}\u{3067}\u{79FB}\u{52D5}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentTransferBetweenPerpsAndSpotCta: "\u{79FB}\u{52D5}",
    intentStakingDepositTitle: "HYPE \u{3092}\u{30B9}\u{30C6}\u{30FC}\u{30AF}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentStakingDepositCta: "\u{30B9}\u{30C6}\u{30FC}\u{30AF}",
    intentStakingWithdrawTitle: "HYPE \u{306E}\u{30B9}\u{30C6}\u{30FC}\u{30AF}\u{3092}\u{89E3}\u{9664}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentStakingWithdrawCta: "\u{89E3}\u{9664}",
    intentDelegateTitle: "HYPE \u{3092}\u{59D4}\u{4EFB}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentDelegateCta: "\u{59D4}\u{4EFB}",
    intentUndelegateTitle: "HYPE \u{306E}\u{59D4}\u{4EFB}\u{3092}\u{89E3}\u{9664}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentUndelegateCta: "\u{59D4}\u{4EFB}\u{89E3}\u{9664}",
    intentLinkStakingAccountTitle: "\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3092}\u{9023}\u{643A}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentLinkStakingAccountCta: "\u{9023}\u{643A}",
    intentChangeAccountModeTitle: "\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{30E2}\u{30FC}\u{30C9}\u{3092}\u{5909}\u{66F4}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentChangeAccountModeCta: "\u{5909}\u{66F4}",
    intentDepositUsdcTitle: "USDC \u{3092}\u{5165}\u{91D1}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentDepositUsdcCta: "\u{5165}\u{91D1}",
    intentApproveUsdcForCoreDepositTitle: "HyperCore \u{3078}\u{306E} USDC \u{5165}\u{91D1}\u{3092}\u{8A31}\u{53EF}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentApproveUsdcForCoreDepositCta: "\u{8A31}\u{53EF}",
    intentDepositUsdcToCoreTitle: "USDC \u{3092} HyperCore \u{306B}\u{5165}\u{91D1}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentDepositUsdcToCoreCta: "\u{5165}\u{91D1}",
    intentMoveHypeToCoreTitle: "HYPE \u{3092} HyperCore \u{306B}\u{79FB}\u{52D5}\u{3057}\u{307E}\u{3059}\u{304B}\u{FF1F}",
    intentMoveHypeToCoreCta: "\u{79FB}\u{52D5}",
    intentRemoveAgentCta: "\u{524A}\u{9664}",
    scopeSignInNoTrade: "\u{53D6}\u{5F15}\u{3084}\u{8CC7}\u{91D1}\u{306E}\u{79FB}\u{52D5}\u{306F}\u{3067}\u{304D}\u{307E}\u{305B}\u{3093}",
    scopeCreateAccountNoPermissions: "\u{53D6}\u{5F15}\u{3084}\u{9001}\u{91D1}\u{306E}\u{6A29}\u{9650}\u{306F}\u{6C42}\u{3081}\u{307E}\u{305B}\u{3093}",
    scopeNoFunds: "\u{51FA}\u{91D1}\u{3084}\u{9001}\u{91D1}\u{306F}\u{3067}\u{304D}\u{307E}\u{305B}\u{3093}",
    scopeDuration30Days: "30 \u{65E5}\u{9593}\u{6709}\u{52B9}",
    scopeDuration180Days: "180 \u{65E5}\u{9593}\u{6709}\u{52B9}",
    scopeEnableTradingTrade: "\u{3053}\u{306E}\u{7AEF}\u{672B}\u{3067}\u{6CE8}\u{6587}\u{3092}\u{51FA}\u{3057}\u{7BA1}\u{7406}\u{3057}\u{307E}\u{3059}",
    scopeDeviceTrade: "\u{305D}\u{306E}\u{7AEF}\u{672B}\u{304B}\u{3089}\u{6CE8}\u{6587}\u{3092}\u{51FA}\u{3057}\u{7BA1}\u{7406}\u{3057}\u{307E}\u{3059}",
    scopeRemoveAgent: "\u{305D}\u{306E}\u{30AD}\u{30FC}\u{306F}\u{4EE3}\u{7406}\u{3067}\u{53D6}\u{5F15}\u{3067}\u{304D}\u{306A}\u{304F}\u{306A}\u{308A}\u{307E}\u{3059}",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "\u{7121}\u{671F}\u{9650}\u{5148}\u{7269}",
    flowSpot: "\u{73FE}\u{7269}",
    flowStaking: "\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}",
    flowValidator: "\u{30D0}\u{30EA}\u{30C7}\u{30FC}\u{30BF}\u{30FC}",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "\u{53D7}\u{53D6}\u{5148}\u{30A2}\u{30C9}\u{30EC}\u{30B9}",
    destinationAgent: "\u{30A8}\u{30FC}\u{30B8}\u{30A7}\u{30F3}\u{30C8}\u{30A2}\u{30C9}\u{30EC}\u{30B9}",
    destinationValidator: "\u{30D0}\u{30EA}\u{30C7}\u{30FC}\u{30BF}\u{30FC}\u{30A2}\u{30C9}\u{30EC}\u{30B9}",
    destinationAccount: "\u{9023}\u{643A}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}",
    batchSignatures: "\u{7F72}\u{540D}",
    batchOneFaceId: "Face ID 1 \u{56DE}\u{3067}\u{3059}\u{3079}\u{3066}\u{627F}\u{8A8D}",
    warningWithdrawTitle: "\u{51FA}\u{91D1}\u{306F}\u{53D6}\u{308A}\u{6D88}\u{305B}\u{307E}\u{305B}\u{3093}",
    warningWithdrawBody: "\u{30A2}\u{30C9}\u{30EC}\u{30B9}\u{304C}\u{9593}\u{9055}\u{3063}\u{3066}\u{3044}\u{308B}\u{3068}\u{3001}\u{8CC7}\u{91D1}\u{306F}\u{5931}\u{308F}\u{308C}\u{307E}\u{3059}\u{3002}",
    warningTransferTitle: "\u{9001}\u{91D1}\u{306F}\u{53D6}\u{308A}\u{6D88}\u{305B}\u{307E}\u{305B}\u{3093}",
    warningTransferBody: "Hyperliquid\u{306F}\u{3001}\u{8AA4}\u{3063}\u{305F}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3078}\u{306E}\u{9001}\u{91D1}\u{3092}\u{53D6}\u{308A}\u{6D88}\u{305B}\u{307E}\u{305B}\u{3093}\u{3002}",
    warningGrantExternalTitle: "\u{3054}\u{81EA}\u{8EAB}\u{3067}\u{7BA1}\u{7406}\u{3057}\u{3066}\u{3044}\u{308B}\u{30C7}\u{30D0}\u{30A4}\u{30B9}\u{5C02}\u{7528}",
    warningGrantExternalBody: "\u{3053}\u{306E}\u{30AD}\u{30FC}\u{3092}\u{6301}\u{3064}\u{4EBA}\u{306F}\u{3001}\u{3042}\u{306A}\u{305F}\u{306E}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3067}\u{53D6}\u{5F15}\u{3067}\u{304D}\u{3001}\u{53D6}\u{5F15}\u{306B}\u{3088}\u{3063}\u{3066}\u{8CC7}\u{91D1}\u{3092}\u{5931}\u{3046}\u{53EF}\u{80FD}\u{6027}\u{304C}\u{3042}\u{308A}\u{307E}\u{3059}\u{3002}",
    warningLinkStakingTitle: "\u{6C38}\u{7D9A}",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid \u{30CD}\u{30C3}\u{30C8}\u{30EF}\u{30FC}\u{30AF}",
      "agentAddress": "\u{30A8}\u{30FC}\u{30B8}\u{30A7}\u{30F3}\u{30C8}\u{30A2}\u{30C9}\u{30EC}\u{30B9}",
      "agentName": "\u{30A8}\u{30FC}\u{30B8}\u{30A7}\u{30F3}\u{30C8}\u{540D}",
      "nonce": "Nonce",
      "time": "Nonce\u{FF08}\u{30BF}\u{30A4}\u{30E0}\u{30B9}\u{30BF}\u{30F3}\u{30D7}\u{FF09}",
      "maxFeeRate": "Builder \u{624B}\u{6570}\u{6599}\u{7387}\u{306E}\u{4E0A}\u{9650}",
      "builder": "Builder \u{30A2}\u{30C9}\u{30EC}\u{30B9}",
      "destination": "\u{9001}\u{91D1}\u{5148}",
      "token": "\u{30C8}\u{30FC}\u{30AF}\u{30F3}",
      "amount": "\u{6570}\u{91CF}",
      "toPerp": "\u{65B9}\u{5411}",
      "sourceDex": "\u{79FB}\u{52D5}\u{5143}",
      "destinationDex": "\u{79FB}\u{52D5}\u{5148}",
      "fromSubAccount": "\u{79FB}\u{52D5}\u{5143}\u{30B5}\u{30D6}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}",
      "destinationRecipient": "\u{9001}\u{91D1}\u{5148}",
      "addressEncoding": "\u{30A2}\u{30C9}\u{30EC}\u{30B9}\u{5F62}\u{5F0F}",
      "destinationChainId": "\u{9001}\u{91D1}\u{5148} CCTP \u{30C9}\u{30E1}\u{30A4}\u{30F3}",
      "gasLimit": "\u{30AC}\u{30B9}\u{30EA}\u{30DF}\u{30C3}\u{30C8}",
      "data": "\u{30B3}\u{30FC}\u{30EB}\u{30C7}\u{30FC}\u{30BF}",
      "wei": "\u{6570}\u{91CF}\u{FF08}HYPE\u{3001}\u{5C0F}\u{6570} 8 \u{6841}\u{306E}\u{6700}\u{5C0F}\u{5358}\u{4F4D}\u{FF09}",
      "validator": "\u{30D0}\u{30EA}\u{30C7}\u{30FC}\u{30BF}\u{30FC}",
      "isUndelegate": "\u{64CD}\u{4F5C}",
      "user": "\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}",
      "isFinalize": "\u{9023}\u{643A}\u{30B9}\u{30C6}\u{30C3}\u{30D7}",
      "abstraction": "\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{30E2}\u{30FC}\u{30C9}",
      "to": "\u{30B3}\u{30F3}\u{30C8}\u{30E9}\u{30AF}\u{30C8}",
      "chainId": "\u{30C1}\u{30A7}\u{30FC}\u{30F3} ID",
      "recipient": "\u{53D7}\u{53D6}\u{5148}",
      "spender": "\u{627F}\u{8A8D}\u{5148}",
      "maxFeePerGas": "\u{30AC}\u{30B9}\u{3042}\u{305F}\u{308A}\u{6700}\u{5927}\u{624B}\u{6570}\u{6599}\u{FF08}wei\u{FF09}",
      "maxPriorityFeePerGas": "\u{30AC}\u{30B9}\u{3042}\u{305F}\u{308A}\u{6700}\u{5927}\u{512A}\u{5148}\u{624B}\u{6570}\u{6599}\u{FF08}wei\u{FF09}",
      "maxGasCost": "\u{6700}\u{5927}\u{30CD}\u{30C3}\u{30C8}\u{30EF}\u{30FC}\u{30AF}\u{624B}\u{6570}\u{6599}\u{FF08}wei\u{FF09}",
      "maxFee": "\u{30D6}\u{30EA}\u{30C3}\u{30B8}\u{624B}\u{6570}\u{6599}\u{306E}\u{4E0A}\u{9650}\u{FF08}USDC\u{3001}\u{5C0F}\u{6570} 6 \u{6841}\u{306E}\u{6700}\u{5C0F}\u{5358}\u{4F4D}\u{FF09}",
      "siweDomain": "\u{30B5}\u{30FC}\u{30D3}\u{30B9}",
      "siweAddress": "\u{7F72}\u{540D}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}",
      "siweStatement": "\u{30B9}\u{30C6}\u{30FC}\u{30C8}\u{30E1}\u{30F3}\u{30C8}",
      "siweUri": "\u{30B5}\u{30A4}\u{30F3}\u{30A4}\u{30F3}\u{5148}",
      "siweVersion": "\u{30E1}\u{30C3}\u{30BB}\u{30FC}\u{30B8}\u{30D0}\u{30FC}\u{30B8}\u{30E7}\u{30F3}",
      "siweIssuedAt": "\u{767A}\u{884C}\u{65E5}\u{6642}\u{FF08}UTC\u{FF09}",
      "siweExpirationTime": "\u{6709}\u{52B9}\u{671F}\u{9650}\u{FF08}UTC\u{FF09}",
      "siweRequestId": "\u{30EA}\u{30AF}\u{30A8}\u{30B9}\u{30C8} ID",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "\u{53D6}\u{5F15}\u{30A8}\u{30FC}\u{30B8}\u{30A7}\u{30F3}\u{30C8}\u{3092}\u{627F}\u{8A8D}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Builder \u{624B}\u{6570}\u{6599}\u{3092}\u{627F}\u{8A8D}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "\u{73FE}\u{7269}\u{30C8}\u{30FC}\u{30AF}\u{30F3}\u{3092}\u{9001}\u{91D1}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "USDC \u{3092} Arbitrum \u{306B}\u{51FA}\u{91D1}",
        fieldLabels: [
          "destination": "Arbitrum \u{306E}\u{9001}\u{91D1}\u{5148}",
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{FF09}",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "\u{7121}\u{671F}\u{9650}\u{5148}\u{7269}\u{3068}\u{73FE}\u{7269}\u{306E}\u{9593}\u{3067} USDC \u{3092}\u{79FB}\u{52D5}",
        fieldLabels: [
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{FF09}",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "\u{8CC7}\u{7523}\u{3092}\u{79FB}\u{52D5}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "USDC \u{3092} Arbitrum \u{306B}\u{9001}\u{91D1}\u{FF08}CCTP\u{FF09}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "HYPE \u{3092}\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}\u{306B}\u{79FB}\u{52D5}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "HYPE \u{3092}\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}\u{304B}\u{3089}\u{79FB}\u{52D5}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "HYPE \u{306E}\u{59D4}\u{4EFB}\u{307E}\u{305F}\u{306F}\u{59D4}\u{4EFB}\u{89E3}\u{9664}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "\u{30B9}\u{30C6}\u{30FC}\u{30AD}\u{30F3}\u{30B0}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{3092}\u{9023}\u{643A}",
        fieldLabels: [
          "user": "\u{9023}\u{643A}\u{5148}\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "\u{30A2}\u{30AB}\u{30A6}\u{30F3}\u{30C8}\u{30E2}\u{30FC}\u{30C9}\u{3092}\u{5909}\u{66F4}",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Arbitrum \u{304B}\u{3089} USDC \u{3092}\u{5165}\u{91D1}",
        fieldLabels: [
          "token": "USDC \u{30B3}\u{30F3}\u{30C8}\u{30E9}\u{30AF}\u{30C8}",
          "recipient": "Hyperliquid \u{30D6}\u{30EA}\u{30C3}\u{30B8}",
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{3001}\u{5C0F}\u{6570} 6 \u{6841}\u{306E}\u{6700}\u{5C0F}\u{5358}\u{4F4D}\u{FF09}",
        ]
      ),
      "cctpDeposit": Action(
        title: "Arbitrum \u{304B}\u{3089} USDC \u{3092}\u{5165}\u{91D1}\u{FF08}CCTP\u{FF09}",
        fieldLabels: [
          "recipient": "Hyperliquid \u{306E}\u{53D7}\u{53D6}\u{5148}",
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{3001}\u{5C0F}\u{6570} 6 \u{6841}\u{306E}\u{6700}\u{5C0F}\u{5358}\u{4F4D}\u{FF09}",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "HyperCore \u{3078}\u{306E}\u{5165}\u{91D1}\u{7528}\u{306B} USDC \u{3092}\u{627F}\u{8A8D}",
        fieldLabels: [
          "amount": "\u{627F}\u{8A8D}\u{6570}\u{91CF}\u{FF08}USDC\u{3001}\u{5C0F}\u{6570} 6 \u{6841}\u{306E}\u{6700}\u{5C0F}\u{5358}\u{4F4D}\u{FF09}",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "HyperEVM \u{304B}\u{3089} HyperCore \u{306B} USDC \u{3092}\u{5165}\u{91D1}",
        fieldLabels: [
          "amount": "\u{6570}\u{91CF}\u{FF08}USDC\u{3001}\u{5C0F}\u{6570} 6 \u{6841}\u{306E}\u{6700}\u{5C0F}\u{5358}\u{4F4D}\u{FF09}",
          "destinationDex": "\u{79FB}\u{52D5}\u{5148} dex\u{FF08}\u{756A}\u{53F7}\u{FF09}",
        ]
      ),
      "hypeToCore": Action(
        title: "HYPE \u{3092} HyperEVM \u{304B}\u{3089} HyperCore \u{306B}\u{79FB}\u{52D5}",
        fieldLabels: [
          "amount": "\u{6570}\u{91CF}\u{FF08}HYPE\u{3001}\u{5C0F}\u{6570} 18 \u{6841}\u{306E} wei\u{FF09}",
        ]
      ),
      "siglaLogin": Action(
        title: "Sigla \u{306B}\u{30B5}\u{30A4}\u{30F3}\u{30A4}\u{30F3}",
        fieldLabels: [:]
      ),
    ]
  )

  static let esLA = NativeSigningStrings(
    title: "Revisa la solicitud de firma",
    step: "Paso",
    confirm: "Confirmar y firmar",
    cancel: "Cancelar",
    presenceReason: "Verifica tu identidad para firmar",
    chainId: "ID de cadena",
    agentLocal: "Agente de trading de este dispositivo",
    agentExternal: "Dispositivo externo",
    agentExternalWarning: "Esto permite que otro dispositivo opere en tu nombre. Contin\u{FA}a solo si est\u{E1}s autorizando un dispositivo que controlas.",
    ownHyperEvmDestination: "Tu propia direcci\u{F3}n de HyperEVM",
    linkStakingRequest: "Esta cuenta solicita ser la cuenta de trading de la cuenta de staking de abajo.",
    linkStakingFinalize: "Esta cuenta de staking confirma la cuenta de abajo como su cuenta de trading.",
    linkStakingWarning: "Los v\u{ED}nculos de staking son permanentes y no se pueden deshacer.",
    toPerpTrue: "Spot \u{2192} Perpetuos",
    toPerpFalse: "Perpetuos \u{2192} Spot",
    delegate: "Delegar",
    undelegate: "Retirar delegaci\u{F3}n",
    abstractionUnifiedAccount: "Cuenta unificada",
    abstractionPortfolioMargin: "Margen de portafolio",
    abstractionDisabled: "Manual",
    dexPerps: "Perpetuos",
    dexSpot: "Spot",
    noSubAccount: "Ninguna (cuenta principal)",
    pairingTitle: "\u{BF}Iniciar sesi\u{F3}n en Sigla en una computadora?",
    pairingConfirm: "Iniciar sesi\u{F3}n",
    pairingReportedByComputer: "Informado por la computadora",
    pairingUnknownComputer: "Computadora desconocida",
    pairingUnknownLocation: "Ubicaci\u{F3}n desconocida",
    pairingSameNetwork: "Misma red que este tel\u{E9}fono",
    pairingDifferentNetwork: "Red diferente",
    pairingCheckComputer: "Aseg\u{FA}rate de que esta computadora est\u{E9} frente a ti.",
    pairingLogsInAs: "Inicia sesi\u{F3}n como",
    pairingLogsOut: "Cierra sesi\u{F3}n en",
    pairingLimitReached: "Se alcanz\u{F3} el l\u{ED}mite de computadoras de esta cuenta",
    pairingScopeTrade: "Operar en esta computadora",
    pairingScopeUnfunded: "Inicia sesi\u{F3}n ahora \u{B7} activa el trading despu\u{E9}s de depositar",
    pairingScopeNoFunds: "No puede retirar ni transferir fondos",
    pairingScopeDuration: "30 d\u{ED}as \u{B7} cierra sesi\u{F3}n cuando quieras en Dispositivos",
    pairingDetails: "Detalles de la firma",
    botTitle: "\u{BF}Permitir que Sigla Bot opere por ti?",
    botRevokeTitle: "\u{BF}Desactivar las operaciones de Sigla Bot?",
    botConfirm: "Autorizar",
    botRevokeConfirm: "Desactivar",
    botScopeTrade: "Colocar y gestionar \u{F3}rdenes por ti",
    botScopeNoFunds: "No puede retirar ni transferir fondos",
    botScopeValidUntil: "V\u{E1}lido hasta",
    botRevokeScope: "Sigla Bot ya no podr\u{E1} operar por ti",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "\u{BF}Eliminar esta clave de trading?",
    agentRemovalAddress: "Nadie \u{2014} elimina esta clave",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Vence en",
    intentSignInTitle: "\u{BF}Iniciar sesi\u{F3}n en Sigla?",
    intentSignInCta: "Iniciar sesi\u{F3}n",
    intentCreateAccountAndSignInTitle: "\u{BF}Agregar cuenta e iniciar sesi\u{F3}n en Sigla?",
    intentCreateAccountAndSignInCta: "Agregar e iniciar sesi\u{F3}n",
    intentEnableTradingTitle: "\u{BF}Activar el trading en este dispositivo?",
    intentEnableTradingCta: "Activar",
    intentAuthorizeDeviceAgentTitle: "\u{BF}Permitir que otro dispositivo opere por ti?",
    intentAuthorizeDeviceAgentCta: "Autorizar",
    intentApproveBuilderFeeTitle: "\u{BF}Aprobar la comisi\u{F3}n de trading de Sigla?",
    intentApproveBuilderFeeCta: "Aprobar",
    intentWithdrawUsdcTitle: "\u{BF}Retirar USDC?",
    intentWithdrawUsdcCta: "Retirar",
    intentWithdrawUsdcCctpTitle: "\u{BF}Retirar USDC a Arbitrum?",
    intentWithdrawUsdcCctpCta: "Retirar",
    intentSendSpotTokenTitle: "\u{BF}Enviar token?",
    intentSendSpotTokenCta: "Enviar",
    intentSendAssetTitle: "\u{BF}Enviar activo?",
    intentSendAssetCta: "Enviar",
    intentTransferToOwnHyperEvmTitle: "\u{BF}Mover fondos a tu direcci\u{F3}n de HyperEVM?",
    intentTransferToOwnHyperEvmCta: "Transferir",
    intentTransferBetweenPerpsAndSpotTitle: "\u{BF}Transferir USDC entre Perpetuos y Spot?",
    intentTransferBetweenPerpsAndSpotCta: "Transferir",
    intentStakingDepositTitle: "\u{BF}Hacer staking de HYPE?",
    intentStakingDepositCta: "Hacer staking",
    intentStakingWithdrawTitle: "\u{BF}Retirar HYPE del staking?",
    intentStakingWithdrawCta: "Retirar",
    intentDelegateTitle: "\u{BF}Delegar HYPE?",
    intentDelegateCta: "Delegar",
    intentUndelegateTitle: "\u{BF}Retirar la delegaci\u{F3}n de HYPE?",
    intentUndelegateCta: "Retirar",
    intentLinkStakingAccountTitle: "\u{BF}Vincular una cuenta de staking?",
    intentLinkStakingAccountCta: "Vincular",
    intentChangeAccountModeTitle: "\u{BF}Cambiar el modo de cuenta?",
    intentChangeAccountModeCta: "Cambiar",
    intentDepositUsdcTitle: "\u{BF}Depositar USDC?",
    intentDepositUsdcCta: "Depositar",
    intentApproveUsdcForCoreDepositTitle: "\u{BF}Permitir un dep\u{F3}sito de USDC en HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Permitir",
    intentDepositUsdcToCoreTitle: "\u{BF}Depositar USDC en HyperCore?",
    intentDepositUsdcToCoreCta: "Depositar",
    intentMoveHypeToCoreTitle: "\u{BF}Mover HYPE a HyperCore?",
    intentMoveHypeToCoreCta: "Mover",
    intentRemoveAgentCta: "Eliminar",
    scopeSignInNoTrade: "No puede operar ni mover fondos",
    scopeCreateAccountNoPermissions: "No solicita permisos para operar ni transferir",
    scopeNoFunds: "No puede retirar ni transferir fondos",
    scopeDuration30Days: "V\u{E1}lido por 30 d\u{ED}as",
    scopeDuration180Days: "V\u{E1}lido por 180 d\u{ED}as",
    scopeEnableTradingTrade: "Colocar y gestionar \u{F3}rdenes en este dispositivo",
    scopeDeviceTrade: "Colocar y gestionar \u{F3}rdenes desde ese dispositivo",
    scopeRemoveAgent: "Esa clave ya no podr\u{E1} operar por ti",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perpetuos",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validador",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Direcci\u{F3}n del destinatario",
    destinationAgent: "Direcci\u{F3}n del agente",
    destinationValidator: "Direcci\u{F3}n del validador",
    destinationAccount: "Cuenta vinculada",
    batchSignatures: "Firmas",
    batchOneFaceId: "Un solo Face ID para todo",
    warningWithdrawTitle: "Los retiros no se pueden deshacer",
    warningWithdrawBody: "Si la direcci\u{F3}n es incorrecta, los fondos se pierden.",
    warningTransferTitle: "Las transferencias no se pueden deshacer",
    warningTransferBody: "Hyperliquid no puede revertir una transferencia a una cuenta equivocada.",
    warningGrantExternalTitle: "Solo para un dispositivo que controlas",
    warningGrantExternalBody: "Quien tenga esta clave puede operar tu cuenta y perder fondos al operar.",
    warningLinkStakingTitle: "Permanente",
    fieldLabels: [
      "hyperliquidChain": "Red de Hyperliquid",
      "agentAddress": "Direcci\u{F3}n del agente",
      "agentName": "Nombre del agente",
      "nonce": "Nonce",
      "time": "Nonce (marca de tiempo)",
      "maxFeeRate": "Tasa m\u{E1}xima de comisi\u{F3}n del builder",
      "builder": "Direcci\u{F3}n del builder",
      "destination": "Destinatario",
      "token": "Token",
      "amount": "Monto",
      "toPerp": "Direcci\u{F3}n",
      "sourceDex": "Desde",
      "destinationDex": "Hacia",
      "fromSubAccount": "Desde la subcuenta",
      "destinationRecipient": "Destinatario",
      "addressEncoding": "Codificaci\u{F3}n de la direcci\u{F3}n",
      "destinationChainId": "Dominio CCTP de destino",
      "gasLimit": "L\u{ED}mite de gas",
      "data": "Datos de la llamada",
      "wei": "Monto (HYPE, unidades m\u{ED}nimas de 8 decimales)",
      "validator": "Validador",
      "isUndelegate": "Operaci\u{F3}n",
      "user": "Cuenta",
      "isFinalize": "Paso del v\u{ED}nculo",
      "abstraction": "Modo de cuenta",
      "to": "Contrato",
      "chainId": "ID de cadena",
      "recipient": "Destinatario",
      "spender": "Autorizado",
      "maxFeePerGas": "Comisi\u{F3}n m\u{E1}xima por gas (wei)",
      "maxPriorityFeePerGas": "Comisi\u{F3}n de prioridad m\u{E1}xima por gas (wei)",
      "maxGasCost": "Comisi\u{F3}n de red m\u{E1}xima (wei)",
      "maxFee": "Comisi\u{F3}n m\u{E1}xima del puente (USDC, unidades m\u{ED}nimas de 6 decimales)",
      "siweDomain": "Servicio",
      "siweAddress": "Cuenta firmante",
      "siweStatement": "Declaraci\u{F3}n",
      "siweUri": "Punto de inicio de sesi\u{F3}n",
      "siweVersion": "Versi\u{F3}n del mensaje",
      "siweIssuedAt": "Emitido el (UTC)",
      "siweExpirationTime": "Vence el (UTC)",
      "siweRequestId": "ID de solicitud",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Autorizar agente de trading",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Aprobar comisi\u{F3}n del builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Enviar token spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Retirar USDC a Arbitrum",
        fieldLabels: [
          "destination": "Destinatario en Arbitrum",
          "amount": "Monto (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Transferir USDC entre Perpetuos y Spot",
        fieldLabels: [
          "amount": "Monto (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Transferir activo",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Enviar USDC a Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Mover HYPE a staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Sacar HYPE de staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "Delegar o retirar delegaci\u{F3}n de HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Vincular cuenta de staking",
        fieldLabels: [
          "user": "Cuenta vinculada",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Cambiar modo de cuenta",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Depositar USDC desde Arbitrum",
        fieldLabels: [
          "token": "Contrato de USDC",
          "recipient": "Puente de Hyperliquid",
          "amount": "Monto (USDC, unidades m\u{ED}nimas de 6 decimales)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Depositar USDC desde Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Destinatario en Hyperliquid",
          "amount": "Monto (USDC, unidades m\u{ED}nimas de 6 decimales)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Aprobar USDC para depositar en HyperCore",
        fieldLabels: [
          "amount": "Monto aprobado (USDC, unidades m\u{ED}nimas de 6 decimales)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "Depositar USDC de HyperEVM a HyperCore",
        fieldLabels: [
          "amount": "Monto (USDC, unidades m\u{ED}nimas de 6 decimales)",
          "destinationDex": "Dex de destino (\u{ED}ndice)",
        ]
      ),
      "hypeToCore": Action(
        title: "Mover HYPE de HyperEVM a HyperCore",
        fieldLabels: [
          "amount": "Monto (HYPE, wei de 18 decimales)",
        ]
      ),
      "siglaLogin": Action(
        title: "Iniciar sesi\u{F3}n en Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let trTR = NativeSigningStrings(
    title: "\u{130}mza iste\u{11F}ini incele",
    step: "Ad\u{131}m",
    confirm: "Onayla ve imzala",
    cancel: "\u{130}ptal",
    presenceReason: "\u{130}mzalamak i\u{E7}in kimli\u{11F}ini do\u{11F}rula",
    chainId: "Zincir kimli\u{11F}i",
    agentLocal: "Bu cihazdaki i\u{15F}lem ajan\u{131}",
    agentExternal: "Harici cihaz",
    agentExternalWarning: "Bu, ba\u{15F}ka bir cihaz\u{131}n senin ad\u{131}na i\u{15F}lem yapmas\u{131}na izin verir. Yaln\u{131}zca kontrol etti\u{11F}in bir cihaz\u{131} yetkilendiriyorsan devam et.",
    ownHyperEvmDestination: "Kendi HyperEVM adresin",
    linkStakingRequest: "Bu hesap, a\u{15F}a\u{11F}\u{131}daki staking hesab\u{131}n\u{131}n i\u{15F}lem hesab\u{131} olmay\u{131} talep ediyor.",
    linkStakingFinalize: "Bu staking hesab\u{131}, a\u{15F}a\u{11F}\u{131}daki hesab\u{131} i\u{15F}lem hesab\u{131} olarak onayl\u{131}yor.",
    linkStakingWarning: "Staking ba\u{11F}lant\u{131}lar\u{131} kal\u{131}c\u{131}d\u{131}r ve geri al\u{131}namaz.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "Devret",
    undelegate: "Devri geri al",
    abstractionUnifiedAccount: "Birle\u{15F}ik Hesap",
    abstractionPortfolioMargin: "Portf\u{F6}y Marj\u{131}",
    abstractionDisabled: "Manuel",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Yok (ana hesap)",
    pairingTitle: "Bir bilgisayarda Sigla\u{2019}e giri\u{15F} yap\u{131}ls\u{131}n m\u{131}?",
    pairingConfirm: "Giri\u{15F} yap",
    pairingReportedByComputer: "Bilgisayar taraf\u{131}ndan bildirildi",
    pairingUnknownComputer: "Bilinmeyen bilgisayar",
    pairingUnknownLocation: "Bilinmeyen konum",
    pairingSameNetwork: "Bu telefonla ayn\u{131} a\u{11F}",
    pairingDifferentNetwork: "Farkl\u{131} a\u{11F}",
    pairingCheckComputer: "Bu bilgisayar\u{131}n \u{F6}n\u{FC}n\u{FC}zde oldu\u{11F}undan emin olun.",
    pairingLogsInAs: "Giri\u{15F} yap\u{131}lacak hesap",
    pairingLogsOut: "\u{C7}\u{131}k\u{131}\u{15F} yap\u{131}lacak",
    pairingLimitReached: "Bu hesab\u{131}n bilgisayar s\u{131}n\u{131}r\u{131}na ula\u{15F}\u{131}ld\u{131}",
    pairingScopeTrade: "Bu bilgisayarda i\u{15F}lem yap",
    pairingScopeUnfunded: "\u{15E}imdi giri\u{15F} yap \u{B7} para yat\u{131}rd\u{131}ktan sonra i\u{15F}lemi a\u{E7}",
    pairingScopeNoFunds: "Para \u{E7}ekemez veya transfer edemez",
    pairingScopeDuration: "30 g\u{FC}n \u{B7} Cihazlar\u{2019}dan istedi\u{11F}in zaman \u{E7}\u{131}k\u{131}\u{15F} yap",
    pairingDetails: "\u{130}mza ayr\u{131}nt\u{131}lar\u{131}",
    botTitle: "Sigla Bot senin yerine i\u{15F}lem yaps\u{131}n m\u{131}?",
    botRevokeTitle: "Sigla Bot i\u{15F}lemlerini kapat?",
    botConfirm: "Yetki ver",
    botRevokeConfirm: "Kapat",
    botScopeTrade: "Senin yerine emir verir ve y\u{F6}netir",
    botScopeNoFunds: "Para \u{E7}ekemez veya transfer edemez",
    botScopeValidUntil: "Ge\u{E7}erlilik sonu",
    botRevokeScope: "Sigla Bot art\u{131}k senin yerine i\u{15F}lem yapamaz",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Bu i\u{15F}lem anahtar\u{131} kald\u{131}r\u{131}ls\u{131}n m\u{131}?",
    agentRemovalAddress: "Hi\u{E7} kimse \u{2014} bu anahtar\u{131} kald\u{131}r\u{131}r",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Bitmesine kalan s\u{FC}re",
    intentSignInTitle: "Sigla\u{2019}e giri\u{15F} yap\u{131}ls\u{131}n m\u{131}?",
    intentSignInCta: "Giri\u{15F} yap",
    intentCreateAccountAndSignInTitle: "Hesap eklensin ve Sigla\u{2019}ya giri\u{15F} yap\u{131}ls\u{131}n m\u{131}?",
    intentCreateAccountAndSignInCta: "Ekle ve giri\u{15F} yap",
    intentEnableTradingTitle: "Bu cihazda i\u{15F}lem a\u{E7}\u{131}ls\u{131}n m\u{131}?",
    intentEnableTradingCta: "A\u{E7}",
    intentAuthorizeDeviceAgentTitle: "Ba\u{15F}ka bir cihaz senin ad\u{131}na i\u{15F}lem yaps\u{131}n m\u{131}?",
    intentAuthorizeDeviceAgentCta: "Yetki ver",
    intentApproveBuilderFeeTitle: "Sigla i\u{15F}lem \u{FC}creti onaylans\u{131}n m\u{131}?",
    intentApproveBuilderFeeCta: "Onayla",
    intentWithdrawUsdcTitle: "USDC \u{E7}ekilsin mi?",
    intentWithdrawUsdcCta: "\u{C7}ek",
    intentWithdrawUsdcCctpTitle: "USDC Arbitrum\u{2019}a \u{E7}ekilsin mi?",
    intentWithdrawUsdcCctpCta: "\u{C7}ek",
    intentSendSpotTokenTitle: "Token g\u{F6}nderilsin mi?",
    intentSendSpotTokenCta: "G\u{F6}nder",
    intentSendAssetTitle: "Varl\u{131}k g\u{F6}nderilsin mi?",
    intentSendAssetCta: "G\u{F6}nder",
    intentTransferToOwnHyperEvmTitle: "Fonlar HyperEVM adresine ta\u{15F}\u{131}ns\u{131}n m\u{131}?",
    intentTransferToOwnHyperEvmCta: "Aktar",
    intentTransferBetweenPerpsAndSpotTitle: "USDC, Perps ile Spot aras\u{131}nda aktar\u{131}ls\u{131}n m\u{131}?",
    intentTransferBetweenPerpsAndSpotCta: "Aktar",
    intentStakingDepositTitle: "HYPE stake edilsin mi?",
    intentStakingDepositCta: "Stake et",
    intentStakingWithdrawTitle: "HYPE staking\u{2019}den \u{E7}\u{131}kar\u{131}ls\u{131}n m\u{131}?",
    intentStakingWithdrawCta: "\u{C7}\u{131}kar",
    intentDelegateTitle: "HYPE devredilsin mi?",
    intentDelegateCta: "Devret",
    intentUndelegateTitle: "HYPE devri geri al\u{131}ns\u{131}n m\u{131}?",
    intentUndelegateCta: "Devri geri al",
    intentLinkStakingAccountTitle: "Staking hesab\u{131} ba\u{11F}lans\u{131}n m\u{131}?",
    intentLinkStakingAccountCta: "Ba\u{11F}la",
    intentChangeAccountModeTitle: "Hesap modu de\u{11F}i\u{15F}tirilsin mi?",
    intentChangeAccountModeCta: "De\u{11F}i\u{15F}tir",
    intentDepositUsdcTitle: "USDC yat\u{131}r\u{131}ls\u{131}n m\u{131}?",
    intentDepositUsdcCta: "Yat\u{131}r",
    intentApproveUsdcForCoreDepositTitle: "HyperCore\u{2019}a USDC yat\u{131}rmaya izin verilsin mi?",
    intentApproveUsdcForCoreDepositCta: "\u{130}zin ver",
    intentDepositUsdcToCoreTitle: "USDC HyperCore\u{2019}a yat\u{131}r\u{131}ls\u{131}n m\u{131}?",
    intentDepositUsdcToCoreCta: "Yat\u{131}r",
    intentMoveHypeToCoreTitle: "HYPE HyperCore\u{2019}a ta\u{15F}\u{131}ns\u{131}n m\u{131}?",
    intentMoveHypeToCoreCta: "Ta\u{15F}\u{131}",
    intentRemoveAgentCta: "Kald\u{131}r",
    scopeSignInNoTrade: "\u{130}\u{15F}lem yapamaz veya para ta\u{15F}\u{131}yamaz",
    scopeCreateAccountNoPermissions: "\u{130}\u{15F}lem veya transfer izni istemez",
    scopeNoFunds: "Para \u{E7}ekemez veya transfer edemez",
    scopeDuration30Days: "30 g\u{FC}n ge\u{E7}erli",
    scopeDuration180Days: "180 g\u{FC}n ge\u{E7}erli",
    scopeEnableTradingTrade: "Bu cihazda emir verir ve y\u{F6}netir",
    scopeDeviceTrade: "O cihazdan emir verir ve y\u{F6}netir",
    scopeRemoveAgent: "O anahtar art\u{131}k senin ad\u{131}na i\u{15F}lem yapamaz",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Do\u{11F}rulay\u{131}c\u{131}",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Al\u{131}c\u{131} adresi",
    destinationAgent: "Ajan adresi",
    destinationValidator: "Do\u{11F}rulay\u{131}c\u{131} adresi",
    destinationAccount: "Ba\u{11F}l\u{131} hesap",
    batchSignatures: "\u{130}mzalar",
    batchOneFaceId: "Hepsi i\u{E7}in tek Face ID",
    warningWithdrawTitle: "\u{C7}ekimler geri al\u{131}namaz",
    warningWithdrawBody: "Adres yanl\u{131}\u{15F}sa fonlar kaybolur.",
    warningTransferTitle: "Transferler geri al\u{131}namaz",
    warningTransferBody: "Hyperliquid, yanl\u{131}\u{15F} hesaba yap\u{131}lan bir transferi geri alamaz.",
    warningGrantExternalTitle: "Yaln\u{131}zca kontrol etti\u{11F}in bir cihaz i\u{E7}in",
    warningGrantExternalBody: "Bu anahtara sahip olan herkes hesab\u{131}nla i\u{15F}lem yapabilir ve i\u{15F}lem yaparak fon kaybedebilir.",
    warningLinkStakingTitle: "Kal\u{131}c\u{131}",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid a\u{11F}\u{131}",
      "agentAddress": "Ajan adresi",
      "agentName": "Ajan ad\u{131}",
      "nonce": "Nonce",
      "time": "Nonce (zaman damgas\u{131})",
      "maxFeeRate": "Azami builder \u{FC}cret oran\u{131}",
      "builder": "Builder adresi",
      "destination": "Al\u{131}c\u{131}",
      "token": "Token",
      "amount": "Miktar",
      "toPerp": "Y\u{F6}n",
      "sourceDex": "Kaynak",
      "destinationDex": "Hedef",
      "fromSubAccount": "Kaynak alt hesap",
      "destinationRecipient": "Al\u{131}c\u{131}",
      "addressEncoding": "Adres kodlamas\u{131}",
      "destinationChainId": "Hedef CCTP alan\u{131}",
      "gasLimit": "Gas limiti",
      "data": "\u{C7}a\u{11F}r\u{131} verisi",
      "wei": "Miktar (HYPE, 8 ondal\u{131}kl\u{131} temel birim)",
      "validator": "Do\u{11F}rulay\u{131}c\u{131}",
      "isUndelegate": "\u{130}\u{15F}lem",
      "user": "Hesap",
      "isFinalize": "Ba\u{11F}lant\u{131} ad\u{131}m\u{131}",
      "abstraction": "Hesap modu",
      "to": "S\u{F6}zle\u{15F}me",
      "chainId": "Zincir kimli\u{11F}i",
      "recipient": "Al\u{131}c\u{131}",
      "spender": "Harcama yetkilisi",
      "maxFeePerGas": "Gas ba\u{15F}\u{131}na azami \u{FC}cret (wei)",
      "maxPriorityFeePerGas": "Gas ba\u{15F}\u{131}na azami \u{F6}ncelik \u{FC}creti (wei)",
      "maxGasCost": "Azami a\u{11F} \u{FC}creti (wei)",
      "maxFee": "Azami k\u{F6}pr\u{FC} \u{FC}creti (USDC, 6 ondal\u{131}kl\u{131} temel birim)",
      "siweDomain": "Hizmet",
      "siweAddress": "\u{130}mzalayan hesap",
      "siweStatement": "Beyan",
      "siweUri": "Giri\u{15F} adresi",
      "siweVersion": "Mesaj s\u{FC}r\u{FC}m\u{FC}",
      "siweIssuedAt": "D\u{FC}zenlenme (UTC)",
      "siweExpirationTime": "Sona erme (UTC)",
      "siweRequestId": "\u{130}stek kimli\u{11F}i",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "\u{130}\u{15F}lem ajan\u{131}n\u{131} yetkilendir",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Builder \u{FC}cretini onayla",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Spot token g\u{F6}nder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "USDC'yi Arbitrum'a \u{E7}ek",
        fieldLabels: [
          "destination": "Arbitrum'daki al\u{131}c\u{131}",
          "amount": "Miktar (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Perps ile Spot aras\u{131}nda USDC aktar",
        fieldLabels: [
          "amount": "Miktar (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Varl\u{131}k aktar",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "USDC'yi Arbitrum'a g\u{F6}nder (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "HYPE'\u{131} staking'e ta\u{15F}\u{131}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "HYPE'\u{131} staking'den \u{E7}\u{131}kar",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "HYPE devret veya devri geri al",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Staking hesab\u{131}n\u{131} ba\u{11F}la",
        fieldLabels: [
          "user": "Ba\u{11F}lanan hesap",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Hesap modunu de\u{11F}i\u{15F}tir",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Arbitrum'dan USDC yat\u{131}r",
        fieldLabels: [
          "token": "USDC s\u{F6}zle\u{15F}mesi",
          "recipient": "Hyperliquid k\u{F6}pr\u{FC}s\u{FC}",
          "amount": "Miktar (USDC, 6 ondal\u{131}kl\u{131} temel birim)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Arbitrum'dan USDC yat\u{131}r (CCTP)",
        fieldLabels: [
          "recipient": "Hyperliquid'deki al\u{131}c\u{131}",
          "amount": "Miktar (USDC, 6 ondal\u{131}kl\u{131} temel birim)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "HyperCore'a yat\u{131}rma i\u{E7}in USDC onayla",
        fieldLabels: [
          "amount": "Onay miktar\u{131} (USDC, 6 ondal\u{131}kl\u{131} temel birim)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "HyperEVM'den HyperCore'a USDC yat\u{131}r",
        fieldLabels: [
          "amount": "Miktar (USDC, 6 ondal\u{131}kl\u{131} temel birim)",
          "destinationDex": "Hedef dex (indeks)",
        ]
      ),
      "hypeToCore": Action(
        title: "HYPE'\u{131} HyperEVM'den HyperCore'a ta\u{15F}\u{131}",
        fieldLabels: [
          "amount": "Miktar (HYPE, 18 ondal\u{131}kl\u{131} wei)",
        ]
      ),
      "siglaLogin": Action(
        title: "Sigla'e giri\u{15F} yap",
        fieldLabels: [:]
      ),
    ]
  )

  static let deDE = NativeSigningStrings(
    title: "Signaturanfrage pr\u{FC}fen",
    step: "Schritt",
    confirm: "Best\u{E4}tigen und signieren",
    cancel: "Abbrechen",
    presenceReason: "Best\u{E4}tige deine Identit\u{E4}t, um zu signieren",
    chainId: "Chain-ID",
    agentLocal: "Trading-Agent auf diesem Ger\u{E4}t",
    agentExternal: "Externes Ger\u{E4}t",
    agentExternalWarning: "Damit kann ein anderes Ger\u{E4}t in deinem Namen handeln. Fahre nur fort, wenn du ein Ger\u{E4}t autorisierst, das du kontrollierst.",
    ownHyperEvmDestination: "Deine eigene HyperEVM-Adresse",
    linkStakingRequest: "Dieses Konto beantragt, das Trading-Konto des unten stehenden Staking-Kontos zu werden.",
    linkStakingFinalize: "Dieses Staking-Konto best\u{E4}tigt das unten stehende Konto als sein Trading-Konto.",
    linkStakingWarning: "Staking-Verkn\u{FC}pfungen sind dauerhaft und k\u{F6}nnen nicht aufgehoben werden.",
    toPerpTrue: "Spot \u{2192} Perpetuals",
    toPerpFalse: "Perpetuals \u{2192} Spot",
    delegate: "Delegieren",
    undelegate: "Delegierung aufheben",
    abstractionUnifiedAccount: "Vereinheitlichtes Konto",
    abstractionPortfolioMargin: "Portfolio-Margin",
    abstractionDisabled: "Manuell",
    dexPerps: "Perpetuals",
    dexSpot: "Spot",
    noSubAccount: "Keines (Hauptkonto)",
    pairingTitle: "Auf einem Computer bei Sigla anmelden?",
    pairingConfirm: "Anmelden",
    pairingReportedByComputer: "Vom Computer gemeldet",
    pairingUnknownComputer: "Unbekannter Computer",
    pairingUnknownLocation: "Unbekannter Standort",
    pairingSameNetwork: "Gleiches Netzwerk wie dieses Telefon",
    pairingDifferentNetwork: "Anderes Netzwerk",
    pairingCheckComputer: "Stelle sicher, dass dieser Computer vor dir steht.",
    pairingLogsInAs: "Meldet an als",
    pairingLogsOut: "Meldet ab",
    pairingLimitReached: "Das Computer-Limit dieses Kontos ist erreicht",
    pairingScopeTrade: "Auf diesem Computer handeln",
    pairingScopeUnfunded: "Jetzt anmelden \u{B7} Handel nach der Einzahlung aktivieren",
    pairingScopeNoFunds: "Keine Auszahlungen oder \u{DC}berweisungen",
    pairingScopeDuration: "30 Tage \u{B7} jederzeit unter Ger\u{E4}te abmelden",
    pairingDetails: "Signaturdetails",
    botTitle: "Sigla Bot f\u{FC}r dich handeln lassen?",
    botRevokeTitle: "Handel durch Sigla Bot ausschalten?",
    botConfirm: "Autorisieren",
    botRevokeConfirm: "Ausschalten",
    botScopeTrade: "Orders f\u{FC}r dich platzieren und verwalten",
    botScopeNoFunds: "Kann kein Guthaben abheben oder \u{FC}bertragen",
    botScopeValidUntil: "G\u{FC}ltig bis",
    botRevokeScope: "Sigla Bot kann nicht mehr f\u{FC}r dich handeln",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Diesen Trading-Schl\u{FC}ssel entfernen?",
    agentRemovalAddress: "Niemand \u{2014} entfernt diesen Schl\u{FC}ssel",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "L\u{E4}uft ab in",
    intentSignInTitle: "Bei Sigla anmelden?",
    intentSignInCta: "Anmelden",
    intentCreateAccountAndSignInTitle: "Konto hinzuf\u{FC}gen und bei Sigla anmelden?",
    intentCreateAccountAndSignInCta: "Hinzuf\u{FC}gen und anmelden",
    intentEnableTradingTitle: "Handel auf diesem Ger\u{E4}t aktivieren?",
    intentEnableTradingCta: "Aktivieren",
    intentAuthorizeDeviceAgentTitle: "Ein anderes Ger\u{E4}t f\u{FC}r dich handeln lassen?",
    intentAuthorizeDeviceAgentCta: "Autorisieren",
    intentApproveBuilderFeeTitle: "Siglas Handelsgeb\u{FC}hr genehmigen?",
    intentApproveBuilderFeeCta: "Genehmigen",
    intentWithdrawUsdcTitle: "USDC auszahlen?",
    intentWithdrawUsdcCta: "Auszahlen",
    intentWithdrawUsdcCctpTitle: "USDC nach Arbitrum auszahlen?",
    intentWithdrawUsdcCctpCta: "Auszahlen",
    intentSendSpotTokenTitle: "Token senden?",
    intentSendSpotTokenCta: "Senden",
    intentSendAssetTitle: "Asset senden?",
    intentSendAssetCta: "Senden",
    intentTransferToOwnHyperEvmTitle: "Guthaben an deine HyperEVM-Adresse verschieben?",
    intentTransferToOwnHyperEvmCta: "\u{DC}berweisen",
    intentTransferBetweenPerpsAndSpotTitle: "USDC zwischen Perps und Spot \u{FC}berweisen?",
    intentTransferBetweenPerpsAndSpotCta: "\u{DC}berweisen",
    intentStakingDepositTitle: "HYPE staken?",
    intentStakingDepositCta: "Staken",
    intentStakingWithdrawTitle: "HYPE aus dem Staking nehmen?",
    intentStakingWithdrawCta: "Entstaken",
    intentDelegateTitle: "HYPE delegieren?",
    intentDelegateCta: "Delegieren",
    intentUndelegateTitle: "Delegierung von HYPE aufheben?",
    intentUndelegateCta: "Aufheben",
    intentLinkStakingAccountTitle: "Staking-Konto verkn\u{FC}pfen?",
    intentLinkStakingAccountCta: "Verkn\u{FC}pfen",
    intentChangeAccountModeTitle: "Kontomodus \u{E4}ndern?",
    intentChangeAccountModeCta: "\u{C4}ndern",
    intentDepositUsdcTitle: "USDC einzahlen?",
    intentDepositUsdcCta: "Einzahlen",
    intentApproveUsdcForCoreDepositTitle: "USDC-Einzahlung auf HyperCore erlauben?",
    intentApproveUsdcForCoreDepositCta: "Erlauben",
    intentDepositUsdcToCoreTitle: "USDC auf HyperCore einzahlen?",
    intentDepositUsdcToCoreCta: "Einzahlen",
    intentMoveHypeToCoreTitle: "HYPE nach HyperCore verschieben?",
    intentMoveHypeToCoreCta: "Verschieben",
    intentRemoveAgentCta: "Entfernen",
    scopeSignInNoTrade: "Kann nicht handeln oder Guthaben bewegen",
    scopeCreateAccountNoPermissions: "Fordert keine Handels- oder \u{DC}berweisungsrechte an",
    scopeNoFunds: "Kann kein Guthaben abheben oder \u{FC}berweisen",
    scopeDuration30Days: "30 Tage g\u{FC}ltig",
    scopeDuration180Days: "180 Tage g\u{FC}ltig",
    scopeEnableTradingTrade: "Orders auf diesem Ger\u{E4}t platzieren und verwalten",
    scopeDeviceTrade: "Orders von diesem Ger\u{E4}t aus platzieren und verwalten",
    scopeRemoveAgent: "Dieser Schl\u{FC}ssel kann nicht mehr f\u{FC}r dich handeln",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validator",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Empf\u{E4}ngeradresse",
    destinationAgent: "Agent-Adresse",
    destinationValidator: "Validator-Adresse",
    destinationAccount: "Verkn\u{FC}pftes Konto",
    batchSignatures: "Signaturen",
    batchOneFaceId: "Ein Face ID f\u{FC}r alle",
    warningWithdrawTitle: "Auszahlungen lassen sich nicht r\u{FC}ckg\u{E4}ngig machen",
    warningWithdrawBody: "Wenn die Adresse falsch ist, sind die Gelder verloren.",
    warningTransferTitle: "\u{DC}berweisungen lassen sich nicht r\u{FC}ckg\u{E4}ngig machen",
    warningTransferBody: "Hyperliquid kann eine \u{DC}berweisung an das falsche Konto nicht r\u{FC}ckg\u{E4}ngig machen.",
    warningGrantExternalTitle: "Nur f\u{FC}r ein Ger\u{E4}t, das du kontrollierst",
    warningGrantExternalBody: "Wer diesen Schl\u{FC}ssel besitzt, kann mit deinem Konto handeln und dabei Gelder verlieren.",
    warningLinkStakingTitle: "Dauerhaft",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid-Netzwerk",
      "agentAddress": "Agent-Adresse",
      "agentName": "Agent-Name",
      "nonce": "Nonce",
      "time": "Nonce (Zeitstempel)",
      "maxFeeRate": "Maximaler Builder-Geb\u{FC}hrensatz",
      "builder": "Builder-Adresse",
      "destination": "Empf\u{E4}nger",
      "token": "Token",
      "amount": "Betrag",
      "toPerp": "Richtung",
      "sourceDex": "Von",
      "destinationDex": "Nach",
      "fromSubAccount": "Von Unterkonto",
      "destinationRecipient": "Empf\u{E4}nger",
      "addressEncoding": "Adresskodierung",
      "destinationChainId": "Ziel-CCTP-Domain",
      "gasLimit": "Gaslimit",
      "data": "Aufrufdaten",
      "wei": "Betrag (HYPE, Basiseinheiten mit 8 Dezimalstellen)",
      "validator": "Validator",
      "isUndelegate": "Vorgang",
      "user": "Konto",
      "isFinalize": "Verkn\u{FC}pfungsschritt",
      "abstraction": "Kontomodus",
      "to": "Vertrag",
      "chainId": "Chain-ID",
      "recipient": "Empf\u{E4}nger",
      "spender": "Berechtigter",
      "maxFeePerGas": "Max. Geb\u{FC}hr pro Gas (wei)",
      "maxPriorityFeePerGas": "Max. Priorit\u{E4}tsgeb\u{FC}hr pro Gas (wei)",
      "maxGasCost": "Max. Netzwerkgeb\u{FC}hr (wei)",
      "maxFee": "Max. Bridge-Geb\u{FC}hr (USDC, Basiseinheiten mit 6 Dezimalstellen)",
      "siweDomain": "Dienst",
      "siweAddress": "Signierendes Konto",
      "siweStatement": "Erkl\u{E4}rung",
      "siweUri": "Anmelde-Endpunkt",
      "siweVersion": "Nachrichtenversion",
      "siweIssuedAt": "Ausgestellt am (UTC)",
      "siweExpirationTime": "L\u{E4}uft ab am (UTC)",
      "siweRequestId": "Anfrage-ID",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Trading-Agent autorisieren",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Builder-Geb\u{FC}hr genehmigen",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Spot-Token senden",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "USDC auf Arbitrum auszahlen",
        fieldLabels: [
          "destination": "Empf\u{E4}nger auf Arbitrum",
          "amount": "Betrag (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "USDC zwischen Perpetuals und Spot \u{FC}bertragen",
        fieldLabels: [
          "amount": "Betrag (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Asset \u{FC}bertragen",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "USDC an Arbitrum senden (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "HYPE ins Staking verschieben",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "HYPE aus dem Staking verschieben",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "HYPE delegieren oder Delegierung aufheben",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Staking-Konto verkn\u{FC}pfen",
        fieldLabels: [
          "user": "Verkn\u{FC}pftes Konto",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Kontomodus \u{E4}ndern",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "USDC von Arbitrum einzahlen",
        fieldLabels: [
          "token": "USDC-Vertrag",
          "recipient": "Hyperliquid-Bridge",
          "amount": "Betrag (USDC, Basiseinheiten mit 6 Dezimalstellen)",
        ]
      ),
      "cctpDeposit": Action(
        title: "USDC von Arbitrum einzahlen (CCTP)",
        fieldLabels: [
          "recipient": "Empf\u{E4}nger auf Hyperliquid",
          "amount": "Betrag (USDC, Basiseinheiten mit 6 Dezimalstellen)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "USDC f\u{FC}r Einzahlung auf HyperCore genehmigen",
        fieldLabels: [
          "amount": "Genehmigter Betrag (USDC, Basiseinheiten mit 6 Dezimalstellen)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "USDC von HyperEVM auf HyperCore einzahlen",
        fieldLabels: [
          "amount": "Betrag (USDC, Basiseinheiten mit 6 Dezimalstellen)",
          "destinationDex": "Ziel-Dex (Index)",
        ]
      ),
      "hypeToCore": Action(
        title: "HYPE von HyperEVM auf HyperCore verschieben",
        fieldLabels: [
          "amount": "Betrag (HYPE, wei mit 18 Dezimalstellen)",
        ]
      ),
      "siglaLogin": Action(
        title: "Bei Sigla anmelden",
        fieldLabels: [:]
      ),
    ]
  )

  static let frFR = NativeSigningStrings(
    title: "V\u{E9}rifier la demande de signature",
    step: "\u{C9}tape",
    confirm: "Confirmer et signer",
    cancel: "Annuler",
    presenceReason: "V\u{E9}rifiez votre identit\u{E9} pour signer",
    chainId: "ID de cha\u{EE}ne",
    agentLocal: "Agent de trading de cet appareil",
    agentExternal: "Appareil externe",
    agentExternalWarning: "Cela permet \u{E0} un autre appareil de trader en votre nom. Ne continuez que si vous autorisez un appareil que vous contr\u{F4}lez.",
    ownHyperEvmDestination: "Votre propre adresse HyperEVM",
    linkStakingRequest: "Ce compte demande \u{E0} devenir le compte de trading du compte de staking ci-dessous.",
    linkStakingFinalize: "Ce compte de staking confirme le compte ci-dessous comme son compte de trading.",
    linkStakingWarning: "Les liaisons de staking sont d\u{E9}finitives et irr\u{E9}versibles.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "D\u{E9}l\u{E9}guer",
    undelegate: "Retirer la d\u{E9}l\u{E9}gation",
    abstractionUnifiedAccount: "Compte unifi\u{E9}",
    abstractionPortfolioMargin: "Marge de portefeuille",
    abstractionDisabled: "Manuel",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Aucun (compte principal)",
    pairingTitle: "Se connecter \u{E0} Sigla sur un ordinateur ?",
    pairingConfirm: "Se connecter",
    pairingReportedByComputer: "Signal\u{E9} par l\u{2019}ordinateur",
    pairingUnknownComputer: "Ordinateur inconnu",
    pairingUnknownLocation: "Lieu inconnu",
    pairingSameNetwork: "M\u{EA}me r\u{E9}seau que ce t\u{E9}l\u{E9}phone",
    pairingDifferentNetwork: "R\u{E9}seau diff\u{E9}rent",
    pairingCheckComputer: "V\u{E9}rifiez que cet ordinateur est bien devant vous.",
    pairingLogsInAs: "Se connecte en tant que",
    pairingLogsOut: "D\u{E9}connecte",
    pairingLimitReached: "La limite d\u{2019}ordinateurs de ce compte est atteinte",
    pairingScopeTrade: "Trader sur cet ordinateur",
    pairingScopeUnfunded: "Connectez-vous maintenant \u{B7} activez le trading apr\u{E8}s un d\u{E9}p\u{F4}t",
    pairingScopeNoFunds: "Ne peut ni retirer ni transf\u{E9}rer de fonds",
    pairingScopeDuration: "30 jours \u{B7} d\u{E9}connexion possible \u{E0} tout moment dans Appareils",
    pairingDetails: "D\u{E9}tails de la signature",
    botTitle: "Laisser Sigla Bot trader pour vous ?",
    botRevokeTitle: "D\u{E9}sactiver le trading de Sigla Bot ?",
    botConfirm: "Autoriser",
    botRevokeConfirm: "D\u{E9}sactiver",
    botScopeTrade: "Passer et g\u{E9}rer des ordres pour vous",
    botScopeNoFunds: "Ne peut ni retirer ni transf\u{E9}rer de fonds",
    botScopeValidUntil: "Valable jusqu\u{2019}au",
    botRevokeScope: "Sigla Bot ne pourra plus trader pour vous",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Supprimer cette cl\u{E9} de trading ?",
    agentRemovalAddress: "Personne \u{2014} supprime cette cl\u{E9}",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Expire dans",
    intentSignInTitle: "Se connecter \u{E0} Sigla ?",
    intentSignInCta: "Se connecter",
    intentCreateAccountAndSignInTitle: "Ajouter le compte et se connecter \u{E0} Sigla ?",
    intentCreateAccountAndSignInCta: "Ajouter et se connecter",
    intentEnableTradingTitle: "Activer le trading sur cet appareil ?",
    intentEnableTradingCta: "Activer",
    intentAuthorizeDeviceAgentTitle: "Laisser un autre appareil trader pour vous ?",
    intentAuthorizeDeviceAgentCta: "Autoriser",
    intentApproveBuilderFeeTitle: "Approuver les frais de trading de Sigla ?",
    intentApproveBuilderFeeCta: "Approuver",
    intentWithdrawUsdcTitle: "Retirer des USDC ?",
    intentWithdrawUsdcCta: "Retirer",
    intentWithdrawUsdcCctpTitle: "Retirer des USDC vers Arbitrum ?",
    intentWithdrawUsdcCctpCta: "Retirer",
    intentSendSpotTokenTitle: "Envoyer un jeton ?",
    intentSendSpotTokenCta: "Envoyer",
    intentSendAssetTitle: "Envoyer un actif ?",
    intentSendAssetCta: "Envoyer",
    intentTransferToOwnHyperEvmTitle: "D\u{E9}placer des fonds vers votre adresse HyperEVM ?",
    intentTransferToOwnHyperEvmCta: "Transf\u{E9}rer",
    intentTransferBetweenPerpsAndSpotTitle: "Transf\u{E9}rer des USDC entre Perps et Spot ?",
    intentTransferBetweenPerpsAndSpotCta: "Transf\u{E9}rer",
    intentStakingDepositTitle: "Staker des HYPE ?",
    intentStakingDepositCta: "Staker",
    intentStakingWithdrawTitle: "Retirer des HYPE du staking ?",
    intentStakingWithdrawCta: "Retirer",
    intentDelegateTitle: "D\u{E9}l\u{E9}guer des HYPE ?",
    intentDelegateCta: "D\u{E9}l\u{E9}guer",
    intentUndelegateTitle: "Retirer la d\u{E9}l\u{E9}gation de HYPE ?",
    intentUndelegateCta: "Retirer",
    intentLinkStakingAccountTitle: "Lier un compte de staking ?",
    intentLinkStakingAccountCta: "Lier",
    intentChangeAccountModeTitle: "Changer le mode du compte ?",
    intentChangeAccountModeCta: "Changer",
    intentDepositUsdcTitle: "D\u{E9}poser des USDC ?",
    intentDepositUsdcCta: "D\u{E9}poser",
    intentApproveUsdcForCoreDepositTitle: "Autoriser un d\u{E9}p\u{F4}t d\u{2019}USDC vers HyperCore ?",
    intentApproveUsdcForCoreDepositCta: "Autoriser",
    intentDepositUsdcToCoreTitle: "D\u{E9}poser des USDC vers HyperCore ?",
    intentDepositUsdcToCoreCta: "D\u{E9}poser",
    intentMoveHypeToCoreTitle: "D\u{E9}placer des HYPE vers HyperCore ?",
    intentMoveHypeToCoreCta: "D\u{E9}placer",
    intentRemoveAgentCta: "Supprimer",
    scopeSignInNoTrade: "Ne peut ni trader ni d\u{E9}placer de fonds",
    scopeCreateAccountNoPermissions: "Ne demande aucune autorisation de trading ni de transfert",
    scopeNoFunds: "Ne peut ni retirer ni transf\u{E9}rer de fonds",
    scopeDuration30Days: "Valable 30 jours",
    scopeDuration180Days: "Valable 180 jours",
    scopeEnableTradingTrade: "Passer et g\u{E9}rer des ordres sur cet appareil",
    scopeDeviceTrade: "Passer et g\u{E9}rer des ordres depuis cet appareil",
    scopeRemoveAgent: "Cette cl\u{E9} ne pourra plus trader pour vous",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validateur",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Adresse du destinataire",
    destinationAgent: "Adresse de l\u{2019}agent",
    destinationValidator: "Adresse du validateur",
    destinationAccount: "Compte li\u{E9}",
    batchSignatures: "Signatures",
    batchOneFaceId: "Un seul Face ID pour tout",
    warningWithdrawTitle: "Les retraits sont irr\u{E9}versibles",
    warningWithdrawBody: "Si l\u{2019}adresse est incorrecte, les fonds sont perdus.",
    warningTransferTitle: "Les transferts sont irr\u{E9}versibles",
    warningTransferBody: "Hyperliquid ne peut pas annuler un transfert vers un mauvais compte.",
    warningGrantExternalTitle: "Uniquement pour un appareil que vous contr\u{F4}lez",
    warningGrantExternalBody: "Quiconque d\u{E9}tient cette cl\u{E9} peut trader sur votre compte et perdre des fonds en tradant.",
    warningLinkStakingTitle: "D\u{E9}finitif",
    fieldLabels: [
      "hyperliquidChain": "R\u{E9}seau Hyperliquid",
      "agentAddress": "Adresse de l'agent",
      "agentName": "Nom de l'agent",
      "nonce": "Nonce",
      "time": "Nonce (horodatage)",
      "maxFeeRate": "Taux maximal des frais du builder",
      "builder": "Adresse du builder",
      "destination": "Destinataire",
      "token": "Jeton",
      "amount": "Montant",
      "toPerp": "Sens",
      "sourceDex": "Depuis",
      "destinationDex": "Vers",
      "fromSubAccount": "Depuis le sous-compte",
      "destinationRecipient": "Destinataire",
      "addressEncoding": "Encodage de l'adresse",
      "destinationChainId": "Domaine CCTP de destination",
      "gasLimit": "Limite de gas",
      "data": "Donn\u{E9}es d'appel",
      "wei": "Montant (HYPE, unit\u{E9}s de base \u{E0} 8 d\u{E9}cimales)",
      "validator": "Validateur",
      "isUndelegate": "Op\u{E9}ration",
      "user": "Compte",
      "isFinalize": "\u{C9}tape de liaison",
      "abstraction": "Mode de compte",
      "to": "Contrat",
      "chainId": "ID de cha\u{EE}ne",
      "recipient": "Destinataire",
      "spender": "B\u{E9}n\u{E9}ficiaire de l'autorisation",
      "maxFeePerGas": "Frais max. par gas (wei)",
      "maxPriorityFeePerGas": "Frais de priorit\u{E9} max. par gas (wei)",
      "maxGasCost": "Frais de r\u{E9}seau max. (wei)",
      "maxFee": "Frais de pont max. (USDC, unit\u{E9}s de base \u{E0} 6 d\u{E9}cimales)",
      "siweDomain": "Service",
      "siweAddress": "Compte signataire",
      "siweStatement": "D\u{E9}claration",
      "siweUri": "Point de connexion",
      "siweVersion": "Version du message",
      "siweIssuedAt": "\u{C9}mis le (UTC)",
      "siweExpirationTime": "Expire le (UTC)",
      "siweRequestId": "ID de requ\u{EA}te",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Autoriser l'agent de trading",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Approuver les frais du builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Envoyer un jeton spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Retirer des USDC vers Arbitrum",
        fieldLabels: [
          "destination": "Destinataire sur Arbitrum",
          "amount": "Montant (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Transf\u{E9}rer des USDC entre Perps et Spot",
        fieldLabels: [
          "amount": "Montant (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Transf\u{E9}rer un actif",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Envoyer des USDC vers Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Placer des HYPE en staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Sortir des HYPE du staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "D\u{E9}l\u{E9}guer ou retirer la d\u{E9}l\u{E9}gation de HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Lier un compte de staking",
        fieldLabels: [
          "user": "Compte li\u{E9}",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Changer le mode de compte",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "D\u{E9}poser des USDC depuis Arbitrum",
        fieldLabels: [
          "token": "Contrat USDC",
          "recipient": "Pont Hyperliquid",
          "amount": "Montant (USDC, unit\u{E9}s de base \u{E0} 6 d\u{E9}cimales)",
        ]
      ),
      "cctpDeposit": Action(
        title: "D\u{E9}poser des USDC depuis Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Destinataire sur Hyperliquid",
          "amount": "Montant (USDC, unit\u{E9}s de base \u{E0} 6 d\u{E9}cimales)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Approuver des USDC pour un d\u{E9}p\u{F4}t sur HyperCore",
        fieldLabels: [
          "amount": "Montant approuv\u{E9} (USDC, unit\u{E9}s de base \u{E0} 6 d\u{E9}cimales)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "D\u{E9}poser des USDC de HyperEVM vers HyperCore",
        fieldLabels: [
          "amount": "Montant (USDC, unit\u{E9}s de base \u{E0} 6 d\u{E9}cimales)",
          "destinationDex": "Dex de destination (index)",
        ]
      ),
      "hypeToCore": Action(
        title: "Transf\u{E9}rer des HYPE de HyperEVM vers HyperCore",
        fieldLabels: [
          "amount": "Montant (HYPE, wei \u{E0} 18 d\u{E9}cimales)",
        ]
      ),
      "siglaLogin": Action(
        title: "Se connecter \u{E0} Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let itIT = NativeSigningStrings(
    title: "Controlla la richiesta di firma",
    step: "Passaggio",
    confirm: "Conferma e firma",
    cancel: "Annulla",
    presenceReason: "Verifica la tua identit\u{E0} per firmare",
    chainId: "ID catena",
    agentLocal: "Agente di trading di questo dispositivo",
    agentExternal: "Dispositivo esterno",
    agentExternalWarning: "Questo consente a un altro dispositivo di fare trading per tuo conto. Continua solo se stai autorizzando un dispositivo che controlli.",
    ownHyperEvmDestination: "Il tuo indirizzo HyperEVM",
    linkStakingRequest: "Questo account chiede di diventare l'account di trading dell'account di staking qui sotto.",
    linkStakingFinalize: "Questo account di staking conferma l'account qui sotto come proprio account di trading.",
    linkStakingWarning: "I collegamenti di staking sono permanenti e non possono essere annullati.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "Delega",
    undelegate: "Revoca delega",
    abstractionUnifiedAccount: "Account unificato",
    abstractionPortfolioMargin: "Margine di portafoglio",
    abstractionDisabled: "Manuale",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Nessuno (account principale)",
    pairingTitle: "Accedere a Sigla su un computer?",
    pairingConfirm: "Accedi",
    pairingReportedByComputer: "Segnalato dal computer",
    pairingUnknownComputer: "Computer sconosciuto",
    pairingUnknownLocation: "Posizione sconosciuta",
    pairingSameNetwork: "Stessa rete di questo telefono",
    pairingDifferentNetwork: "Rete diversa",
    pairingCheckComputer: "Assicurati che questo computer sia davanti a te.",
    pairingLogsInAs: "Accede come",
    pairingLogsOut: "Disconnette",
    pairingLimitReached: "Il limite di computer di questo account \u{E8} stato raggiunto",
    pairingScopeTrade: "Fai trading su questo computer",
    pairingScopeUnfunded: "Accedi ora \u{B7} attiva il trading dopo il deposito",
    pairingScopeNoFunds: "Non pu\u{F2} prelevare n\u{E9} trasferire fondi",
    pairingScopeDuration: "30 giorni \u{B7} esci quando vuoi da Dispositivi",
    pairingDetails: "Dettagli della firma",
    botTitle: "Lasciare che Sigla Bot faccia trading per te?",
    botRevokeTitle: "Disattivare il trading di Sigla Bot?",
    botConfirm: "Autorizza",
    botRevokeConfirm: "Disattiva",
    botScopeTrade: "Inserire e gestire ordini per te",
    botScopeNoFunds: "Non pu\u{F2} prelevare n\u{E9} trasferire fondi",
    botScopeValidUntil: "Valido fino al",
    botRevokeScope: "Sigla Bot non potr\u{E0} pi\u{F9} fare trading per te",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Rimuovere questa chiave di trading?",
    agentRemovalAddress: "Nessuno \u{2014} rimuove questa chiave",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Scade tra",
    intentSignInTitle: "Accedere a Sigla?",
    intentSignInCta: "Accedi",
    intentCreateAccountAndSignInTitle: "Aggiungere l\u{2019}account e accedere a Sigla?",
    intentCreateAccountAndSignInCta: "Aggiungi e accedi",
    intentEnableTradingTitle: "Attivare il trading su questo dispositivo?",
    intentEnableTradingCta: "Attiva",
    intentAuthorizeDeviceAgentTitle: "Permettere a un altro dispositivo di fare trading per te?",
    intentAuthorizeDeviceAgentCta: "Autorizza",
    intentApproveBuilderFeeTitle: "Approvare la commissione di trading di Sigla?",
    intentApproveBuilderFeeCta: "Approva",
    intentWithdrawUsdcTitle: "Prelevare USDC?",
    intentWithdrawUsdcCta: "Preleva",
    intentWithdrawUsdcCctpTitle: "Prelevare USDC su Arbitrum?",
    intentWithdrawUsdcCctpCta: "Preleva",
    intentSendSpotTokenTitle: "Inviare il token?",
    intentSendSpotTokenCta: "Invia",
    intentSendAssetTitle: "Inviare l\u{2019}asset?",
    intentSendAssetCta: "Invia",
    intentTransferToOwnHyperEvmTitle: "Spostare i fondi sul tuo indirizzo HyperEVM?",
    intentTransferToOwnHyperEvmCta: "Trasferisci",
    intentTransferBetweenPerpsAndSpotTitle: "Trasferire USDC tra Perps e Spot?",
    intentTransferBetweenPerpsAndSpotCta: "Trasferisci",
    intentStakingDepositTitle: "Fare staking di HYPE?",
    intentStakingDepositCta: "Stake",
    intentStakingWithdrawTitle: "Annullare lo staking di HYPE?",
    intentStakingWithdrawCta: "Unstake",
    intentDelegateTitle: "Delegare HYPE?",
    intentDelegateCta: "Delega",
    intentUndelegateTitle: "Revocare la delega di HYPE?",
    intentUndelegateCta: "Revoca delega",
    intentLinkStakingAccountTitle: "Collegare un account di staking?",
    intentLinkStakingAccountCta: "Collega",
    intentChangeAccountModeTitle: "Cambiare la modalit\u{E0} dell\u{2019}account?",
    intentChangeAccountModeCta: "Cambia",
    intentDepositUsdcTitle: "Depositare USDC?",
    intentDepositUsdcCta: "Deposita",
    intentApproveUsdcForCoreDepositTitle: "Consentire un deposito di USDC su HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Consenti",
    intentDepositUsdcToCoreTitle: "Depositare USDC su HyperCore?",
    intentDepositUsdcToCoreCta: "Deposita",
    intentMoveHypeToCoreTitle: "Spostare HYPE su HyperCore?",
    intentMoveHypeToCoreCta: "Sposta",
    intentRemoveAgentCta: "Rimuovi",
    scopeSignInNoTrade: "Non pu\u{F2} fare trading n\u{E9} spostare fondi",
    scopeCreateAccountNoPermissions: "Non richiede permessi di trading o trasferimento",
    scopeNoFunds: "Non pu\u{F2} prelevare n\u{E9} trasferire fondi",
    scopeDuration30Days: "Valido per 30 giorni",
    scopeDuration180Days: "Valido per 180 giorni",
    scopeEnableTradingTrade: "Inserire e gestire ordini su questo dispositivo",
    scopeDeviceTrade: "Inserire e gestire ordini da quel dispositivo",
    scopeRemoveAgent: "Quella chiave non potr\u{E0} pi\u{F9} fare trading per te",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validatore",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Indirizzo del destinatario",
    destinationAgent: "Indirizzo dell\u{2019}agente",
    destinationValidator: "Indirizzo del validatore",
    destinationAccount: "Account collegato",
    batchSignatures: "Firme",
    batchOneFaceId: "Un solo Face ID per tutto",
    warningWithdrawTitle: "I prelievi non possono essere annullati",
    warningWithdrawBody: "Se l\u{2019}indirizzo \u{E8} sbagliato, i fondi vanno persi.",
    warningTransferTitle: "I trasferimenti non possono essere annullati",
    warningTransferBody: "Hyperliquid non pu\u{F2} annullare un trasferimento verso l\u{2019}account sbagliato.",
    warningGrantExternalTitle: "Solo per un dispositivo che controlli",
    warningGrantExternalBody: "Chiunque abbia questa chiave pu\u{F2} fare trading con il tuo account e perdere fondi facendo trading.",
    warningLinkStakingTitle: "Permanente",
    fieldLabels: [
      "hyperliquidChain": "Rete Hyperliquid",
      "agentAddress": "Indirizzo dell'agente",
      "agentName": "Nome dell'agente",
      "nonce": "Nonce",
      "time": "Nonce (timestamp)",
      "maxFeeRate": "Commissione massima del builder",
      "builder": "Indirizzo del builder",
      "destination": "Destinatario",
      "token": "Token",
      "amount": "Importo",
      "toPerp": "Direzione",
      "sourceDex": "Da",
      "destinationDex": "A",
      "fromSubAccount": "Dal sottoaccount",
      "destinationRecipient": "Destinatario",
      "addressEncoding": "Codifica dell'indirizzo",
      "destinationChainId": "Dominio CCTP di destinazione",
      "gasLimit": "Limite di gas",
      "data": "Dati della chiamata",
      "wei": "Importo (HYPE, unit\u{E0} di base a 8 decimali)",
      "validator": "Validatore",
      "isUndelegate": "Operazione",
      "user": "Account",
      "isFinalize": "Passaggio del collegamento",
      "abstraction": "Modalit\u{E0} account",
      "to": "Contratto",
      "chainId": "ID catena",
      "recipient": "Destinatario",
      "spender": "Autorizzato",
      "maxFeePerGas": "Commissione max per gas (wei)",
      "maxPriorityFeePerGas": "Commissione di priorit\u{E0} max per gas (wei)",
      "maxGasCost": "Commissione di rete max (wei)",
      "maxFee": "Commissione max del bridge (USDC, unit\u{E0} di base a 6 decimali)",
      "siweDomain": "Servizio",
      "siweAddress": "Account firmatario",
      "siweStatement": "Dichiarazione",
      "siweUri": "Endpoint di accesso",
      "siweVersion": "Versione del messaggio",
      "siweIssuedAt": "Emesso il (UTC)",
      "siweExpirationTime": "Scade il (UTC)",
      "siweRequestId": "ID richiesta",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Autorizza agente di trading",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Approva commissione del builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Invia token spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Preleva USDC su Arbitrum",
        fieldLabels: [
          "destination": "Destinatario su Arbitrum",
          "amount": "Importo (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Trasferisci USDC tra Perps e Spot",
        fieldLabels: [
          "amount": "Importo (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Trasferisci asset",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Invia USDC su Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Sposta HYPE nello staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Sposta HYPE fuori dallo staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "Delega o revoca delega di HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Collega account di staking",
        fieldLabels: [
          "user": "Account collegato",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Cambia modalit\u{E0} account",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Deposita USDC da Arbitrum",
        fieldLabels: [
          "token": "Contratto USDC",
          "recipient": "Bridge di Hyperliquid",
          "amount": "Importo (USDC, unit\u{E0} di base a 6 decimali)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Deposita USDC da Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Destinatario su Hyperliquid",
          "amount": "Importo (USDC, unit\u{E0} di base a 6 decimali)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Approva USDC per il deposito su HyperCore",
        fieldLabels: [
          "amount": "Importo approvato (USDC, unit\u{E0} di base a 6 decimali)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "Deposita USDC da HyperEVM a HyperCore",
        fieldLabels: [
          "amount": "Importo (USDC, unit\u{E0} di base a 6 decimali)",
          "destinationDex": "Dex di destinazione (indice)",
        ]
      ),
      "hypeToCore": Action(
        title: "Sposta HYPE da HyperEVM a HyperCore",
        fieldLabels: [
          "amount": "Importo (HYPE, wei a 18 decimali)",
        ]
      ),
      "siglaLogin": Action(
        title: "Accedi a Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let ptPT = NativeSigningStrings(
    title: "Rever pedido de assinatura",
    step: "Passo",
    confirm: "Confirmar e assinar",
    cancel: "Cancelar",
    presenceReason: "Confirme a sua identidade para assinar",
    chainId: "ID da cadeia",
    agentLocal: "Agente de trading deste dispositivo",
    agentExternal: "Dispositivo externo",
    agentExternalWarning: "Isto permite que outro dispositivo negoceie em seu nome. Continue apenas se estiver a autorizar um dispositivo que controla.",
    ownHyperEvmDestination: "O seu pr\u{F3}prio endere\u{E7}o HyperEVM",
    linkStakingRequest: "Esta conta pede para se tornar a conta de trading da conta de staking abaixo.",
    linkStakingFinalize: "Esta conta de staking confirma a conta abaixo como a sua conta de trading.",
    linkStakingWarning: "As associa\u{E7}\u{F5}es de staking s\u{E3}o permanentes e n\u{E3}o podem ser desfeitas.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "Delegar",
    undelegate: "Remover delega\u{E7}\u{E3}o",
    abstractionUnifiedAccount: "Conta unificada",
    abstractionPortfolioMargin: "Margem de portef\u{F3}lio",
    abstractionDisabled: "Manual",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Nenhuma (conta principal)",
    pairingTitle: "Iniciar sess\u{E3}o na Sigla num computador?",
    pairingConfirm: "Iniciar sess\u{E3}o",
    pairingReportedByComputer: "Comunicado pelo computador",
    pairingUnknownComputer: "Computador desconhecido",
    pairingUnknownLocation: "Localiza\u{E7}\u{E3}o desconhecida",
    pairingSameNetwork: "Mesma rede que este telem\u{F3}vel",
    pairingDifferentNetwork: "Rede diferente",
    pairingCheckComputer: "Confirme que este computador est\u{E1} \u{E0} sua frente.",
    pairingLogsInAs: "Inicia sess\u{E3}o como",
    pairingLogsOut: "Termina sess\u{E3}o em",
    pairingLimitReached: "O limite de computadores desta conta foi atingido",
    pairingScopeTrade: "Negociar neste computador",
    pairingScopeUnfunded: "Inicie sess\u{E3}o agora \u{B7} ative a negocia\u{E7}\u{E3}o depois de depositar",
    pairingScopeNoFunds: "N\u{E3}o pode levantar nem transferir fundos",
    pairingScopeDuration: "30 dias \u{B7} termine sess\u{E3}o a qualquer momento em Dispositivos",
    pairingDetails: "Detalhes da assinatura",
    botTitle: "Permitir que o Sigla Bot negoceie por si?",
    botRevokeTitle: "Desativar a negocia\u{E7}\u{E3}o do Sigla Bot?",
    botConfirm: "Autorizar",
    botRevokeConfirm: "Desativar",
    botScopeTrade: "Colocar e gerir ordens por si",
    botScopeNoFunds: "N\u{E3}o pode levantar nem transferir fundos",
    botScopeValidUntil: "V\u{E1}lido at\u{E9}",
    botRevokeScope: "O Sigla Bot deixa de poder negociar por si",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Remover esta chave de negocia\u{E7}\u{E3}o?",
    agentRemovalAddress: "Ningu\u{E9}m \u{2014} remove esta chave",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Expira em",
    intentSignInTitle: "Iniciar sess\u{E3}o na Sigla?",
    intentSignInCta: "Iniciar sess\u{E3}o",
    intentCreateAccountAndSignInTitle: "Adicionar conta e iniciar sess\u{E3}o na Sigla?",
    intentCreateAccountAndSignInCta: "Adicionar e iniciar sess\u{E3}o",
    intentEnableTradingTitle: "Ativar a negocia\u{E7}\u{E3}o neste dispositivo?",
    intentEnableTradingCta: "Ativar",
    intentAuthorizeDeviceAgentTitle: "Permitir que outro dispositivo negoceie por si?",
    intentAuthorizeDeviceAgentCta: "Autorizar",
    intentApproveBuilderFeeTitle: "Aprovar a taxa de negocia\u{E7}\u{E3}o da Sigla?",
    intentApproveBuilderFeeCta: "Aprovar",
    intentWithdrawUsdcTitle: "Levantar USDC?",
    intentWithdrawUsdcCta: "Levantar",
    intentWithdrawUsdcCctpTitle: "Levantar USDC para a Arbitrum?",
    intentWithdrawUsdcCctpCta: "Levantar",
    intentSendSpotTokenTitle: "Enviar token?",
    intentSendSpotTokenCta: "Enviar",
    intentSendAssetTitle: "Enviar ativo?",
    intentSendAssetCta: "Enviar",
    intentTransferToOwnHyperEvmTitle: "Mover fundos para o seu endere\u{E7}o HyperEVM?",
    intentTransferToOwnHyperEvmCta: "Transferir",
    intentTransferBetweenPerpsAndSpotTitle: "Transferir USDC entre Perps e Spot?",
    intentTransferBetweenPerpsAndSpotCta: "Transferir",
    intentStakingDepositTitle: "Fazer staking de HYPE?",
    intentStakingDepositCta: "Fazer staking",
    intentStakingWithdrawTitle: "Retirar HYPE do staking?",
    intentStakingWithdrawCta: "Retirar",
    intentDelegateTitle: "Delegar HYPE?",
    intentDelegateCta: "Delegar",
    intentUndelegateTitle: "Anular a delega\u{E7}\u{E3}o de HYPE?",
    intentUndelegateCta: "Anular",
    intentLinkStakingAccountTitle: "Associar uma conta de staking?",
    intentLinkStakingAccountCta: "Associar",
    intentChangeAccountModeTitle: "Alterar o modo da conta?",
    intentChangeAccountModeCta: "Alterar",
    intentDepositUsdcTitle: "Depositar USDC?",
    intentDepositUsdcCta: "Depositar",
    intentApproveUsdcForCoreDepositTitle: "Permitir um dep\u{F3}sito de USDC na HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Permitir",
    intentDepositUsdcToCoreTitle: "Depositar USDC na HyperCore?",
    intentDepositUsdcToCoreCta: "Depositar",
    intentMoveHypeToCoreTitle: "Mover HYPE para a HyperCore?",
    intentMoveHypeToCoreCta: "Mover",
    intentRemoveAgentCta: "Remover",
    scopeSignInNoTrade: "N\u{E3}o pode negociar nem mover fundos",
    scopeCreateAccountNoPermissions: "N\u{E3}o pede permiss\u{F5}es de negocia\u{E7}\u{E3}o nem de transfer\u{EA}ncia",
    scopeNoFunds: "N\u{E3}o pode levantar nem transferir fundos",
    scopeDuration30Days: "V\u{E1}lido por 30 dias",
    scopeDuration180Days: "V\u{E1}lido por 180 dias",
    scopeEnableTradingTrade: "Criar e gerir ordens neste dispositivo",
    scopeDeviceTrade: "Criar e gerir ordens a partir desse dispositivo",
    scopeRemoveAgent: "Essa chave deixa de poder negociar por si",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validador",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Endere\u{E7}o do destinat\u{E1}rio",
    destinationAgent: "Endere\u{E7}o do agente",
    destinationValidator: "Endere\u{E7}o do validador",
    destinationAccount: "Conta associada",
    batchSignatures: "Assinaturas",
    batchOneFaceId: "Um s\u{F3} Face ID para todas",
    warningWithdrawTitle: "Os levantamentos n\u{E3}o podem ser desfeitos",
    warningWithdrawBody: "Se o endere\u{E7}o estiver errado, os fundos perdem-se.",
    warningTransferTitle: "As transfer\u{EA}ncias n\u{E3}o podem ser desfeitas",
    warningTransferBody: "A Hyperliquid n\u{E3}o pode reverter uma transfer\u{EA}ncia para a conta errada.",
    warningGrantExternalTitle: "Apenas para um dispositivo que controla",
    warningGrantExternalBody: "Quem tiver esta chave pode negociar na sua conta e perder fundos ao negociar.",
    warningLinkStakingTitle: "Permanente",
    fieldLabels: [
      "hyperliquidChain": "Rede Hyperliquid",
      "agentAddress": "Endere\u{E7}o do agente",
      "agentName": "Nome do agente",
      "nonce": "Nonce",
      "time": "Nonce (carimbo temporal)",
      "maxFeeRate": "Taxa m\u{E1}xima do builder",
      "builder": "Endere\u{E7}o do builder",
      "destination": "Destinat\u{E1}rio",
      "token": "Token",
      "amount": "Montante",
      "toPerp": "Sentido",
      "sourceDex": "De",
      "destinationDex": "Para",
      "fromSubAccount": "Da subconta",
      "destinationRecipient": "Destinat\u{E1}rio",
      "addressEncoding": "Codifica\u{E7}\u{E3}o do endere\u{E7}o",
      "destinationChainId": "Dom\u{ED}nio CCTP de destino",
      "gasLimit": "Limite de gas",
      "data": "Dados da chamada",
      "wei": "Montante (HYPE, unidades base com 8 casas decimais)",
      "validator": "Validador",
      "isUndelegate": "Opera\u{E7}\u{E3}o",
      "user": "Conta",
      "isFinalize": "Passo da associa\u{E7}\u{E3}o",
      "abstraction": "Modo da conta",
      "to": "Contrato",
      "chainId": "ID da cadeia",
      "recipient": "Destinat\u{E1}rio",
      "spender": "Autorizado",
      "maxFeePerGas": "Taxa m\u{E1}x. por gas (wei)",
      "maxPriorityFeePerGas": "Taxa de prioridade m\u{E1}x. por gas (wei)",
      "maxGasCost": "Taxa de rede m\u{E1}x. (wei)",
      "maxFee": "Taxa m\u{E1}x. da ponte (USDC, unidades base com 6 casas decimais)",
      "siweDomain": "Servi\u{E7}o",
      "siweAddress": "Conta signat\u{E1}ria",
      "siweStatement": "Declara\u{E7}\u{E3}o",
      "siweUri": "Endpoint de in\u{ED}cio de sess\u{E3}o",
      "siweVersion": "Vers\u{E3}o da mensagem",
      "siweIssuedAt": "Emitido em (UTC)",
      "siweExpirationTime": "Expira em (UTC)",
      "siweRequestId": "ID do pedido",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Autorizar agente de trading",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Aprovar taxa do builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Enviar token spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Levantar USDC para a Arbitrum",
        fieldLabels: [
          "destination": "Destinat\u{E1}rio na Arbitrum",
          "amount": "Montante (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Transferir USDC entre Perps e Spot",
        fieldLabels: [
          "amount": "Montante (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Transferir ativo",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Enviar USDC para a Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Mover HYPE para staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Retirar HYPE do staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "Delegar ou remover delega\u{E7}\u{E3}o de HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Associar conta de staking",
        fieldLabels: [
          "user": "Conta associada",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Alterar modo da conta",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Depositar USDC a partir da Arbitrum",
        fieldLabels: [
          "token": "Contrato USDC",
          "recipient": "Ponte da Hyperliquid",
          "amount": "Montante (USDC, unidades base com 6 casas decimais)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Depositar USDC a partir da Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Destinat\u{E1}rio na Hyperliquid",
          "amount": "Montante (USDC, unidades base com 6 casas decimais)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Aprovar USDC para dep\u{F3}sito na HyperCore",
        fieldLabels: [
          "amount": "Montante aprovado (USDC, unidades base com 6 casas decimais)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "Depositar USDC da HyperEVM para a HyperCore",
        fieldLabels: [
          "amount": "Montante (USDC, unidades base com 6 casas decimais)",
          "destinationDex": "Dex de destino (\u{ED}ndice)",
        ]
      ),
      "hypeToCore": Action(
        title: "Mover HYPE da HyperEVM para a HyperCore",
        fieldLabels: [
          "amount": "Montante (HYPE, wei com 18 casas decimais)",
        ]
      ),
      "siglaLogin": Action(
        title: "Iniciar sess\u{E3}o no Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let filPH = NativeSigningStrings(
    title: "Suriin ang kahilingan sa pag-sign",
    step: "Hakbang",
    confirm: "Kumpirmahin at i-sign",
    cancel: "Kanselahin",
    presenceReason: "I-verify ang iyong pagkakakilanlan para mag-sign",
    chainId: "Chain ID",
    agentLocal: "Trading agent sa device na ito",
    agentExternal: "Panlabas na device",
    agentExternalWarning: "Papayagan nito ang ibang device na mag-trade para sa iyo. Magpatuloy lamang kung ino-authorize mo ang device na kontrolado mo.",
    ownHyperEvmDestination: "Ang sarili mong HyperEVM address",
    linkStakingRequest: "Hinihiling ng account na ito na maging trading account ng staking account sa ibaba.",
    linkStakingFinalize: "Kinukumpirma ng staking account na ito ang account sa ibaba bilang trading account nito.",
    linkStakingWarning: "Permanente ang mga staking link at hindi na mababawi.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "I-delegate",
    undelegate: "I-undelegate",
    abstractionUnifiedAccount: "Pinagsamang Account",
    abstractionPortfolioMargin: "Portfolio Margin",
    abstractionDisabled: "Manual",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Wala (pangunahing account)",
    pairingTitle: "Mag-log in sa Sigla sa isang computer?",
    pairingConfirm: "Mag-log in",
    pairingReportedByComputer: "Iniulat ng computer",
    pairingUnknownComputer: "Hindi kilalang computer",
    pairingUnknownLocation: "Hindi kilalang lokasyon",
    pairingSameNetwork: "Parehong network ng teleponong ito",
    pairingDifferentNetwork: "Ibang network",
    pairingCheckComputer: "Siguraduhing nasa harap mo ang computer na ito.",
    pairingLogsInAs: "Magla-log in bilang",
    pairingLogsOut: "Ila-log out",
    pairingLimitReached: "Naabot na ang limitasyon ng computer ng account na ito",
    pairingScopeTrade: "Mag-trade sa computer na ito",
    pairingScopeUnfunded: "Mag-log in ngayon \u{B7} i-on ang trading pagkatapos mag-deposit",
    pairingScopeNoFunds: "Hindi makaka-withdraw o makakapag-transfer ng pondo",
    pairingScopeDuration: "30 araw \u{B7} mag-log out anumang oras sa Devices",
    pairingDetails: "Mga detalye ng signature",
    botTitle: "Payagan ang Sigla Bot na mag-trade para sa iyo?",
    botRevokeTitle: "I-off ang pag-trade ng Sigla Bot?",
    botConfirm: "I-authorize",
    botRevokeConfirm: "I-off",
    botScopeTrade: "Maglagay at mamahala ng mga order para sa iyo",
    botScopeNoFunds: "Hindi makakapag-withdraw o makakapaglipat ng pondo",
    botScopeValidUntil: "Valid hanggang",
    botRevokeScope: "Hindi na makakapag-trade ang Sigla Bot para sa iyo",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Alisin ang trading key na ito?",
    agentRemovalAddress: "Walang may hawak \u{2014} inaalis ang key na ito",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Mag-e-expire sa",
    intentSignInTitle: "Mag-sign in sa Sigla?",
    intentSignInCta: "Mag-sign in",
    intentCreateAccountAndSignInTitle: "Idagdag ang account at mag-sign in sa Sigla?",
    intentCreateAccountAndSignInCta: "Idagdag at mag-sign in",
    intentEnableTradingTitle: "I-on ang trading sa device na ito?",
    intentEnableTradingCta: "I-on",
    intentAuthorizeDeviceAgentTitle: "Payagan ang ibang device na mag-trade para sa iyo?",
    intentAuthorizeDeviceAgentCta: "I-authorize",
    intentApproveBuilderFeeTitle: "Aprubahan ang trading fee ng Sigla?",
    intentApproveBuilderFeeCta: "Aprubahan",
    intentWithdrawUsdcTitle: "I-withdraw ang USDC?",
    intentWithdrawUsdcCta: "I-withdraw",
    intentWithdrawUsdcCctpTitle: "I-withdraw ang USDC sa Arbitrum?",
    intentWithdrawUsdcCctpCta: "I-withdraw",
    intentSendSpotTokenTitle: "Magpadala ng token?",
    intentSendSpotTokenCta: "Ipadala",
    intentSendAssetTitle: "Magpadala ng asset?",
    intentSendAssetCta: "Ipadala",
    intentTransferToOwnHyperEvmTitle: "Ilipat ang pondo sa iyong HyperEVM address?",
    intentTransferToOwnHyperEvmCta: "I-transfer",
    intentTransferBetweenPerpsAndSpotTitle: "I-transfer ang USDC sa pagitan ng Perps at Spot?",
    intentTransferBetweenPerpsAndSpotCta: "I-transfer",
    intentStakingDepositTitle: "I-stake ang HYPE?",
    intentStakingDepositCta: "I-stake",
    intentStakingWithdrawTitle: "I-unstake ang HYPE?",
    intentStakingWithdrawCta: "I-unstake",
    intentDelegateTitle: "I-delegate ang HYPE?",
    intentDelegateCta: "I-delegate",
    intentUndelegateTitle: "I-undelegate ang HYPE?",
    intentUndelegateCta: "I-undelegate",
    intentLinkStakingAccountTitle: "I-link ang isang staking account?",
    intentLinkStakingAccountCta: "I-link",
    intentChangeAccountModeTitle: "Baguhin ang account mode?",
    intentChangeAccountModeCta: "Baguhin",
    intentDepositUsdcTitle: "Mag-deposit ng USDC?",
    intentDepositUsdcCta: "Mag-deposit",
    intentApproveUsdcForCoreDepositTitle: "Payagan ang USDC deposit sa HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Payagan",
    intentDepositUsdcToCoreTitle: "Mag-deposit ng USDC sa HyperCore?",
    intentDepositUsdcToCoreCta: "Mag-deposit",
    intentMoveHypeToCoreTitle: "Ilipat ang HYPE sa HyperCore?",
    intentMoveHypeToCoreCta: "Ilipat",
    intentRemoveAgentCta: "Alisin",
    scopeSignInNoTrade: "Hindi makakapag-trade o makakapaglipat ng pondo",
    scopeCreateAccountNoPermissions: "Hindi humihingi ng pahintulot sa trading o transfer",
    scopeNoFunds: "Hindi makakapag-withdraw o makakapag-transfer ng pondo",
    scopeDuration30Days: "Valid sa loob ng 30 araw",
    scopeDuration180Days: "Valid sa loob ng 180 araw",
    scopeEnableTradingTrade: "Maglagay at mamahala ng mga order sa device na ito",
    scopeDeviceTrade: "Maglagay at mamahala ng mga order mula sa device na iyon",
    scopeRemoveAgent: "Hindi na makakapag-trade para sa iyo ang key na iyon",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validator",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Address ng tatanggap",
    destinationAgent: "Address ng agent",
    destinationValidator: "Address ng validator",
    destinationAccount: "Naka-link na account",
    batchSignatures: "Mga signature",
    batchOneFaceId: "Isang Face ID para sa lahat",
    warningWithdrawTitle: "Hindi na mababawi ang mga withdrawal",
    warningWithdrawBody: "Kung mali ang address, mawawala ang mga pondo.",
    warningTransferTitle: "Hindi na mababawi ang mga transfer",
    warningTransferBody: "Hindi maibabalik ng Hyperliquid ang transfer sa maling account.",
    warningGrantExternalTitle: "Para lamang sa device na kontrolado mo",
    warningGrantExternalBody: "Ang sinumang may hawak ng key na ito ay maaaring mag-trade sa iyong account at malugi ang mga pondo sa pag-trade.",
    warningLinkStakingTitle: "Permanente",
    fieldLabels: [
      "hyperliquidChain": "Hyperliquid network",
      "agentAddress": "Address ng agent",
      "agentName": "Pangalan ng agent",
      "nonce": "Nonce",
      "time": "Nonce (timestamp)",
      "maxFeeRate": "Pinakamataas na builder fee rate",
      "builder": "Address ng builder",
      "destination": "Tatanggap",
      "token": "Token",
      "amount": "Halaga",
      "toPerp": "Direksyon",
      "sourceDex": "Mula sa",
      "destinationDex": "Papunta sa",
      "fromSubAccount": "Mula sa sub-account",
      "destinationRecipient": "Tatanggap",
      "addressEncoding": "Encoding ng address",
      "destinationChainId": "CCTP domain ng destinasyon",
      "gasLimit": "Gas limit",
      "data": "Call data",
      "wei": "Halaga (HYPE, base unit na may 8 decimal)",
      "validator": "Validator",
      "isUndelegate": "Operasyon",
      "user": "Account",
      "isFinalize": "Hakbang ng link",
      "abstraction": "Account mode",
      "to": "Contract",
      "chainId": "Chain ID",
      "recipient": "Tatanggap",
      "spender": "Pinahintulutang gumastos",
      "maxFeePerGas": "Pinakamataas na fee kada gas (wei)",
      "maxPriorityFeePerGas": "Pinakamataas na priority fee kada gas (wei)",
      "maxGasCost": "Pinakamataas na network fee (wei)",
      "maxFee": "Pinakamataas na bridge fee (USDC, base unit na may 6 decimal)",
      "siweDomain": "Serbisyo",
      "siweAddress": "Account na pumipirma",
      "siweStatement": "Pahayag",
      "siweUri": "Endpoint ng pag-sign in",
      "siweVersion": "Bersyon ng mensahe",
      "siweIssuedAt": "Inilabas noong (UTC)",
      "siweExpirationTime": "Mag-e-expire sa (UTC)",
      "siweRequestId": "Request ID",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Pahintulutan ang trading agent",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Aprubahan ang builder fee",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Magpadala ng spot token",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Mag-withdraw ng USDC papunta sa Arbitrum",
        fieldLabels: [
          "destination": "Tatanggap sa Arbitrum",
          "amount": "Halaga (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Ilipat ang USDC sa pagitan ng Perps at Spot",
        fieldLabels: [
          "amount": "Halaga (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Maglipat ng asset",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Magpadala ng USDC sa Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Ilipat ang HYPE sa staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Ilabas ang HYPE mula sa staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "I-delegate o i-undelegate ang HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "I-link ang staking account",
        fieldLabels: [
          "user": "Naka-link na account",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Palitan ang account mode",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Mag-deposit ng USDC mula sa Arbitrum",
        fieldLabels: [
          "token": "USDC contract",
          "recipient": "Hyperliquid bridge",
          "amount": "Halaga (USDC, base unit na may 6 decimal)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Mag-deposit ng USDC mula sa Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Tatanggap sa Hyperliquid",
          "amount": "Halaga (USDC, base unit na may 6 decimal)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Aprubahan ang USDC para sa deposit sa HyperCore",
        fieldLabels: [
          "amount": "Inaprubahang halaga (USDC, base unit na may 6 decimal)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "Mag-deposit ng USDC mula HyperEVM papunta sa HyperCore",
        fieldLabels: [
          "amount": "Halaga (USDC, base unit na may 6 decimal)",
          "destinationDex": "Destinasyong dex (index)",
        ]
      ),
      "hypeToCore": Action(
        title: "Ilipat ang HYPE mula HyperEVM papunta sa HyperCore",
        fieldLabels: [
          "amount": "Halaga (HYPE, wei na may 18 decimal)",
        ]
      ),
      "siglaLogin": Action(
        title: "Mag-sign in sa Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let thTH = NativeSigningStrings(
    title: "\u{E15}\u{E23}\u{E27}\u{E08}\u{E2A}\u{E2D}\u{E1A}\u{E04}\u{E33}\u{E02}\u{E2D}\u{E25}\u{E07}\u{E19}\u{E32}\u{E21}",
    step: "\u{E02}\u{E31}\u{E49}\u{E19}\u{E15}\u{E2D}\u{E19}",
    confirm: "\u{E22}\u{E37}\u{E19}\u{E22}\u{E31}\u{E19}\u{E41}\u{E25}\u{E30}\u{E25}\u{E07}\u{E19}\u{E32}\u{E21}",
    cancel: "\u{E22}\u{E01}\u{E40}\u{E25}\u{E34}\u{E01}",
    presenceReason: "\u{E22}\u{E37}\u{E19}\u{E22}\u{E31}\u{E19}\u{E15}\u{E31}\u{E27}\u{E15}\u{E19}\u{E40}\u{E1E}\u{E37}\u{E48}\u{E2D}\u{E25}\u{E07}\u{E19}\u{E32}\u{E21}",
    chainId: "Chain ID",
    agentLocal: "Agent \u{E40}\u{E17}\u{E23}\u{E14}\u{E1A}\u{E19}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E19}\u{E35}\u{E49}",
    agentExternal: "\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E20}\u{E32}\u{E22}\u{E19}\u{E2D}\u{E01}",
    agentExternalWarning: "\u{E01}\u{E32}\u{E23}\u{E14}\u{E33}\u{E40}\u{E19}\u{E34}\u{E19}\u{E01}\u{E32}\u{E23}\u{E19}\u{E35}\u{E49}\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15}\u{E43}\u{E2B}\u{E49}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E2D}\u{E37}\u{E48}\u{E19}\u{E40}\u{E17}\u{E23}\u{E14}\u{E41}\u{E17}\u{E19}\u{E04}\u{E38}\u{E13} \u{E14}\u{E33}\u{E40}\u{E19}\u{E34}\u{E19}\u{E01}\u{E32}\u{E23}\u{E15}\u{E48}\u{E2D}\u{E40}\u{E09}\u{E1E}\u{E32}\u{E30}\u{E40}\u{E21}\u{E37}\u{E48}\u{E2D}\u{E04}\u{E38}\u{E13}\u{E01}\u{E33}\u{E25}\u{E31}\u{E07}\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E17}\u{E35}\u{E48}\u{E04}\u{E38}\u{E13}\u{E04}\u{E27}\u{E1A}\u{E04}\u{E38}\u{E21}",
    ownHyperEvmDestination: "\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48} HyperEVM \u{E02}\u{E2D}\u{E07}\u{E04}\u{E38}\u{E13}\u{E40}\u{E2D}\u{E07}",
    linkStakingRequest: "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E19}\u{E35}\u{E49}\u{E02}\u{E2D}\u{E40}\u{E1B}\u{E47}\u{E19}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E40}\u{E17}\u{E23}\u{E14}\u{E02}\u{E2D}\u{E07}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35} staking \u{E14}\u{E49}\u{E32}\u{E19}\u{E25}\u{E48}\u{E32}\u{E07}",
    linkStakingFinalize: "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35} staking \u{E19}\u{E35}\u{E49}\u{E22}\u{E37}\u{E19}\u{E22}\u{E31}\u{E19}\u{E43}\u{E2B}\u{E49}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E14}\u{E49}\u{E32}\u{E19}\u{E25}\u{E48}\u{E32}\u{E07}\u{E40}\u{E1B}\u{E47}\u{E19}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E40}\u{E17}\u{E23}\u{E14}\u{E02}\u{E2D}\u{E07}\u{E15}\u{E19}",
    linkStakingWarning: "\u{E01}\u{E32}\u{E23}\u{E40}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E21} staking \u{E40}\u{E1B}\u{E47}\u{E19}\u{E41}\u{E1A}\u{E1A}\u{E16}\u{E32}\u{E27}\u{E23}\u{E41}\u{E25}\u{E30}\u{E22}\u{E01}\u{E40}\u{E25}\u{E34}\u{E01}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "\u{E21}\u{E2D}\u{E1A}\u{E2B}\u{E21}\u{E32}\u{E22}",
    undelegate: "\u{E22}\u{E01}\u{E40}\u{E25}\u{E34}\u{E01}\u{E01}\u{E32}\u{E23}\u{E21}\u{E2D}\u{E1A}\u{E2B}\u{E21}\u{E32}\u{E22}",
    abstractionUnifiedAccount: "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E23}\u{E27}\u{E21}",
    abstractionPortfolioMargin: "Portfolio Margin",
    abstractionDisabled: "\u{E01}\u{E33}\u{E2B}\u{E19}\u{E14}\u{E40}\u{E2D}\u{E07}",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "\u{E44}\u{E21}\u{E48}\u{E21}\u{E35} (\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E2B}\u{E25}\u{E31}\u{E01})",
    pairingTitle: "\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A} Sigla \u{E1A}\u{E19}\u{E04}\u{E2D}\u{E21}\u{E1E}\u{E34}\u{E27}\u{E40}\u{E15}\u{E2D}\u{E23}\u{E4C}\u{E44}\u{E2B}\u{E21}",
    pairingConfirm: "\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A}",
    pairingReportedByComputer: "\u{E23}\u{E32}\u{E22}\u{E07}\u{E32}\u{E19}\u{E42}\u{E14}\u{E22}\u{E04}\u{E2D}\u{E21}\u{E1E}\u{E34}\u{E27}\u{E40}\u{E15}\u{E2D}\u{E23}\u{E4C}",
    pairingUnknownComputer: "\u{E04}\u{E2D}\u{E21}\u{E1E}\u{E34}\u{E27}\u{E40}\u{E15}\u{E2D}\u{E23}\u{E4C}\u{E17}\u{E35}\u{E48}\u{E44}\u{E21}\u{E48}\u{E23}\u{E39}\u{E49}\u{E08}\u{E31}\u{E01}",
    pairingUnknownLocation: "\u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07}\u{E17}\u{E35}\u{E48}\u{E44}\u{E21}\u{E48}\u{E23}\u{E39}\u{E49}\u{E08}\u{E31}\u{E01}",
    pairingSameNetwork: "\u{E40}\u{E04}\u{E23}\u{E37}\u{E2D}\u{E02}\u{E48}\u{E32}\u{E22}\u{E40}\u{E14}\u{E35}\u{E22}\u{E27}\u{E01}\u{E31}\u{E1A}\u{E42}\u{E17}\u{E23}\u{E28}\u{E31}\u{E1E}\u{E17}\u{E4C}\u{E40}\u{E04}\u{E23}\u{E37}\u{E48}\u{E2D}\u{E07}\u{E19}\u{E35}\u{E49}",
    pairingDifferentNetwork: "\u{E40}\u{E04}\u{E23}\u{E37}\u{E2D}\u{E02}\u{E48}\u{E32}\u{E22}\u{E2D}\u{E37}\u{E48}\u{E19}",
    pairingCheckComputer: "\u{E15}\u{E23}\u{E27}\u{E08}\u{E2A}\u{E2D}\u{E1A}\u{E43}\u{E2B}\u{E49}\u{E41}\u{E19}\u{E48}\u{E43}\u{E08}\u{E27}\u{E48}\u{E32}\u{E04}\u{E2D}\u{E21}\u{E1E}\u{E34}\u{E27}\u{E40}\u{E15}\u{E2D}\u{E23}\u{E4C}\u{E40}\u{E04}\u{E23}\u{E37}\u{E48}\u{E2D}\u{E07}\u{E19}\u{E35}\u{E49}\u{E2D}\u{E22}\u{E39}\u{E48}\u{E15}\u{E23}\u{E07}\u{E2B}\u{E19}\u{E49}\u{E32}\u{E04}\u{E38}\u{E13}",
    pairingLogsInAs: "\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A}\u{E43}\u{E19}\u{E0A}\u{E37}\u{E48}\u{E2D}",
    pairingLogsOut: "\u{E2D}\u{E2D}\u{E01}\u{E08}\u{E32}\u{E01}\u{E23}\u{E30}\u{E1A}\u{E1A}",
    pairingLimitReached: "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E19}\u{E35}\u{E49}\u{E21}\u{E35}\u{E04}\u{E2D}\u{E21}\u{E1E}\u{E34}\u{E27}\u{E40}\u{E15}\u{E2D}\u{E23}\u{E4C}\u{E04}\u{E23}\u{E1A}\u{E08}\u{E33}\u{E19}\u{E27}\u{E19}\u{E2A}\u{E39}\u{E07}\u{E2A}\u{E38}\u{E14}\u{E41}\u{E25}\u{E49}\u{E27}",
    pairingScopeTrade: "\u{E40}\u{E17}\u{E23}\u{E14}\u{E1A}\u{E19}\u{E04}\u{E2D}\u{E21}\u{E1E}\u{E34}\u{E27}\u{E40}\u{E15}\u{E2D}\u{E23}\u{E4C}\u{E40}\u{E04}\u{E23}\u{E37}\u{E48}\u{E2D}\u{E07}\u{E19}\u{E35}\u{E49}",
    pairingScopeUnfunded: "\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A}\u{E15}\u{E2D}\u{E19}\u{E19}\u{E35}\u{E49} \u{B7} \u{E40}\u{E1B}\u{E34}\u{E14}\u{E01}\u{E32}\u{E23}\u{E40}\u{E17}\u{E23}\u{E14}\u{E2B}\u{E25}\u{E31}\u{E07}\u{E1D}\u{E32}\u{E01}\u{E40}\u{E07}\u{E34}\u{E19}",
    pairingScopeNoFunds: "\u{E16}\u{E2D}\u{E19}\u{E2B}\u{E23}\u{E37}\u{E2D}\u{E42}\u{E2D}\u{E19}\u{E40}\u{E07}\u{E34}\u{E19}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}",
    pairingScopeDuration: "30 \u{E27}\u{E31}\u{E19} \u{B7} \u{E2D}\u{E2D}\u{E01}\u{E08}\u{E32}\u{E01}\u{E23}\u{E30}\u{E1A}\u{E1A}\u{E44}\u{E14}\u{E49}\u{E17}\u{E38}\u{E01}\u{E40}\u{E21}\u{E37}\u{E48}\u{E2D}\u{E43}\u{E19}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}",
    pairingDetails: "\u{E23}\u{E32}\u{E22}\u{E25}\u{E30}\u{E40}\u{E2D}\u{E35}\u{E22}\u{E14}\u{E25}\u{E32}\u{E22}\u{E40}\u{E0B}\u{E47}\u{E19}",
    botTitle: "\u{E43}\u{E2B}\u{E49} Sigla Bot \u{E40}\u{E17}\u{E23}\u{E14}\u{E41}\u{E17}\u{E19}\u{E04}\u{E38}\u{E13}\u{E44}\u{E2B}\u{E21}",
    botRevokeTitle: "\u{E1B}\u{E34}\u{E14}\u{E01}\u{E32}\u{E23}\u{E40}\u{E17}\u{E23}\u{E14}\u{E02}\u{E2D}\u{E07} Sigla Bot \u{E44}\u{E2B}\u{E21}",
    botConfirm: "\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15}",
    botRevokeConfirm: "\u{E1B}\u{E34}\u{E14}",
    botScopeTrade: "\u{E27}\u{E32}\u{E07}\u{E41}\u{E25}\u{E30}\u{E08}\u{E31}\u{E14}\u{E01}\u{E32}\u{E23}\u{E04}\u{E33}\u{E2A}\u{E31}\u{E48}\u{E07}\u{E41}\u{E17}\u{E19}\u{E04}\u{E38}\u{E13}",
    botScopeNoFunds: "\u{E16}\u{E2D}\u{E19}\u{E2B}\u{E23}\u{E37}\u{E2D}\u{E42}\u{E2D}\u{E19}\u{E40}\u{E07}\u{E34}\u{E19}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}",
    botScopeValidUntil: "\u{E43}\u{E0A}\u{E49}\u{E44}\u{E14}\u{E49}\u{E16}\u{E36}\u{E07}",
    botRevokeScope: "Sigla Bot \u{E08}\u{E30}\u{E40}\u{E17}\u{E23}\u{E14}\u{E41}\u{E17}\u{E19}\u{E04}\u{E38}\u{E13}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}\u{E2D}\u{E35}\u{E01}",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "\u{E25}\u{E1A}\u{E04}\u{E35}\u{E22}\u{E4C}\u{E40}\u{E17}\u{E23}\u{E14}\u{E19}\u{E35}\u{E49}\u{E2B}\u{E23}\u{E37}\u{E2D}\u{E44}\u{E21}\u{E48}?",
    agentRemovalAddress: "\u{E44}\u{E21}\u{E48}\u{E21}\u{E35}\u{E1C}\u{E39}\u{E49}\u{E16}\u{E37}\u{E2D} \u{2014} \u{E25}\u{E1A}\u{E04}\u{E35}\u{E22}\u{E4C}\u{E19}\u{E35}\u{E49}",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "\u{E2B}\u{E21}\u{E14}\u{E2D}\u{E32}\u{E22}\u{E38}\u{E43}\u{E19}",
    intentSignInTitle: "\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A} Sigla \u{E44}\u{E2B}\u{E21}",
    intentSignInCta: "\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A}",
    intentCreateAccountAndSignInTitle: "\u{E40}\u{E1E}\u{E34}\u{E48}\u{E21}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E41}\u{E25}\u{E30}\u{E25}\u{E07}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E40}\u{E02}\u{E49}\u{E32}\u{E43}\u{E0A}\u{E49} Sigla \u{E44}\u{E2B}\u{E21}",
    intentCreateAccountAndSignInCta: "\u{E40}\u{E1E}\u{E34}\u{E48}\u{E21}\u{E41}\u{E25}\u{E30}\u{E25}\u{E07}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E40}\u{E02}\u{E49}\u{E32}\u{E43}\u{E0A}\u{E49}",
    intentEnableTradingTitle: "\u{E40}\u{E1B}\u{E34}\u{E14}\u{E01}\u{E32}\u{E23}\u{E40}\u{E17}\u{E23}\u{E14}\u{E1A}\u{E19}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E19}\u{E35}\u{E49}\u{E44}\u{E2B}\u{E21}",
    intentEnableTradingCta: "\u{E40}\u{E1B}\u{E34}\u{E14}",
    intentAuthorizeDeviceAgentTitle: "\u{E43}\u{E2B}\u{E49}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E2D}\u{E37}\u{E48}\u{E19}\u{E40}\u{E17}\u{E23}\u{E14}\u{E41}\u{E17}\u{E19}\u{E04}\u{E38}\u{E13}\u{E44}\u{E2B}\u{E21}",
    intentAuthorizeDeviceAgentCta: "\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15}",
    intentApproveBuilderFeeTitle: "\u{E2D}\u{E19}\u{E38}\u{E21}\u{E31}\u{E15}\u{E34}\u{E04}\u{E48}\u{E32}\u{E18}\u{E23}\u{E23}\u{E21}\u{E40}\u{E19}\u{E35}\u{E22}\u{E21}\u{E01}\u{E32}\u{E23}\u{E40}\u{E17}\u{E23}\u{E14}\u{E02}\u{E2D}\u{E07} Sigla \u{E44}\u{E2B}\u{E21}",
    intentApproveBuilderFeeCta: "\u{E2D}\u{E19}\u{E38}\u{E21}\u{E31}\u{E15}\u{E34}",
    intentWithdrawUsdcTitle: "\u{E16}\u{E2D}\u{E19} USDC \u{E44}\u{E2B}\u{E21}",
    intentWithdrawUsdcCta: "\u{E16}\u{E2D}\u{E19}",
    intentWithdrawUsdcCctpTitle: "\u{E16}\u{E2D}\u{E19} USDC \u{E44}\u{E1B}\u{E22}\u{E31}\u{E07} Arbitrum \u{E44}\u{E2B}\u{E21}",
    intentWithdrawUsdcCctpCta: "\u{E16}\u{E2D}\u{E19}",
    intentSendSpotTokenTitle: "\u{E2A}\u{E48}\u{E07}\u{E42}\u{E17}\u{E40}\u{E04}\u{E47}\u{E19}\u{E44}\u{E2B}\u{E21}",
    intentSendSpotTokenCta: "\u{E2A}\u{E48}\u{E07}",
    intentSendAssetTitle: "\u{E2A}\u{E48}\u{E07}\u{E2A}\u{E34}\u{E19}\u{E17}\u{E23}\u{E31}\u{E1E}\u{E22}\u{E4C}\u{E44}\u{E2B}\u{E21}",
    intentSendAssetCta: "\u{E2A}\u{E48}\u{E07}",
    intentTransferToOwnHyperEvmTitle: "\u{E22}\u{E49}\u{E32}\u{E22}\u{E40}\u{E07}\u{E34}\u{E19}\u{E44}\u{E1B}\u{E22}\u{E31}\u{E07}\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48} HyperEVM \u{E02}\u{E2D}\u{E07}\u{E04}\u{E38}\u{E13}\u{E44}\u{E2B}\u{E21}",
    intentTransferToOwnHyperEvmCta: "\u{E42}\u{E2D}\u{E19}",
    intentTransferBetweenPerpsAndSpotTitle: "\u{E42}\u{E2D}\u{E19} USDC \u{E23}\u{E30}\u{E2B}\u{E27}\u{E48}\u{E32}\u{E07} Perps \u{E01}\u{E31}\u{E1A} Spot \u{E44}\u{E2B}\u{E21}",
    intentTransferBetweenPerpsAndSpotCta: "\u{E42}\u{E2D}\u{E19}",
    intentStakingDepositTitle: "Stake HYPE \u{E44}\u{E2B}\u{E21}",
    intentStakingDepositCta: "Stake",
    intentStakingWithdrawTitle: "Unstake HYPE \u{E44}\u{E2B}\u{E21}",
    intentStakingWithdrawCta: "Unstake",
    intentDelegateTitle: "Delegate HYPE \u{E44}\u{E2B}\u{E21}",
    intentDelegateCta: "Delegate",
    intentUndelegateTitle: "Undelegate HYPE \u{E44}\u{E2B}\u{E21}",
    intentUndelegateCta: "Undelegate",
    intentLinkStakingAccountTitle: "\u{E40}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E21}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35} staking \u{E44}\u{E2B}\u{E21}",
    intentLinkStakingAccountCta: "\u{E40}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E21}",
    intentChangeAccountModeTitle: "\u{E40}\u{E1B}\u{E25}\u{E35}\u{E48}\u{E22}\u{E19}\u{E42}\u{E2B}\u{E21}\u{E14}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E44}\u{E2B}\u{E21}",
    intentChangeAccountModeCta: "\u{E40}\u{E1B}\u{E25}\u{E35}\u{E48}\u{E22}\u{E19}",
    intentDepositUsdcTitle: "\u{E1D}\u{E32}\u{E01} USDC \u{E44}\u{E2B}\u{E21}",
    intentDepositUsdcCta: "\u{E1D}\u{E32}\u{E01}",
    intentApproveUsdcForCoreDepositTitle: "\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15}\u{E01}\u{E32}\u{E23}\u{E1D}\u{E32}\u{E01} USDC \u{E44}\u{E1B}\u{E22}\u{E31}\u{E07} HyperCore \u{E44}\u{E2B}\u{E21}",
    intentApproveUsdcForCoreDepositCta: "\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15}",
    intentDepositUsdcToCoreTitle: "\u{E1D}\u{E32}\u{E01} USDC \u{E44}\u{E1B}\u{E22}\u{E31}\u{E07} HyperCore \u{E44}\u{E2B}\u{E21}",
    intentDepositUsdcToCoreCta: "\u{E1D}\u{E32}\u{E01}",
    intentMoveHypeToCoreTitle: "\u{E22}\u{E49}\u{E32}\u{E22} HYPE \u{E44}\u{E1B}\u{E22}\u{E31}\u{E07} HyperCore \u{E44}\u{E2B}\u{E21}",
    intentMoveHypeToCoreCta: "\u{E22}\u{E49}\u{E32}\u{E22}",
    intentRemoveAgentCta: "\u{E25}\u{E1A}",
    scopeSignInNoTrade: "\u{E40}\u{E17}\u{E23}\u{E14}\u{E2B}\u{E23}\u{E37}\u{E2D}\u{E22}\u{E49}\u{E32}\u{E22}\u{E40}\u{E07}\u{E34}\u{E19}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}",
    scopeCreateAccountNoPermissions: "\u{E44}\u{E21}\u{E48}\u{E02}\u{E2D}\u{E2A}\u{E34}\u{E17}\u{E18}\u{E34}\u{E4C}\u{E0B}\u{E37}\u{E49}\u{E2D}\u{E02}\u{E32}\u{E22}\u{E2B}\u{E23}\u{E37}\u{E2D}\u{E42}\u{E2D}\u{E19}\u{E40}\u{E07}\u{E34}\u{E19}",
    scopeNoFunds: "\u{E16}\u{E2D}\u{E19}\u{E2B}\u{E23}\u{E37}\u{E2D}\u{E42}\u{E2D}\u{E19}\u{E40}\u{E07}\u{E34}\u{E19}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}",
    scopeDuration30Days: "\u{E43}\u{E0A}\u{E49}\u{E44}\u{E14}\u{E49} 30 \u{E27}\u{E31}\u{E19}",
    scopeDuration180Days: "\u{E43}\u{E0A}\u{E49}\u{E44}\u{E14}\u{E49} 180 \u{E27}\u{E31}\u{E19}",
    scopeEnableTradingTrade: "\u{E2A}\u{E31}\u{E48}\u{E07}\u{E0B}\u{E37}\u{E49}\u{E2D}\u{E02}\u{E32}\u{E22}\u{E41}\u{E25}\u{E30}\u{E08}\u{E31}\u{E14}\u{E01}\u{E32}\u{E23}\u{E04}\u{E33}\u{E2A}\u{E31}\u{E48}\u{E07}\u{E1A}\u{E19}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E19}\u{E35}\u{E49}",
    scopeDeviceTrade: "\u{E2A}\u{E31}\u{E48}\u{E07}\u{E0B}\u{E37}\u{E49}\u{E2D}\u{E02}\u{E32}\u{E22}\u{E41}\u{E25}\u{E30}\u{E08}\u{E31}\u{E14}\u{E01}\u{E32}\u{E23}\u{E04}\u{E33}\u{E2A}\u{E31}\u{E48}\u{E07}\u{E08}\u{E32}\u{E01}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E19}\u{E31}\u{E49}\u{E19}",
    scopeRemoveAgent: "\u{E04}\u{E35}\u{E22}\u{E4C}\u{E19}\u{E31}\u{E49}\u{E19}\u{E08}\u{E30}\u{E40}\u{E17}\u{E23}\u{E14}\u{E41}\u{E17}\u{E19}\u{E04}\u{E38}\u{E13}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}\u{E2D}\u{E35}\u{E01}",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validator",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48}\u{E1C}\u{E39}\u{E49}\u{E23}\u{E31}\u{E1A}",
    destinationAgent: "\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48} Agent",
    destinationValidator: "\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48} Validator",
    destinationAccount: "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E17}\u{E35}\u{E48}\u{E40}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E21}",
    batchSignatures: "\u{E25}\u{E32}\u{E22}\u{E40}\u{E0B}\u{E47}\u{E19}",
    batchOneFaceId: "\u{E43}\u{E0A}\u{E49} Face ID \u{E04}\u{E23}\u{E31}\u{E49}\u{E07}\u{E40}\u{E14}\u{E35}\u{E22}\u{E27}\u{E2A}\u{E33}\u{E2B}\u{E23}\u{E31}\u{E1A}\u{E17}\u{E31}\u{E49}\u{E07}\u{E2B}\u{E21}\u{E14}",
    warningWithdrawTitle: "\u{E01}\u{E32}\u{E23}\u{E16}\u{E2D}\u{E19}\u{E22}\u{E01}\u{E40}\u{E25}\u{E34}\u{E01}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}",
    warningWithdrawBody: "\u{E2B}\u{E32}\u{E01}\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48}\u{E44}\u{E21}\u{E48}\u{E16}\u{E39}\u{E01}\u{E15}\u{E49}\u{E2D}\u{E07} \u{E40}\u{E07}\u{E34}\u{E19}\u{E08}\u{E30}\u{E2A}\u{E39}\u{E0D}\u{E2B}\u{E32}\u{E22}",
    warningTransferTitle: "\u{E01}\u{E32}\u{E23}\u{E42}\u{E2D}\u{E19}\u{E22}\u{E01}\u{E40}\u{E25}\u{E34}\u{E01}\u{E44}\u{E21}\u{E48}\u{E44}\u{E14}\u{E49}",
    warningTransferBody: "Hyperliquid \u{E44}\u{E21}\u{E48}\u{E2A}\u{E32}\u{E21}\u{E32}\u{E23}\u{E16}\u{E22}\u{E49}\u{E2D}\u{E19}\u{E01}\u{E32}\u{E23}\u{E42}\u{E2D}\u{E19}\u{E44}\u{E1B}\u{E22}\u{E31}\u{E07}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E17}\u{E35}\u{E48}\u{E1C}\u{E34}\u{E14}\u{E44}\u{E14}\u{E49}",
    warningGrantExternalTitle: "\u{E40}\u{E09}\u{E1E}\u{E32}\u{E30}\u{E2D}\u{E38}\u{E1B}\u{E01}\u{E23}\u{E13}\u{E4C}\u{E17}\u{E35}\u{E48}\u{E04}\u{E38}\u{E13}\u{E04}\u{E27}\u{E1A}\u{E04}\u{E38}\u{E21}\u{E40}\u{E17}\u{E48}\u{E32}\u{E19}\u{E31}\u{E49}\u{E19}",
    warningGrantExternalBody: "\u{E1C}\u{E39}\u{E49}\u{E17}\u{E35}\u{E48}\u{E16}\u{E37}\u{E2D}\u{E04}\u{E35}\u{E22}\u{E4C}\u{E19}\u{E35}\u{E49}\u{E2A}\u{E32}\u{E21}\u{E32}\u{E23}\u{E16}\u{E40}\u{E17}\u{E23}\u{E14}\u{E43}\u{E19}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E02}\u{E2D}\u{E07}\u{E04}\u{E38}\u{E13}\u{E44}\u{E14}\u{E49} \u{E41}\u{E25}\u{E30}\u{E2D}\u{E32}\u{E08}\u{E2A}\u{E39}\u{E0D}\u{E40}\u{E2A}\u{E35}\u{E22}\u{E40}\u{E07}\u{E34}\u{E19}\u{E08}\u{E32}\u{E01}\u{E01}\u{E32}\u{E23}\u{E40}\u{E17}\u{E23}\u{E14}",
    warningLinkStakingTitle: "\u{E16}\u{E32}\u{E27}\u{E23}",
    fieldLabels: [
      "hyperliquidChain": "\u{E40}\u{E04}\u{E23}\u{E37}\u{E2D}\u{E02}\u{E48}\u{E32}\u{E22} Hyperliquid",
      "agentAddress": "\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48} Agent",
      "agentName": "\u{E0A}\u{E37}\u{E48}\u{E2D} Agent",
      "nonce": "Nonce",
      "time": "Nonce (\u{E40}\u{E27}\u{E25}\u{E32}\u{E1B}\u{E23}\u{E30}\u{E17}\u{E31}\u{E1A})",
      "maxFeeRate": "\u{E2D}\u{E31}\u{E15}\u{E23}\u{E32}\u{E04}\u{E48}\u{E32}\u{E18}\u{E23}\u{E23}\u{E21}\u{E40}\u{E19}\u{E35}\u{E22}\u{E21} builder \u{E2A}\u{E39}\u{E07}\u{E2A}\u{E38}\u{E14}",
      "builder": "\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48} builder",
      "destination": "\u{E1C}\u{E39}\u{E49}\u{E23}\u{E31}\u{E1A}",
      "token": "\u{E42}\u{E17}\u{E40}\u{E04}\u{E47}\u{E19}",
      "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19}",
      "toPerp": "\u{E17}\u{E34}\u{E28}\u{E17}\u{E32}\u{E07}",
      "sourceDex": "\u{E08}\u{E32}\u{E01}",
      "destinationDex": "\u{E44}\u{E1B}\u{E22}\u{E31}\u{E07}",
      "fromSubAccount": "\u{E08}\u{E32}\u{E01}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E22}\u{E48}\u{E2D}\u{E22}",
      "destinationRecipient": "\u{E1C}\u{E39}\u{E49}\u{E23}\u{E31}\u{E1A}",
      "addressEncoding": "\u{E23}\u{E39}\u{E1B}\u{E41}\u{E1A}\u{E1A}\u{E17}\u{E35}\u{E48}\u{E2D}\u{E22}\u{E39}\u{E48}",
      "destinationChainId": "CCTP domain \u{E1B}\u{E25}\u{E32}\u{E22}\u{E17}\u{E32}\u{E07}",
      "gasLimit": "\u{E02}\u{E35}\u{E14}\u{E08}\u{E33}\u{E01}\u{E31}\u{E14} Gas",
      "data": "\u{E02}\u{E49}\u{E2D}\u{E21}\u{E39}\u{E25}\u{E01}\u{E32}\u{E23}\u{E40}\u{E23}\u{E35}\u{E22}\u{E01}",
      "wei": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19} (HYPE \u{E2B}\u{E19}\u{E48}\u{E27}\u{E22}\u{E22}\u{E48}\u{E2D}\u{E22}\u{E17}\u{E28}\u{E19}\u{E34}\u{E22}\u{E21} 8 \u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07})",
      "validator": "Validator",
      "isUndelegate": "\u{E01}\u{E32}\u{E23}\u{E14}\u{E33}\u{E40}\u{E19}\u{E34}\u{E19}\u{E01}\u{E32}\u{E23}",
      "user": "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}",
      "isFinalize": "\u{E02}\u{E31}\u{E49}\u{E19}\u{E15}\u{E2D}\u{E19}\u{E01}\u{E32}\u{E23}\u{E40}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E21}",
      "abstraction": "\u{E42}\u{E2B}\u{E21}\u{E14}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}",
      "to": "\u{E2A}\u{E31}\u{E0D}\u{E0D}\u{E32}",
      "chainId": "Chain ID",
      "recipient": "\u{E1C}\u{E39}\u{E49}\u{E23}\u{E31}\u{E1A}",
      "spender": "\u{E1C}\u{E39}\u{E49}\u{E44}\u{E14}\u{E49}\u{E23}\u{E31}\u{E1A}\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15}",
      "maxFeePerGas": "\u{E04}\u{E48}\u{E32}\u{E18}\u{E23}\u{E23}\u{E21}\u{E40}\u{E19}\u{E35}\u{E22}\u{E21}\u{E2A}\u{E39}\u{E07}\u{E2A}\u{E38}\u{E14}\u{E15}\u{E48}\u{E2D} Gas (wei)",
      "maxPriorityFeePerGas": "\u{E04}\u{E48}\u{E32}\u{E18}\u{E23}\u{E23}\u{E21}\u{E40}\u{E19}\u{E35}\u{E22}\u{E21}\u{E25}\u{E33}\u{E14}\u{E31}\u{E1A}\u{E04}\u{E27}\u{E32}\u{E21}\u{E2A}\u{E33}\u{E04}\u{E31}\u{E0D}\u{E2A}\u{E39}\u{E07}\u{E2A}\u{E38}\u{E14}\u{E15}\u{E48}\u{E2D} Gas (wei)",
      "maxGasCost": "\u{E04}\u{E48}\u{E32}\u{E18}\u{E23}\u{E23}\u{E21}\u{E40}\u{E19}\u{E35}\u{E22}\u{E21}\u{E40}\u{E04}\u{E23}\u{E37}\u{E2D}\u{E02}\u{E48}\u{E32}\u{E22}\u{E2A}\u{E39}\u{E07}\u{E2A}\u{E38}\u{E14} (wei)",
      "maxFee": "\u{E04}\u{E48}\u{E32}\u{E18}\u{E23}\u{E23}\u{E21}\u{E40}\u{E19}\u{E35}\u{E22}\u{E21}\u{E1A}\u{E23}\u{E34}\u{E14}\u{E08}\u{E4C}\u{E2A}\u{E39}\u{E07}\u{E2A}\u{E38}\u{E14} (USDC \u{E2B}\u{E19}\u{E48}\u{E27}\u{E22}\u{E22}\u{E48}\u{E2D}\u{E22}\u{E17}\u{E28}\u{E19}\u{E34}\u{E22}\u{E21} 6 \u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07})",
      "siweDomain": "\u{E1A}\u{E23}\u{E34}\u{E01}\u{E32}\u{E23}",
      "siweAddress": "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E17}\u{E35}\u{E48}\u{E25}\u{E07}\u{E19}\u{E32}\u{E21}",
      "siweStatement": "\u{E02}\u{E49}\u{E2D}\u{E04}\u{E27}\u{E32}\u{E21}",
      "siweUri": "\u{E1B}\u{E25}\u{E32}\u{E22}\u{E17}\u{E32}\u{E07}\u{E01}\u{E32}\u{E23}\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A}",
      "siweVersion": "\u{E40}\u{E27}\u{E2D}\u{E23}\u{E4C}\u{E0A}\u{E31}\u{E19}\u{E02}\u{E49}\u{E2D}\u{E04}\u{E27}\u{E32}\u{E21}",
      "siweIssuedAt": "\u{E2D}\u{E2D}\u{E01}\u{E40}\u{E21}\u{E37}\u{E48}\u{E2D} (UTC)",
      "siweExpirationTime": "\u{E2B}\u{E21}\u{E14}\u{E2D}\u{E32}\u{E22}\u{E38}\u{E40}\u{E21}\u{E37}\u{E48}\u{E2D} (UTC)",
      "siweRequestId": "\u{E23}\u{E2B}\u{E31}\u{E2A}\u{E04}\u{E33}\u{E02}\u{E2D}",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "\u{E2D}\u{E19}\u{E38}\u{E0D}\u{E32}\u{E15} Agent \u{E40}\u{E17}\u{E23}\u{E14}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "\u{E2D}\u{E19}\u{E38}\u{E21}\u{E31}\u{E15}\u{E34}\u{E04}\u{E48}\u{E32}\u{E18}\u{E23}\u{E23}\u{E21}\u{E40}\u{E19}\u{E35}\u{E22}\u{E21} builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "\u{E2A}\u{E48}\u{E07}\u{E42}\u{E17}\u{E40}\u{E04}\u{E47}\u{E19} Spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "\u{E16}\u{E2D}\u{E19} USDC \u{E44}\u{E1B}\u{E22}\u{E31}\u{E07} Arbitrum",
        fieldLabels: [
          "destination": "\u{E1C}\u{E39}\u{E49}\u{E23}\u{E31}\u{E1A}\u{E1A}\u{E19} Arbitrum",
          "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19} (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "\u{E42}\u{E2D}\u{E19} USDC \u{E23}\u{E30}\u{E2B}\u{E27}\u{E48}\u{E32}\u{E07} Perps \u{E41}\u{E25}\u{E30} Spot",
        fieldLabels: [
          "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19} (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "\u{E42}\u{E2D}\u{E19}\u{E2A}\u{E34}\u{E19}\u{E17}\u{E23}\u{E31}\u{E1E}\u{E22}\u{E4C}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "\u{E2A}\u{E48}\u{E07} USDC \u{E44}\u{E1B}\u{E22}\u{E31}\u{E07} Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "\u{E22}\u{E49}\u{E32}\u{E22} HYPE \u{E40}\u{E02}\u{E49}\u{E32} staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "\u{E22}\u{E49}\u{E32}\u{E22} HYPE \u{E2D}\u{E2D}\u{E01}\u{E08}\u{E32}\u{E01} staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "\u{E21}\u{E2D}\u{E1A}\u{E2B}\u{E21}\u{E32}\u{E22}\u{E2B}\u{E23}\u{E37}\u{E2D}\u{E22}\u{E01}\u{E40}\u{E25}\u{E34}\u{E01}\u{E01}\u{E32}\u{E23}\u{E21}\u{E2D}\u{E1A}\u{E2B}\u{E21}\u{E32}\u{E22} HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "\u{E40}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E21}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35} staking",
        fieldLabels: [
          "user": "\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}\u{E17}\u{E35}\u{E48}\u{E40}\u{E0A}\u{E37}\u{E48}\u{E2D}\u{E21}",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "\u{E40}\u{E1B}\u{E25}\u{E35}\u{E48}\u{E22}\u{E19}\u{E42}\u{E2B}\u{E21}\u{E14}\u{E1A}\u{E31}\u{E0D}\u{E0A}\u{E35}",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "\u{E1D}\u{E32}\u{E01} USDC \u{E08}\u{E32}\u{E01} Arbitrum",
        fieldLabels: [
          "token": "\u{E2A}\u{E31}\u{E0D}\u{E0D}\u{E32} USDC",
          "recipient": "\u{E1A}\u{E23}\u{E34}\u{E14}\u{E08}\u{E4C} Hyperliquid",
          "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19} (USDC \u{E2B}\u{E19}\u{E48}\u{E27}\u{E22}\u{E22}\u{E48}\u{E2D}\u{E22}\u{E17}\u{E28}\u{E19}\u{E34}\u{E22}\u{E21} 6 \u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07})",
        ]
      ),
      "cctpDeposit": Action(
        title: "\u{E1D}\u{E32}\u{E01} USDC \u{E08}\u{E32}\u{E01} Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "\u{E1C}\u{E39}\u{E49}\u{E23}\u{E31}\u{E1A}\u{E1A}\u{E19} Hyperliquid",
          "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19} (USDC \u{E2B}\u{E19}\u{E48}\u{E27}\u{E22}\u{E22}\u{E48}\u{E2D}\u{E22}\u{E17}\u{E28}\u{E19}\u{E34}\u{E22}\u{E21} 6 \u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07})",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "\u{E2D}\u{E19}\u{E38}\u{E21}\u{E31}\u{E15}\u{E34} USDC \u{E40}\u{E1E}\u{E37}\u{E48}\u{E2D}\u{E1D}\u{E32}\u{E01}\u{E40}\u{E02}\u{E49}\u{E32} HyperCore",
        fieldLabels: [
          "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19}\u{E17}\u{E35}\u{E48}\u{E2D}\u{E19}\u{E38}\u{E21}\u{E31}\u{E15}\u{E34} (USDC \u{E2B}\u{E19}\u{E48}\u{E27}\u{E22}\u{E22}\u{E48}\u{E2D}\u{E22}\u{E17}\u{E28}\u{E19}\u{E34}\u{E22}\u{E21} 6 \u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07})",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "\u{E1D}\u{E32}\u{E01} USDC \u{E08}\u{E32}\u{E01} HyperEVM \u{E40}\u{E02}\u{E49}\u{E32} HyperCore",
        fieldLabels: [
          "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19} (USDC \u{E2B}\u{E19}\u{E48}\u{E27}\u{E22}\u{E22}\u{E48}\u{E2D}\u{E22}\u{E17}\u{E28}\u{E19}\u{E34}\u{E22}\u{E21} 6 \u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07})",
          "destinationDex": "dex \u{E1B}\u{E25}\u{E32}\u{E22}\u{E17}\u{E32}\u{E07} (\u{E25}\u{E33}\u{E14}\u{E31}\u{E1A})",
        ]
      ),
      "hypeToCore": Action(
        title: "\u{E22}\u{E49}\u{E32}\u{E22} HYPE \u{E08}\u{E32}\u{E01} HyperEVM \u{E44}\u{E1B}\u{E22}\u{E31}\u{E07} HyperCore",
        fieldLabels: [
          "amount": "\u{E08}\u{E33}\u{E19}\u{E27}\u{E19} (HYPE \u{E40}\u{E1B}\u{E47}\u{E19} wei \u{E17}\u{E28}\u{E19}\u{E34}\u{E22}\u{E21} 18 \u{E15}\u{E33}\u{E41}\u{E2B}\u{E19}\u{E48}\u{E07})",
        ]
      ),
      "siglaLogin": Action(
        title: "\u{E40}\u{E02}\u{E49}\u{E32}\u{E2A}\u{E39}\u{E48}\u{E23}\u{E30}\u{E1A}\u{E1A} Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let viVN = NativeSigningStrings(
    title: "Xem l\u{1EA1}i y\u{EA}u c\u{1EA7}u k\u{FD}",
    step: "B\u{1B0}\u{1EDB}c",
    confirm: "X\u{E1}c nh\u{1EAD}n v\u{E0} k\u{FD}",
    cancel: "H\u{1EE7}y",
    presenceReason: "X\u{E1}c minh danh t\u{ED}nh \u{111}\u{1EC3} k\u{FD}",
    chainId: "Chain ID",
    agentLocal: "Agent giao d\u{1ECB}ch tr\u{EA}n thi\u{1EBF}t b\u{1ECB} n\u{E0}y",
    agentExternal: "Thi\u{1EBF}t b\u{1ECB} b\u{EA}n ngo\u{E0}i",
    agentExternalWarning: "Thao t\u{E1}c n\u{E0}y cho ph\u{E9}p m\u{1ED9}t thi\u{1EBF}t b\u{1ECB} kh\u{E1}c giao d\u{1ECB}ch thay b\u{1EA1}n. Ch\u{1EC9} ti\u{1EBF}p t\u{1EE5}c n\u{1EBF}u b\u{1EA1}n \u{111}ang \u{1EE7}y quy\u{1EC1}n cho thi\u{1EBF}t b\u{1ECB} do b\u{1EA1}n ki\u{1EC3}m so\u{E1}t.",
    ownHyperEvmDestination: "\u{110}\u{1ECB}a ch\u{1EC9} HyperEVM c\u{1EE7}a ch\u{ED}nh b\u{1EA1}n",
    linkStakingRequest: "T\u{E0}i kho\u{1EA3}n n\u{E0}y y\u{EA}u c\u{1EA7}u tr\u{1EDF} th\u{E0}nh t\u{E0}i kho\u{1EA3}n giao d\u{1ECB}ch c\u{1EE7}a t\u{E0}i kho\u{1EA3}n staking b\u{EA}n d\u{1B0}\u{1EDB}i.",
    linkStakingFinalize: "T\u{E0}i kho\u{1EA3}n staking n\u{E0}y x\u{E1}c nh\u{1EAD}n t\u{E0}i kho\u{1EA3}n b\u{EA}n d\u{1B0}\u{1EDB}i l\u{E0} t\u{E0}i kho\u{1EA3}n giao d\u{1ECB}ch c\u{1EE7}a m\u{EC}nh.",
    linkStakingWarning: "Li\u{EA}n k\u{1EBF}t staking l\u{E0} v\u{129}nh vi\u{1EC5}n v\u{E0} kh\u{F4}ng th\u{1EC3} h\u{1EE7}y.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "\u{1EE6}y quy\u{1EC1}n",
    undelegate: "H\u{1EE7}y \u{1EE7}y quy\u{1EC1}n",
    abstractionUnifiedAccount: "T\u{E0}i kho\u{1EA3}n h\u{1EE3}p nh\u{1EA5}t",
    abstractionPortfolioMargin: "K\u{FD} qu\u{1EF9} danh m\u{1EE5}c",
    abstractionDisabled: "Th\u{1EE7} c\u{F4}ng",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Kh\u{F4}ng c\u{F3} (t\u{E0}i kho\u{1EA3}n ch\u{ED}nh)",
    pairingTitle: "\u{110}\u{103}ng nh\u{1EAD}p Sigla tr\u{EA}n m\u{E1}y t\u{ED}nh?",
    pairingConfirm: "\u{110}\u{103}ng nh\u{1EAD}p",
    pairingReportedByComputer: "Do m\u{E1}y t\u{ED}nh b\u{E1}o c\u{E1}o",
    pairingUnknownComputer: "M\u{E1}y t\u{ED}nh kh\u{F4}ng x\u{E1}c \u{111}\u{1ECB}nh",
    pairingUnknownLocation: "V\u{1ECB} tr\u{ED} kh\u{F4}ng x\u{E1}c \u{111}\u{1ECB}nh",
    pairingSameNetwork: "C\u{F9}ng m\u{1EA1}ng v\u{1EDB}i \u{111}i\u{1EC7}n tho\u{1EA1}i n\u{E0}y",
    pairingDifferentNetwork: "Kh\u{E1}c m\u{1EA1}ng",
    pairingCheckComputer: "H\u{E3}y ch\u{1EAF}c ch\u{1EAF}n m\u{E1}y t\u{ED}nh n\u{E0}y \u{111}ang \u{1EDF} tr\u{1B0}\u{1EDB}c m\u{1EB7}t b\u{1EA1}n.",
    pairingLogsInAs: "\u{110}\u{103}ng nh\u{1EAD}p v\u{1EDB}i t\u{E0}i kho\u{1EA3}n",
    pairingLogsOut: "\u{110}\u{103}ng xu\u{1EA5}t",
    pairingLimitReached: "T\u{E0}i kho\u{1EA3}n n\u{E0}y \u{111}\u{E3} \u{111}\u{1EA1}t gi\u{1EDB}i h\u{1EA1}n s\u{1ED1} m\u{E1}y t\u{ED}nh",
    pairingScopeTrade: "Giao d\u{1ECB}ch tr\u{EA}n m\u{E1}y t\u{ED}nh n\u{E0}y",
    pairingScopeUnfunded: "\u{110}\u{103}ng nh\u{1EAD}p ngay \u{B7} b\u{1EAD}t giao d\u{1ECB}ch sau khi n\u{1EA1}p ti\u{1EC1}n",
    pairingScopeNoFunds: "Kh\u{F4}ng th\u{1EC3} r\u{FA}t ho\u{1EB7}c chuy\u{1EC3}n ti\u{1EC1}n",
    pairingScopeDuration: "30 ng\u{E0}y \u{B7} \u{111}\u{103}ng xu\u{1EA5}t b\u{1EA5}t c\u{1EE9} l\u{FA}c n\u{E0}o trong Thi\u{1EBF}t b\u{1ECB}",
    pairingDetails: "Chi ti\u{1EBF}t ch\u{1EEF} k\u{FD}",
    botTitle: "Cho ph\u{E9}p Sigla Bot giao d\u{1ECB}ch thay b\u{1EA1}n?",
    botRevokeTitle: "T\u{1EAF}t giao d\u{1ECB}ch c\u{1EE7}a Sigla Bot?",
    botConfirm: "Cho ph\u{E9}p",
    botRevokeConfirm: "T\u{1EAF}t",
    botScopeTrade: "\u{110}\u{1EB7}t v\u{E0} qu\u{1EA3}n l\u{FD} l\u{1EC7}nh thay b\u{1EA1}n",
    botScopeNoFunds: "Kh\u{F4}ng th\u{1EC3} r\u{FA}t ho\u{1EB7}c chuy\u{1EC3}n ti\u{1EC1}n",
    botScopeValidUntil: "Hi\u{1EC7}u l\u{1EF1}c \u{111}\u{1EBF}n",
    botRevokeScope: "Sigla Bot s\u{1EBD} kh\u{F4}ng th\u{1EC3} giao d\u{1ECB}ch thay b\u{1EA1}n n\u{1EEF}a",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "X\u{F3}a kh\u{F3}a giao d\u{1ECB}ch n\u{E0}y?",
    agentRemovalAddress: "Kh\u{F4}ng ai \u{2014} x\u{F3}a kh\u{F3}a n\u{E0}y",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "H\u{1EBF}t h\u{1EA1}n sau",
    intentSignInTitle: "\u{110}\u{103}ng nh\u{1EAD}p Sigla?",
    intentSignInCta: "\u{110}\u{103}ng nh\u{1EAD}p",
    intentCreateAccountAndSignInTitle: "Th\u{EA}m t\u{E0}i kho\u{1EA3}n v\u{E0} \u{111}\u{103}ng nh\u{1EAD}p Sigla?",
    intentCreateAccountAndSignInCta: "Th\u{EA}m v\u{E0} \u{111}\u{103}ng nh\u{1EAD}p",
    intentEnableTradingTitle: "B\u{1EAD}t giao d\u{1ECB}ch tr\u{EA}n thi\u{1EBF}t b\u{1ECB} n\u{E0}y?",
    intentEnableTradingCta: "B\u{1EAD}t",
    intentAuthorizeDeviceAgentTitle: "Cho ph\u{E9}p thi\u{1EBF}t b\u{1ECB} kh\u{E1}c giao d\u{1ECB}ch thay b\u{1EA1}n?",
    intentAuthorizeDeviceAgentCta: "\u{1EE6}y quy\u{1EC1}n",
    intentApproveBuilderFeeTitle: "Ch\u{1EA5}p thu\u{1EAD}n ph\u{ED} giao d\u{1ECB}ch c\u{1EE7}a Sigla?",
    intentApproveBuilderFeeCta: "Ch\u{1EA5}p thu\u{1EAD}n",
    intentWithdrawUsdcTitle: "R\u{FA}t USDC?",
    intentWithdrawUsdcCta: "R\u{FA}t",
    intentWithdrawUsdcCctpTitle: "R\u{FA}t USDC v\u{1EC1} Arbitrum?",
    intentWithdrawUsdcCctpCta: "R\u{FA}t",
    intentSendSpotTokenTitle: "G\u{1EED}i token?",
    intentSendSpotTokenCta: "G\u{1EED}i",
    intentSendAssetTitle: "G\u{1EED}i t\u{E0}i s\u{1EA3}n?",
    intentSendAssetCta: "G\u{1EED}i",
    intentTransferToOwnHyperEvmTitle: "Chuy\u{1EC3}n ti\u{1EC1}n sang \u{111}\u{1ECB}a ch\u{1EC9} HyperEVM c\u{1EE7}a b\u{1EA1}n?",
    intentTransferToOwnHyperEvmCta: "Chuy\u{1EC3}n",
    intentTransferBetweenPerpsAndSpotTitle: "Chuy\u{1EC3}n USDC gi\u{1EEF}a Perps v\u{E0} Spot?",
    intentTransferBetweenPerpsAndSpotCta: "Chuy\u{1EC3}n",
    intentStakingDepositTitle: "Stake HYPE?",
    intentStakingDepositCta: "Stake",
    intentStakingWithdrawTitle: "H\u{1EE7}y stake HYPE?",
    intentStakingWithdrawCta: "H\u{1EE7}y stake",
    intentDelegateTitle: "\u{1EE6}y quy\u{1EC1}n HYPE?",
    intentDelegateCta: "\u{1EE6}y quy\u{1EC1}n",
    intentUndelegateTitle: "H\u{1EE7}y \u{1EE7}y quy\u{1EC1}n HYPE?",
    intentUndelegateCta: "H\u{1EE7}y \u{1EE7}y quy\u{1EC1}n",
    intentLinkStakingAccountTitle: "Li\u{EA}n k\u{1EBF}t t\u{E0}i kho\u{1EA3}n staking?",
    intentLinkStakingAccountCta: "Li\u{EA}n k\u{1EBF}t",
    intentChangeAccountModeTitle: "\u{110}\u{1ED5}i ch\u{1EBF} \u{111}\u{1ED9} t\u{E0}i kho\u{1EA3}n?",
    intentChangeAccountModeCta: "\u{110}\u{1ED5}i",
    intentDepositUsdcTitle: "N\u{1EA1}p USDC?",
    intentDepositUsdcCta: "N\u{1EA1}p",
    intentApproveUsdcForCoreDepositTitle: "Cho ph\u{E9}p n\u{1EA1}p USDC v\u{E0}o HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Cho ph\u{E9}p",
    intentDepositUsdcToCoreTitle: "N\u{1EA1}p USDC v\u{E0}o HyperCore?",
    intentDepositUsdcToCoreCta: "N\u{1EA1}p",
    intentMoveHypeToCoreTitle: "Chuy\u{1EC3}n HYPE sang HyperCore?",
    intentMoveHypeToCoreCta: "Chuy\u{1EC3}n",
    intentRemoveAgentCta: "X\u{F3}a",
    scopeSignInNoTrade: "Kh\u{F4}ng th\u{1EC3} giao d\u{1ECB}ch ho\u{1EB7}c chuy\u{1EC3}n ti\u{1EC1}n",
    scopeCreateAccountNoPermissions: "Kh\u{F4}ng y\u{EA}u c\u{1EA7}u quy\u{1EC1}n giao d\u{1ECB}ch ho\u{1EB7}c chuy\u{1EC3}n ti\u{1EC1}n",
    scopeNoFunds: "Kh\u{F4}ng th\u{1EC3} r\u{FA}t ho\u{1EB7}c chuy\u{1EC3}n ti\u{1EC1}n",
    scopeDuration30Days: "C\u{F3} hi\u{1EC7}u l\u{1EF1}c 30 ng\u{E0}y",
    scopeDuration180Days: "C\u{F3} hi\u{1EC7}u l\u{1EF1}c 180 ng\u{E0}y",
    scopeEnableTradingTrade: "\u{110}\u{1EB7}t v\u{E0} qu\u{1EA3}n l\u{FD} l\u{1EC7}nh tr\u{EA}n thi\u{1EBF}t b\u{1ECB} n\u{E0}y",
    scopeDeviceTrade: "\u{110}\u{1EB7}t v\u{E0} qu\u{1EA3}n l\u{FD} l\u{1EC7}nh t\u{1EEB} thi\u{1EBF}t b\u{1ECB} \u{111}\u{F3}",
    scopeRemoveAgent: "Kh\u{F3}a \u{111}\u{F3} s\u{1EBD} kh\u{F4}ng th\u{1EC3} giao d\u{1ECB}ch thay b\u{1EA1}n n\u{1EEF}a",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validator",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "\u{110}\u{1ECB}a ch\u{1EC9} ng\u{1B0}\u{1EDD}i nh\u{1EAD}n",
    destinationAgent: "\u{110}\u{1ECB}a ch\u{1EC9} agent",
    destinationValidator: "\u{110}\u{1ECB}a ch\u{1EC9} validator",
    destinationAccount: "T\u{E0}i kho\u{1EA3}n \u{111}\u{E3} li\u{EA}n k\u{1EBF}t",
    batchSignatures: "Ch\u{1EEF} k\u{FD}",
    batchOneFaceId: "M\u{1ED9}t l\u{1EA7}n Face ID cho t\u{1EA5}t c\u{1EA3}",
    warningWithdrawTitle: "Kh\u{F4}ng th\u{1EC3} ho\u{E0}n t\u{E1}c l\u{1EC7}nh r\u{FA}t",
    warningWithdrawBody: "N\u{1EBF}u \u{111}\u{1ECB}a ch\u{1EC9} sai, ti\u{1EC1}n s\u{1EBD} b\u{1ECB} m\u{1EA5}t.",
    warningTransferTitle: "Kh\u{F4}ng th\u{1EC3} ho\u{E0}n t\u{E1}c giao d\u{1ECB}ch chuy\u{1EC3}n",
    warningTransferBody: "Hyperliquid kh\u{F4}ng th\u{1EC3} \u{111}\u{1EA3}o ng\u{1B0}\u{1EE3}c kho\u{1EA3}n chuy\u{1EC3}n \u{111}\u{1EBF}n sai t\u{E0}i kho\u{1EA3}n.",
    warningGrantExternalTitle: "Ch\u{1EC9} d\u{E0}nh cho thi\u{1EBF}t b\u{1ECB} do b\u{1EA1}n ki\u{1EC3}m so\u{E1}t",
    warningGrantExternalBody: "Ai gi\u{1EEF} kh\u{F3}a n\u{E0}y \u{111}\u{1EC1}u c\u{F3} th\u{1EC3} giao d\u{1ECB}ch tr\u{EA}n t\u{E0}i kho\u{1EA3}n c\u{1EE7}a b\u{1EA1}n v\u{E0} m\u{1EA5}t ti\u{1EC1}n khi giao d\u{1ECB}ch.",
    warningLinkStakingTitle: "V\u{129}nh vi\u{1EC5}n",
    fieldLabels: [
      "hyperliquidChain": "M\u{1EA1}ng Hyperliquid",
      "agentAddress": "\u{110}\u{1ECB}a ch\u{1EC9} agent",
      "agentName": "T\u{EA}n agent",
      "nonce": "Nonce",
      "time": "Nonce (d\u{1EA5}u th\u{1EDD}i gian)",
      "maxFeeRate": "M\u{1EE9}c ph\u{ED} builder t\u{1ED1}i \u{111}a",
      "builder": "\u{110}\u{1ECB}a ch\u{1EC9} builder",
      "destination": "Ng\u{1B0}\u{1EDD}i nh\u{1EAD}n",
      "token": "Token",
      "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng",
      "toPerp": "Chi\u{1EC1}u",
      "sourceDex": "T\u{1EEB}",
      "destinationDex": "\u{110}\u{1EBF}n",
      "fromSubAccount": "T\u{1EEB} t\u{E0}i kho\u{1EA3}n ph\u{1EE5}",
      "destinationRecipient": "Ng\u{1B0}\u{1EDD}i nh\u{1EAD}n",
      "addressEncoding": "M\u{E3} h\u{F3}a \u{111}\u{1ECB}a ch\u{1EC9}",
      "destinationChainId": "CCTP domain \u{111}\u{ED}ch",
      "gasLimit": "Gi\u{1EDB}i h\u{1EA1}n gas",
      "data": "D\u{1EEF} li\u{1EC7}u l\u{1EC7}nh g\u{1ECD}i",
      "wei": "S\u{1ED1} l\u{1B0}\u{1EE3}ng (HYPE, \u{111}\u{1A1}n v\u{1ECB} c\u{1A1} s\u{1EDF} 8 ch\u{1EEF} s\u{1ED1} th\u{1EAD}p ph\u{E2}n)",
      "validator": "Validator",
      "isUndelegate": "Thao t\u{E1}c",
      "user": "T\u{E0}i kho\u{1EA3}n",
      "isFinalize": "B\u{1B0}\u{1EDB}c li\u{EA}n k\u{1EBF}t",
      "abstraction": "Ch\u{1EBF} \u{111}\u{1ED9} t\u{E0}i kho\u{1EA3}n",
      "to": "H\u{1EE3}p \u{111}\u{1ED3}ng",
      "chainId": "Chain ID",
      "recipient": "Ng\u{1B0}\u{1EDD}i nh\u{1EAD}n",
      "spender": "B\u{EA}n \u{111}\u{1B0}\u{1EE3}c c\u{1EA5}p quy\u{1EC1}n",
      "maxFeePerGas": "Ph\u{ED} t\u{1ED1}i \u{111}a m\u{1ED7}i gas (wei)",
      "maxPriorityFeePerGas": "Ph\u{ED} \u{1B0}u ti\u{EA}n t\u{1ED1}i \u{111}a m\u{1ED7}i gas (wei)",
      "maxGasCost": "Ph\u{ED} m\u{1EA1}ng t\u{1ED1}i \u{111}a (wei)",
      "maxFee": "Ph\u{ED} c\u{1EA7}u n\u{1ED1}i t\u{1ED1}i \u{111}a (USDC, \u{111}\u{1A1}n v\u{1ECB} c\u{1A1} s\u{1EDF} 6 ch\u{1EEF} s\u{1ED1} th\u{1EAD}p ph\u{E2}n)",
      "siweDomain": "D\u{1ECB}ch v\u{1EE5}",
      "siweAddress": "T\u{E0}i kho\u{1EA3}n k\u{FD}",
      "siweStatement": "Tuy\u{EA}n b\u{1ED1}",
      "siweUri": "\u{110}\u{1ECB}a ch\u{1EC9} \u{111}\u{103}ng nh\u{1EAD}p",
      "siweVersion": "Phi\u{EA}n b\u{1EA3}n th\u{F4}ng \u{111}i\u{1EC7}p",
      "siweIssuedAt": "Ph\u{E1}t h\u{E0}nh l\u{FA}c (UTC)",
      "siweExpirationTime": "H\u{1EBF}t h\u{1EA1}n l\u{FA}c (UTC)",
      "siweRequestId": "M\u{E3} y\u{EA}u c\u{1EA7}u",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "C\u{1EA5}p quy\u{1EC1}n cho agent giao d\u{1ECB}ch",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Ch\u{1EA5}p thu\u{1EAD}n ph\u{ED} builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "G\u{1EED}i token spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "R\u{FA}t USDC v\u{1EC1} Arbitrum",
        fieldLabels: [
          "destination": "Ng\u{1B0}\u{1EDD}i nh\u{1EAD}n tr\u{EA}n Arbitrum",
          "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Chuy\u{1EC3}n USDC gi\u{1EEF}a Perps v\u{E0} Spot",
        fieldLabels: [
          "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Chuy\u{1EC3}n t\u{E0}i s\u{1EA3}n",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "G\u{1EED}i USDC sang Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Chuy\u{1EC3}n HYPE v\u{E0}o staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Chuy\u{1EC3}n HYPE ra kh\u{1ECF}i staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "\u{1EE6}y quy\u{1EC1}n ho\u{1EB7}c h\u{1EE7}y \u{1EE7}y quy\u{1EC1}n HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Li\u{EA}n k\u{1EBF}t t\u{E0}i kho\u{1EA3}n staking",
        fieldLabels: [
          "user": "T\u{E0}i kho\u{1EA3}n li\u{EA}n k\u{1EBF}t",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "\u{110}\u{1ED5}i ch\u{1EBF} \u{111}\u{1ED9} t\u{E0}i kho\u{1EA3}n",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "N\u{1EA1}p USDC t\u{1EEB} Arbitrum",
        fieldLabels: [
          "token": "H\u{1EE3}p \u{111}\u{1ED3}ng USDC",
          "recipient": "C\u{1EA7}u n\u{1ED1}i Hyperliquid",
          "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng (USDC, \u{111}\u{1A1}n v\u{1ECB} c\u{1A1} s\u{1EDF} 6 ch\u{1EEF} s\u{1ED1} th\u{1EAD}p ph\u{E2}n)",
        ]
      ),
      "cctpDeposit": Action(
        title: "N\u{1EA1}p USDC t\u{1EEB} Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Ng\u{1B0}\u{1EDD}i nh\u{1EAD}n tr\u{EA}n Hyperliquid",
          "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng (USDC, \u{111}\u{1A1}n v\u{1ECB} c\u{1A1} s\u{1EDF} 6 ch\u{1EEF} s\u{1ED1} th\u{1EAD}p ph\u{E2}n)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Ch\u{1EA5}p thu\u{1EAD}n USDC \u{111}\u{1EC3} n\u{1EA1}p v\u{E0}o HyperCore",
        fieldLabels: [
          "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng ch\u{1EA5}p thu\u{1EAD}n (USDC, \u{111}\u{1A1}n v\u{1ECB} c\u{1A1} s\u{1EDF} 6 ch\u{1EEF} s\u{1ED1} th\u{1EAD}p ph\u{E2}n)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "N\u{1EA1}p USDC t\u{1EEB} HyperEVM v\u{E0}o HyperCore",
        fieldLabels: [
          "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng (USDC, \u{111}\u{1A1}n v\u{1ECB} c\u{1A1} s\u{1EDF} 6 ch\u{1EEF} s\u{1ED1} th\u{1EAD}p ph\u{E2}n)",
          "destinationDex": "Dex \u{111}\u{ED}ch (ch\u{1EC9} s\u{1ED1})",
        ]
      ),
      "hypeToCore": Action(
        title: "Chuy\u{1EC3}n HYPE t\u{1EEB} HyperEVM sang HyperCore",
        fieldLabels: [
          "amount": "S\u{1ED1} l\u{1B0}\u{1EE3}ng (HYPE, wei 18 ch\u{1EEF} s\u{1ED1} th\u{1EAD}p ph\u{E2}n)",
        ]
      ),
      "siglaLogin": Action(
        title: "\u{110}\u{103}ng nh\u{1EAD}p Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let msMY = NativeSigningStrings(
    title: "Semak permintaan tandatangan",
    step: "Langkah",
    confirm: "Sahkan dan tandatangan",
    cancel: "Batal",
    presenceReason: "Sahkan identiti anda untuk menandatangan",
    chainId: "ID rantaian",
    agentLocal: "Ejen dagangan pada peranti ini",
    agentExternal: "Peranti luaran",
    agentExternalWarning: "Ini membenarkan peranti lain berdagang bagi pihak anda. Teruskan hanya jika anda sedang membenarkan peranti yang anda kawal.",
    ownHyperEvmDestination: "Alamat HyperEVM anda sendiri",
    linkStakingRequest: "Akaun ini memohon untuk menjadi akaun dagangan bagi akaun staking di bawah.",
    linkStakingFinalize: "Akaun staking ini mengesahkan akaun di bawah sebagai akaun dagangannya.",
    linkStakingWarning: "Pautan staking adalah kekal dan tidak boleh dibatalkan.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "Wakilkan",
    undelegate: "Batal wakil",
    abstractionUnifiedAccount: "Akaun Bersepadu",
    abstractionPortfolioMargin: "Margin Portfolio",
    abstractionDisabled: "Manual",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Tiada (akaun utama)",
    pairingTitle: "Log masuk ke Sigla pada komputer?",
    pairingConfirm: "Log masuk",
    pairingReportedByComputer: "Dilaporkan oleh komputer",
    pairingUnknownComputer: "Komputer tidak diketahui",
    pairingUnknownLocation: "Lokasi tidak diketahui",
    pairingSameNetwork: "Rangkaian sama dengan telefon ini",
    pairingDifferentNetwork: "Rangkaian berbeza",
    pairingCheckComputer: "Pastikan komputer ini berada di hadapan anda.",
    pairingLogsInAs: "Log masuk sebagai",
    pairingLogsOut: "Log keluar",
    pairingLimitReached: "Had komputer akaun ini telah dicapai",
    pairingScopeTrade: "Berdagang pada komputer ini",
    pairingScopeUnfunded: "Log masuk sekarang \u{B7} hidupkan dagangan selepas deposit",
    pairingScopeNoFunds: "Tidak boleh mengeluarkan atau memindahkan dana",
    pairingScopeDuration: "30 hari \u{B7} log keluar bila-bila masa dalam Peranti",
    pairingDetails: "Butiran tandatangan",
    botTitle: "Benarkan Sigla Bot berdagang untuk anda?",
    botRevokeTitle: "Matikan dagangan Sigla Bot?",
    botConfirm: "Benarkan",
    botRevokeConfirm: "Matikan",
    botScopeTrade: "Membuat dan mengurus pesanan untuk anda",
    botScopeNoFunds: "Tidak boleh mengeluarkan atau memindahkan dana",
    botScopeValidUntil: "Sah sehingga",
    botRevokeScope: "Sigla Bot tidak lagi boleh berdagang untuk anda",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Alih keluar kunci dagangan ini?",
    agentRemovalAddress: "Tiada sesiapa \u{2014} mengalih keluar kunci ini",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Tamat dalam",
    intentSignInTitle: "Log masuk ke Sigla?",
    intentSignInCta: "Log masuk",
    intentCreateAccountAndSignInTitle: "Tambah akaun dan log masuk ke Sigla?",
    intentCreateAccountAndSignInCta: "Tambah dan log masuk",
    intentEnableTradingTitle: "Hidupkan dagangan pada peranti ini?",
    intentEnableTradingCta: "Hidupkan",
    intentAuthorizeDeviceAgentTitle: "Benarkan peranti lain berdagang untuk anda?",
    intentAuthorizeDeviceAgentCta: "Benarkan",
    intentApproveBuilderFeeTitle: "Luluskan yuran dagangan Sigla?",
    intentApproveBuilderFeeCta: "Luluskan",
    intentWithdrawUsdcTitle: "Keluarkan USDC?",
    intentWithdrawUsdcCta: "Keluarkan",
    intentWithdrawUsdcCctpTitle: "Keluarkan USDC ke Arbitrum?",
    intentWithdrawUsdcCctpCta: "Keluarkan",
    intentSendSpotTokenTitle: "Hantar token?",
    intentSendSpotTokenCta: "Hantar",
    intentSendAssetTitle: "Hantar aset?",
    intentSendAssetCta: "Hantar",
    intentTransferToOwnHyperEvmTitle: "Alihkan dana ke alamat HyperEVM anda?",
    intentTransferToOwnHyperEvmCta: "Pindah",
    intentTransferBetweenPerpsAndSpotTitle: "Pindahkan USDC antara Perps dan Spot?",
    intentTransferBetweenPerpsAndSpotCta: "Pindah",
    intentStakingDepositTitle: "Stake HYPE?",
    intentStakingDepositCta: "Stake",
    intentStakingWithdrawTitle: "Nyahstake HYPE?",
    intentStakingWithdrawCta: "Nyahstake",
    intentDelegateTitle: "Wakilkan HYPE?",
    intentDelegateCta: "Wakilkan",
    intentUndelegateTitle: "Batalkan wakilan HYPE?",
    intentUndelegateCta: "Batal wakilan",
    intentLinkStakingAccountTitle: "Pautkan akaun staking?",
    intentLinkStakingAccountCta: "Pautkan",
    intentChangeAccountModeTitle: "Tukar mod akaun?",
    intentChangeAccountModeCta: "Tukar",
    intentDepositUsdcTitle: "Deposit USDC?",
    intentDepositUsdcCta: "Deposit",
    intentApproveUsdcForCoreDepositTitle: "Benarkan deposit USDC ke HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Benarkan",
    intentDepositUsdcToCoreTitle: "Deposit USDC ke HyperCore?",
    intentDepositUsdcToCoreCta: "Deposit",
    intentMoveHypeToCoreTitle: "Alihkan HYPE ke HyperCore?",
    intentMoveHypeToCoreCta: "Alih",
    intentRemoveAgentCta: "Alih keluar",
    scopeSignInNoTrade: "Tidak boleh berdagang atau memindahkan dana",
    scopeCreateAccountNoPermissions: "Tidak meminta kebenaran dagangan atau pemindahan",
    scopeNoFunds: "Tidak boleh mengeluarkan atau memindahkan dana",
    scopeDuration30Days: "Sah selama 30 hari",
    scopeDuration180Days: "Sah selama 180 hari",
    scopeEnableTradingTrade: "Buat dan urus pesanan pada peranti ini",
    scopeDeviceTrade: "Buat dan urus pesanan daripada peranti itu",
    scopeRemoveAgent: "Kunci itu tidak lagi boleh berdagang untuk anda",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validator",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Alamat penerima",
    destinationAgent: "Alamat ejen",
    destinationValidator: "Alamat validator",
    destinationAccount: "Akaun terpaut",
    batchSignatures: "Tandatangan",
    batchOneFaceId: "Satu Face ID untuk semua",
    warningWithdrawTitle: "Pengeluaran tidak boleh dibatalkan",
    warningWithdrawBody: "Jika alamat salah, dana akan hilang.",
    warningTransferTitle: "Pindahan tidak boleh dibatalkan",
    warningTransferBody: "Hyperliquid tidak boleh membalikkan pindahan ke akaun yang salah.",
    warningGrantExternalTitle: "Hanya untuk peranti yang anda kawal",
    warningGrantExternalBody: "Sesiapa yang memegang kunci ini boleh berdagang menggunakan akaun anda dan kehilangan dana melalui perdagangan.",
    warningLinkStakingTitle: "Kekal",
    fieldLabels: [
      "hyperliquidChain": "Rangkaian Hyperliquid",
      "agentAddress": "Alamat ejen",
      "agentName": "Nama ejen",
      "nonce": "Nonce",
      "time": "Nonce (cap masa)",
      "maxFeeRate": "Kadar yuran builder maksimum",
      "builder": "Alamat builder",
      "destination": "Penerima",
      "token": "Token",
      "amount": "Jumlah",
      "toPerp": "Arah",
      "sourceDex": "Dari",
      "destinationDex": "Ke",
      "fromSubAccount": "Dari subakaun",
      "destinationRecipient": "Penerima",
      "addressEncoding": "Pengekodan alamat",
      "destinationChainId": "Domain CCTP destinasi",
      "gasLimit": "Had gas",
      "data": "Data panggilan",
      "wei": "Jumlah (HYPE, unit asas 8 tempat perpuluhan)",
      "validator": "Pengesah",
      "isUndelegate": "Operasi",
      "user": "Akaun",
      "isFinalize": "Langkah pautan",
      "abstraction": "Mod akaun",
      "to": "Kontrak",
      "chainId": "ID rantaian",
      "recipient": "Penerima",
      "spender": "Pihak yang dibenarkan",
      "maxFeePerGas": "Yuran maksimum setiap gas (wei)",
      "maxPriorityFeePerGas": "Yuran keutamaan maksimum setiap gas (wei)",
      "maxGasCost": "Yuran rangkaian maksimum (wei)",
      "maxFee": "Yuran jambatan maksimum (USDC, unit asas 6 tempat perpuluhan)",
      "siweDomain": "Perkhidmatan",
      "siweAddress": "Akaun penandatangan",
      "siweStatement": "Kenyataan",
      "siweUri": "Titik akhir log masuk",
      "siweVersion": "Versi mesej",
      "siweIssuedAt": "Dikeluarkan pada (UTC)",
      "siweExpirationTime": "Tamat tempoh pada (UTC)",
      "siweRequestId": "ID permintaan",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Benarkan ejen dagangan",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Luluskan yuran builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Hantar token spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Keluarkan USDC ke Arbitrum",
        fieldLabels: [
          "destination": "Penerima di Arbitrum",
          "amount": "Jumlah (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Pindahkan USDC antara Perps dan Spot",
        fieldLabels: [
          "amount": "Jumlah (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Pindahkan aset",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Hantar USDC ke Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Pindahkan HYPE ke staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Keluarkan HYPE dari staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "Wakilkan atau batal wakil HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Pautkan akaun staking",
        fieldLabels: [
          "user": "Akaun dipautkan",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Tukar mod akaun",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Deposit USDC dari Arbitrum",
        fieldLabels: [
          "token": "Kontrak USDC",
          "recipient": "Jambatan Hyperliquid",
          "amount": "Jumlah (USDC, unit asas 6 tempat perpuluhan)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Deposit USDC dari Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Penerima di Hyperliquid",
          "amount": "Jumlah (USDC, unit asas 6 tempat perpuluhan)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Luluskan USDC untuk deposit ke HyperCore",
        fieldLabels: [
          "amount": "Jumlah diluluskan (USDC, unit asas 6 tempat perpuluhan)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "Deposit USDC dari HyperEVM ke HyperCore",
        fieldLabels: [
          "amount": "Jumlah (USDC, unit asas 6 tempat perpuluhan)",
          "destinationDex": "Dex destinasi (indeks)",
        ]
      ),
      "hypeToCore": Action(
        title: "Pindahkan HYPE dari HyperEVM ke HyperCore",
        fieldLabels: [
          "amount": "Jumlah (HYPE, wei 18 tempat perpuluhan)",
        ]
      ),
      "siglaLogin": Action(
        title: "Log masuk ke Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let idID = NativeSigningStrings(
    title: "Tinjau permintaan tanda tangan",
    step: "Langkah",
    confirm: "Konfirmasi dan tanda tangani",
    cancel: "Batal",
    presenceReason: "Verifikasi identitas Anda untuk menandatangani",
    chainId: "ID chain",
    agentLocal: "Agen trading di perangkat ini",
    agentExternal: "Perangkat eksternal",
    agentExternalWarning: "Ini mengizinkan perangkat lain melakukan trading atas nama Anda. Lanjutkan hanya jika Anda sedang mengotorisasi perangkat yang Anda kendalikan.",
    ownHyperEvmDestination: "Alamat HyperEVM Anda sendiri",
    linkStakingRequest: "Akun ini meminta untuk menjadi akun trading dari akun staking di bawah.",
    linkStakingFinalize: "Akun staking ini mengonfirmasi akun di bawah sebagai akun tradingnya.",
    linkStakingWarning: "Tautan staking bersifat permanen dan tidak dapat dibatalkan.",
    toPerpTrue: "Spot \u{2192} Perps",
    toPerpFalse: "Perps \u{2192} Spot",
    delegate: "Delegasikan",
    undelegate: "Batalkan delegasi",
    abstractionUnifiedAccount: "Akun Terpadu",
    abstractionPortfolioMargin: "Margin Portofolio",
    abstractionDisabled: "Manual",
    dexPerps: "Perps",
    dexSpot: "Spot",
    noSubAccount: "Tidak ada (akun utama)",
    pairingTitle: "Masuk ke Sigla di komputer?",
    pairingConfirm: "Masuk",
    pairingReportedByComputer: "Dilaporkan oleh komputer",
    pairingUnknownComputer: "Komputer tidak dikenal",
    pairingUnknownLocation: "Lokasi tidak dikenal",
    pairingSameNetwork: "Jaringan sama dengan ponsel ini",
    pairingDifferentNetwork: "Jaringan berbeda",
    pairingCheckComputer: "Pastikan komputer ini ada di depan Anda.",
    pairingLogsInAs: "Masuk sebagai",
    pairingLogsOut: "Mengeluarkan",
    pairingLimitReached: "Batas komputer akun ini sudah tercapai",
    pairingScopeTrade: "Trading di komputer ini",
    pairingScopeUnfunded: "Masuk sekarang \u{B7} aktifkan trading setelah deposit",
    pairingScopeNoFunds: "Tidak bisa menarik atau mentransfer dana",
    pairingScopeDuration: "30 hari \u{B7} keluar kapan saja di Perangkat",
    pairingDetails: "Detail tanda tangan",
    botTitle: "Izinkan Sigla Bot trading untuk Anda?",
    botRevokeTitle: "Matikan trading Sigla Bot?",
    botConfirm: "Izinkan",
    botRevokeConfirm: "Matikan",
    botScopeTrade: "Memasang dan mengelola order untuk Anda",
    botScopeNoFunds: "Tidak bisa menarik atau mentransfer dana",
    botScopeValidUntil: "Berlaku hingga",
    botRevokeScope: "Sigla Bot tidak bisa lagi trading untuk Anda",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "Hapus kunci trading ini?",
    agentRemovalAddress: "Tidak ada \u{2014} menghapus kunci ini",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "Kedaluwarsa dalam",
    intentSignInTitle: "Masuk ke Sigla?",
    intentSignInCta: "Masuk",
    intentCreateAccountAndSignInTitle: "Tambahkan akun dan masuk ke Sigla?",
    intentCreateAccountAndSignInCta: "Tambahkan dan masuk",
    intentEnableTradingTitle: "Aktifkan trading di perangkat ini?",
    intentEnableTradingCta: "Aktifkan",
    intentAuthorizeDeviceAgentTitle: "Izinkan perangkat lain trading untuk Anda?",
    intentAuthorizeDeviceAgentCta: "Otorisasi",
    intentApproveBuilderFeeTitle: "Setujui biaya trading Sigla?",
    intentApproveBuilderFeeCta: "Setujui",
    intentWithdrawUsdcTitle: "Tarik USDC?",
    intentWithdrawUsdcCta: "Tarik",
    intentWithdrawUsdcCctpTitle: "Tarik USDC ke Arbitrum?",
    intentWithdrawUsdcCctpCta: "Tarik",
    intentSendSpotTokenTitle: "Kirim token?",
    intentSendSpotTokenCta: "Kirim",
    intentSendAssetTitle: "Kirim aset?",
    intentSendAssetCta: "Kirim",
    intentTransferToOwnHyperEvmTitle: "Pindahkan dana ke alamat HyperEVM Anda?",
    intentTransferToOwnHyperEvmCta: "Transfer",
    intentTransferBetweenPerpsAndSpotTitle: "Transfer USDC antara Perps dan Spot?",
    intentTransferBetweenPerpsAndSpotCta: "Transfer",
    intentStakingDepositTitle: "Stake HYPE?",
    intentStakingDepositCta: "Stake",
    intentStakingWithdrawTitle: "Unstake HYPE?",
    intentStakingWithdrawCta: "Unstake",
    intentDelegateTitle: "Delegasikan HYPE?",
    intentDelegateCta: "Delegasikan",
    intentUndelegateTitle: "Batalkan delegasi HYPE?",
    intentUndelegateCta: "Batalkan delegasi",
    intentLinkStakingAccountTitle: "Tautkan akun staking?",
    intentLinkStakingAccountCta: "Tautkan",
    intentChangeAccountModeTitle: "Ubah mode akun?",
    intentChangeAccountModeCta: "Ubah",
    intentDepositUsdcTitle: "Deposit USDC?",
    intentDepositUsdcCta: "Deposit",
    intentApproveUsdcForCoreDepositTitle: "Izinkan deposit USDC ke HyperCore?",
    intentApproveUsdcForCoreDepositCta: "Izinkan",
    intentDepositUsdcToCoreTitle: "Deposit USDC ke HyperCore?",
    intentDepositUsdcToCoreCta: "Deposit",
    intentMoveHypeToCoreTitle: "Pindahkan HYPE ke HyperCore?",
    intentMoveHypeToCoreCta: "Pindahkan",
    intentRemoveAgentCta: "Hapus",
    scopeSignInNoTrade: "Tidak bisa trading atau memindahkan dana",
    scopeCreateAccountNoPermissions: "Tidak meminta izin trading atau transfer",
    scopeNoFunds: "Tidak bisa menarik atau mentransfer dana",
    scopeDuration30Days: "Berlaku 30 hari",
    scopeDuration180Days: "Berlaku 180 hari",
    scopeEnableTradingTrade: "Memasang dan mengelola order di perangkat ini",
    scopeDeviceTrade: "Memasang dan mengelola order dari perangkat itu",
    scopeRemoveAgent: "Kunci itu tidak bisa lagi trading untuk Anda",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "Perps",
    flowSpot: "Spot",
    flowStaking: "Staking",
    flowValidator: "Validator",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "Alamat penerima",
    destinationAgent: "Alamat agen",
    destinationValidator: "Alamat validator",
    destinationAccount: "Akun tertaut",
    batchSignatures: "Tanda tangan",
    batchOneFaceId: "Satu Face ID untuk semua",
    warningWithdrawTitle: "Penarikan tidak dapat dibatalkan",
    warningWithdrawBody: "Jika alamat salah, dana akan hilang.",
    warningTransferTitle: "Transfer tidak dapat dibatalkan",
    warningTransferBody: "Hyperliquid tidak dapat membatalkan transfer ke akun yang salah.",
    warningGrantExternalTitle: "Hanya untuk perangkat yang Anda kendalikan",
    warningGrantExternalBody: "Siapa pun yang memegang kunci ini dapat melakukan trading di akun Anda dan kehilangan dana melalui trading.",
    warningLinkStakingTitle: "Permanen",
    fieldLabels: [
      "hyperliquidChain": "Jaringan Hyperliquid",
      "agentAddress": "Alamat agen",
      "agentName": "Nama agen",
      "nonce": "Nonce",
      "time": "Nonce (stempel waktu)",
      "maxFeeRate": "Tarif biaya builder maksimum",
      "builder": "Alamat builder",
      "destination": "Penerima",
      "token": "Token",
      "amount": "Jumlah",
      "toPerp": "Arah",
      "sourceDex": "Dari",
      "destinationDex": "Ke",
      "fromSubAccount": "Dari subakun",
      "destinationRecipient": "Penerima",
      "addressEncoding": "Encoding alamat",
      "destinationChainId": "Domain CCTP tujuan",
      "gasLimit": "Batas gas",
      "data": "Data panggilan",
      "wei": "Jumlah (HYPE, unit dasar 8 desimal)",
      "validator": "Validator",
      "isUndelegate": "Operasi",
      "user": "Akun",
      "isFinalize": "Langkah tautan",
      "abstraction": "Mode akun",
      "to": "Kontrak",
      "chainId": "ID chain",
      "recipient": "Penerima",
      "spender": "Pihak yang diizinkan",
      "maxFeePerGas": "Biaya maksimum per gas (wei)",
      "maxPriorityFeePerGas": "Biaya prioritas maksimum per gas (wei)",
      "maxGasCost": "Biaya jaringan maksimum (wei)",
      "maxFee": "Biaya bridge maksimum (USDC, unit dasar 6 desimal)",
      "siweDomain": "Layanan",
      "siweAddress": "Akun penanda tangan",
      "siweStatement": "Pernyataan",
      "siweUri": "Endpoint masuk",
      "siweVersion": "Versi pesan",
      "siweIssuedAt": "Diterbitkan (UTC)",
      "siweExpirationTime": "Kedaluwarsa (UTC)",
      "siweRequestId": "ID permintaan",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "Otorisasi agen trading",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "Setujui biaya builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "Kirim token spot",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "Tarik USDC ke Arbitrum",
        fieldLabels: [
          "destination": "Penerima di Arbitrum",
          "amount": "Jumlah (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "Transfer USDC antara Perps dan Spot",
        fieldLabels: [
          "amount": "Jumlah (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "Transfer aset",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "Kirim USDC ke Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "Pindahkan HYPE ke staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "Keluarkan HYPE dari staking",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "Delegasikan atau batalkan delegasi HYPE",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "Tautkan akun staking",
        fieldLabels: [
          "user": "Akun tertaut",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "Ubah mode akun",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "Deposit USDC dari Arbitrum",
        fieldLabels: [
          "token": "Kontrak USDC",
          "recipient": "Bridge Hyperliquid",
          "amount": "Jumlah (USDC, unit dasar 6 desimal)",
        ]
      ),
      "cctpDeposit": Action(
        title: "Deposit USDC dari Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "Penerima di Hyperliquid",
          "amount": "Jumlah (USDC, unit dasar 6 desimal)",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "Setujui USDC untuk deposit ke HyperCore",
        fieldLabels: [
          "amount": "Jumlah disetujui (USDC, unit dasar 6 desimal)",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "Deposit USDC dari HyperEVM ke HyperCore",
        fieldLabels: [
          "amount": "Jumlah (USDC, unit dasar 6 desimal)",
          "destinationDex": "Dex tujuan (indeks)",
        ]
      ),
      "hypeToCore": Action(
        title: "Pindahkan HYPE dari HyperEVM ke HyperCore",
        fieldLabels: [
          "amount": "Jumlah (HYPE, wei 18 desimal)",
        ]
      ),
      "siglaLogin": Action(
        title: "Masuk ke Sigla",
        fieldLabels: [:]
      ),
    ]
  )

  static let ruRU = NativeSigningStrings(
    title: "\u{41F}\u{440}\u{43E}\u{432}\u{435}\u{440}\u{44C}\u{442}\u{435} \u{437}\u{430}\u{43F}\u{440}\u{43E}\u{441} \u{43D}\u{430} \u{43F}\u{43E}\u{434}\u{43F}\u{438}\u{441}\u{44C}",
    step: "\u{428}\u{430}\u{433}",
    confirm: "\u{41F}\u{43E}\u{434}\u{442}\u{432}\u{435}\u{440}\u{434}\u{438}\u{442}\u{44C} \u{438} \u{43F}\u{43E}\u{434}\u{43F}\u{438}\u{441}\u{430}\u{442}\u{44C}",
    cancel: "\u{41E}\u{442}\u{43C}\u{435}\u{43D}\u{430}",
    presenceReason: "\u{41F}\u{43E}\u{434}\u{442}\u{432}\u{435}\u{440}\u{434}\u{438}\u{442}\u{435} \u{43B}\u{438}\u{447}\u{43D}\u{43E}\u{441}\u{442}\u{44C}, \u{447}\u{442}\u{43E}\u{431}\u{44B} \u{43F}\u{43E}\u{434}\u{43F}\u{438}\u{441}\u{430}\u{442}\u{44C}",
    chainId: "ID \u{441}\u{435}\u{442}\u{438}",
    agentLocal: "\u{422}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{44B}\u{439} \u{430}\u{433}\u{435}\u{43D}\u{442} \u{43D}\u{430} \u{44D}\u{442}\u{43E}\u{43C} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{435}",
    agentExternal: "\u{412}\u{43D}\u{435}\u{448}\u{43D}\u{435}\u{435} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{43E}",
    agentExternalWarning: "\u{42D}\u{442}\u{43E} \u{43F}\u{43E}\u{437}\u{432}\u{43E}\u{43B}\u{438}\u{442} \u{434}\u{440}\u{443}\u{433}\u{43E}\u{43C}\u{443} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{443} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{43E}\u{442} \u{432}\u{430}\u{448}\u{435}\u{433}\u{43E} \u{438}\u{43C}\u{435}\u{43D}\u{438}. \u{41F}\u{440}\u{43E}\u{434}\u{43E}\u{43B}\u{436}\u{430}\u{439}\u{442}\u{435}, \u{442}\u{43E}\u{43B}\u{44C}\u{43A}\u{43E} \u{435}\u{441}\u{43B}\u{438} \u{430}\u{432}\u{442}\u{43E}\u{440}\u{438}\u{437}\u{443}\u{435}\u{442}\u{435} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{43E}, \u{43A}\u{43E}\u{442}\u{43E}\u{440}\u{44B}\u{43C} \u{443}\u{43F}\u{440}\u{430}\u{432}\u{43B}\u{44F}\u{435}\u{442}\u{435}.",
    ownHyperEvmDestination: "\u{412}\u{430}\u{448} \u{441}\u{43E}\u{431}\u{441}\u{442}\u{432}\u{435}\u{43D}\u{43D}\u{44B}\u{439} \u{430}\u{434}\u{440}\u{435}\u{441} HyperEVM",
    linkStakingRequest: "\u{42D}\u{442}\u{43E}\u{442} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442} \u{437}\u{430}\u{43F}\u{440}\u{430}\u{448}\u{438}\u{432}\u{430}\u{435}\u{442} \u{441}\u{442}\u{430}\u{442}\u{443}\u{441} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43E}\u{433}\u{43E} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{430} \u{434}\u{43B}\u{44F} \u{443}\u{43A}\u{430}\u{437}\u{430}\u{43D}\u{43D}\u{43E}\u{433}\u{43E} \u{43D}\u{438}\u{436}\u{435} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}-\u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{430}.",
    linkStakingFinalize: "\u{42D}\u{442}\u{43E}\u{442} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}-\u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442} \u{43F}\u{43E}\u{434}\u{442}\u{432}\u{435}\u{440}\u{436}\u{434}\u{430}\u{435}\u{442} \u{443}\u{43A}\u{430}\u{437}\u{430}\u{43D}\u{43D}\u{44B}\u{439} \u{43D}\u{438}\u{436}\u{435} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442} \u{43A}\u{430}\u{43A} \u{441}\u{432}\u{43E}\u{439} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{44B}\u{439} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}.",
    linkStakingWarning: "\u{41F}\u{440}\u{438}\u{432}\u{44F}\u{437}\u{43A}\u{430} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}\u{430} \u{431}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{430} \u{438} \u{43D}\u{435} \u{43C}\u{43E}\u{436}\u{435}\u{442} \u{431}\u{44B}\u{442}\u{44C} \u{43E}\u{442}\u{43C}\u{435}\u{43D}\u{435}\u{43D}\u{430}.",
    toPerpTrue: "\u{421}\u{43F}\u{43E}\u{442} \u{2192} \u{411}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{44B}\u{435} \u{43A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442}\u{44B}",
    toPerpFalse: "\u{411}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{44B}\u{435} \u{43A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442}\u{44B} \u{2192} \u{421}\u{43F}\u{43E}\u{442}",
    delegate: "\u{414}\u{435}\u{43B}\u{435}\u{433}\u{438}\u{440}\u{43E}\u{432}\u{430}\u{442}\u{44C}",
    undelegate: "\u{41E}\u{442}\u{43E}\u{437}\u{432}\u{430}\u{442}\u{44C} \u{434}\u{435}\u{43B}\u{435}\u{433}\u{438}\u{440}\u{43E}\u{432}\u{430}\u{43D}\u{438}\u{435}",
    abstractionUnifiedAccount: "\u{415}\u{434}\u{438}\u{43D}\u{44B}\u{439} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}",
    abstractionPortfolioMargin: "\u{41F}\u{43E}\u{440}\u{442}\u{444}\u{435}\u{43B}\u{44C}\u{43D}\u{430}\u{44F} \u{43C}\u{430}\u{440}\u{436}\u{430}",
    abstractionDisabled: "\u{420}\u{443}\u{447}\u{43D}\u{43E}\u{439}",
    dexPerps: "\u{411}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{44B}\u{435} \u{43A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442}\u{44B}",
    dexSpot: "\u{421}\u{43F}\u{43E}\u{442}",
    noSubAccount: "\u{41D}\u{435}\u{442} (\u{43E}\u{441}\u{43D}\u{43E}\u{432}\u{43D}\u{43E}\u{439} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442})",
    pairingTitle: "\u{412}\u{43E}\u{439}\u{442}\u{438} \u{432} Sigla \u{43D}\u{430} \u{43A}\u{43E}\u{43C}\u{43F}\u{44C}\u{44E}\u{442}\u{435}\u{440}\u{435}?",
    pairingConfirm: "\u{412}\u{43E}\u{439}\u{442}\u{438}",
    pairingReportedByComputer: "\u{421}\u{43E}\u{43E}\u{431}\u{449}\u{435}\u{43D}\u{43E} \u{43A}\u{43E}\u{43C}\u{43F}\u{44C}\u{44E}\u{442}\u{435}\u{440}\u{43E}\u{43C}",
    pairingUnknownComputer: "\u{41D}\u{435}\u{438}\u{437}\u{432}\u{435}\u{441}\u{442}\u{43D}\u{44B}\u{439} \u{43A}\u{43E}\u{43C}\u{43F}\u{44C}\u{44E}\u{442}\u{435}\u{440}",
    pairingUnknownLocation: "\u{41D}\u{435}\u{438}\u{437}\u{432}\u{435}\u{441}\u{442}\u{43D}\u{43E}\u{435} \u{43C}\u{435}\u{441}\u{442}\u{43E}\u{43F}\u{43E}\u{43B}\u{43E}\u{436}\u{435}\u{43D}\u{438}\u{435}",
    pairingSameNetwork: "\u{422}\u{430} \u{436}\u{435} \u{441}\u{435}\u{442}\u{44C}, \u{447}\u{442}\u{43E} \u{438} \u{443} \u{44D}\u{442}\u{43E}\u{433}\u{43E} \u{442}\u{435}\u{43B}\u{435}\u{444}\u{43E}\u{43D}\u{430}",
    pairingDifferentNetwork: "\u{414}\u{440}\u{443}\u{433}\u{430}\u{44F} \u{441}\u{435}\u{442}\u{44C}",
    pairingCheckComputer: "\u{423}\u{431}\u{435}\u{434}\u{438}\u{442}\u{435}\u{441}\u{44C}, \u{447}\u{442}\u{43E} \u{44D}\u{442}\u{43E}\u{442} \u{43A}\u{43E}\u{43C}\u{43F}\u{44C}\u{44E}\u{442}\u{435}\u{440} \u{43F}\u{435}\u{440}\u{435}\u{434} \u{432}\u{430}\u{43C}\u{438}.",
    pairingLogsInAs: "\u{412}\u{445}\u{43E}\u{434} \u{432} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}",
    pairingLogsOut: "\u{412}\u{44B}\u{445}\u{43E}\u{434} \u{43D}\u{430}",
    pairingLimitReached: "\u{414}\u{43E}\u{441}\u{442}\u{438}\u{433}\u{43D}\u{443}\u{442} \u{43B}\u{438}\u{43C}\u{438}\u{442} \u{43A}\u{43E}\u{43C}\u{43F}\u{44C}\u{44E}\u{442}\u{435}\u{440}\u{43E}\u{432} \u{434}\u{43B}\u{44F} \u{44D}\u{442}\u{43E}\u{433}\u{43E} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{430}",
    pairingScopeTrade: "\u{422}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43B}\u{44F} \u{43D}\u{430} \u{44D}\u{442}\u{43E}\u{43C} \u{43A}\u{43E}\u{43C}\u{43F}\u{44C}\u{44E}\u{442}\u{435}\u{440}\u{435}",
    pairingScopeUnfunded: "\u{412}\u{43E}\u{439}\u{434}\u{438}\u{442}\u{435} \u{441}\u{435}\u{439}\u{447}\u{430}\u{441} \u{B7} \u{432}\u{43A}\u{43B}\u{44E}\u{447}\u{438}\u{442}\u{435} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43B}\u{44E} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{43F}\u{43E}\u{43F}\u{43E}\u{43B}\u{43D}\u{435}\u{43D}\u{438}\u{44F}",
    pairingScopeNoFunds: "\u{41D}\u{435}\u{43B}\u{44C}\u{437}\u{44F} \u{432}\u{44B}\u{432}\u{43E}\u{434}\u{438}\u{442}\u{44C} \u{438}\u{43B}\u{438} \u{43F}\u{435}\u{440}\u{435}\u{432}\u{43E}\u{434}\u{438}\u{442}\u{44C} \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432}\u{430}",
    pairingScopeDuration: "30 \u{434}\u{43D}\u{435}\u{439} \u{B7} \u{432}\u{44B}\u{439}\u{442}\u{438} \u{43C}\u{43E}\u{436}\u{43D}\u{43E} \u{432} \u{43B}\u{44E}\u{431}\u{43E}\u{439} \u{43C}\u{43E}\u{43C}\u{435}\u{43D}\u{442} \u{432} \u{440}\u{430}\u{437}\u{434}\u{435}\u{43B}\u{435} \u{AB}\u{423}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{430}\u{BB}",
    pairingDetails: "\u{414}\u{435}\u{442}\u{430}\u{43B}\u{438} \u{43F}\u{43E}\u{434}\u{43F}\u{438}\u{441}\u{438}",
    botTitle: "\u{420}\u{430}\u{437}\u{440}\u{435}\u{448}\u{438}\u{442}\u{44C} Sigla Bot \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{437}\u{430} \u{432}\u{430}\u{441}?",
    botRevokeTitle: "\u{41E}\u{442}\u{43A}\u{43B}\u{44E}\u{447}\u{438}\u{442}\u{44C} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43B}\u{44E} Sigla Bot?",
    botConfirm: "\u{420}\u{430}\u{437}\u{440}\u{435}\u{448}\u{438}\u{442}\u{44C}",
    botRevokeConfirm: "\u{41E}\u{442}\u{43A}\u{43B}\u{44E}\u{447}\u{438}\u{442}\u{44C}",
    botScopeTrade: "\u{420}\u{430}\u{437}\u{43C}\u{435}\u{449}\u{430}\u{442}\u{44C} \u{438} \u{443}\u{43F}\u{440}\u{430}\u{432}\u{43B}\u{44F}\u{442}\u{44C} \u{43E}\u{440}\u{434}\u{435}\u{440}\u{430}\u{43C}\u{438} \u{437}\u{430} \u{432}\u{430}\u{441}",
    botScopeNoFunds: "\u{41D}\u{435} \u{43C}\u{43E}\u{436}\u{435}\u{442} \u{432}\u{44B}\u{432}\u{43E}\u{434}\u{438}\u{442}\u{44C} \u{438}\u{43B}\u{438} \u{43F}\u{435}\u{440}\u{435}\u{432}\u{43E}\u{434}\u{438}\u{442}\u{44C} \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432}\u{430}",
    botScopeValidUntil: "\u{414}\u{435}\u{439}\u{441}\u{442}\u{432}\u{443}\u{435}\u{442} \u{434}\u{43E}",
    botRevokeScope: "Sigla Bot \u{431}\u{43E}\u{43B}\u{44C}\u{448}\u{435} \u{43D}\u{435} \u{441}\u{43C}\u{43E}\u{436}\u{435}\u{442} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{437}\u{430} \u{432}\u{430}\u{441}",
    agentBot: "Sigla Bot",
    agentRemovalTitle: "\u{423}\u{434}\u{430}\u{43B}\u{438}\u{442}\u{44C} \u{44D}\u{442}\u{43E}\u{442} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{44B}\u{439} \u{43A}\u{43B}\u{44E}\u{447}?",
    agentRemovalAddress: "\u{41D}\u{438}\u{43A}\u{442}\u{43E} \u{2014} \u{443}\u{434}\u{430}\u{43B}\u{44F}\u{435}\u{442} \u{44D}\u{442}\u{43E}\u{442} \u{43A}\u{43B}\u{44E}\u{447}",
    vaultName: "Sigla Key Vault",
    requestExpiresIn: "\u{418}\u{441}\u{442}\u{435}\u{43A}\u{430}\u{435}\u{442} \u{447}\u{435}\u{440}\u{435}\u{437}",
    intentSignInTitle: "\u{412}\u{43E}\u{439}\u{442}\u{438} \u{432} Sigla?",
    intentSignInCta: "\u{412}\u{43E}\u{439}\u{442}\u{438}",
    intentCreateAccountAndSignInTitle: "\u{414}\u{43E}\u{431}\u{430}\u{432}\u{438}\u{442}\u{44C} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442} \u{438} \u{432}\u{43E}\u{439}\u{442}\u{438} \u{432} Sigla?",
    intentCreateAccountAndSignInCta: "\u{414}\u{43E}\u{431}\u{430}\u{432}\u{438}\u{442}\u{44C} \u{438} \u{432}\u{43E}\u{439}\u{442}\u{438}",
    intentEnableTradingTitle: "\u{412}\u{43A}\u{43B}\u{44E}\u{447}\u{438}\u{442}\u{44C} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43B}\u{44E} \u{43D}\u{430} \u{44D}\u{442}\u{43E}\u{43C} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{435}?",
    intentEnableTradingCta: "\u{412}\u{43A}\u{43B}\u{44E}\u{447}\u{438}\u{442}\u{44C}",
    intentAuthorizeDeviceAgentTitle: "\u{420}\u{430}\u{437}\u{440}\u{435}\u{448}\u{438}\u{442}\u{44C} \u{434}\u{440}\u{443}\u{433}\u{43E}\u{43C}\u{443} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{443} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{437}\u{430} \u{432}\u{430}\u{441}?",
    intentAuthorizeDeviceAgentCta: "\u{420}\u{430}\u{437}\u{440}\u{435}\u{448}\u{438}\u{442}\u{44C}",
    intentApproveBuilderFeeTitle: "\u{41E}\u{434}\u{43E}\u{431}\u{440}\u{438}\u{442}\u{44C} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{443}\u{44E} \u{43A}\u{43E}\u{43C}\u{438}\u{441}\u{441}\u{438}\u{44E} Sigla?",
    intentApproveBuilderFeeCta: "\u{41E}\u{434}\u{43E}\u{431}\u{440}\u{438}\u{442}\u{44C}",
    intentWithdrawUsdcTitle: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438} USDC?",
    intentWithdrawUsdcCta: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438}",
    intentWithdrawUsdcCctpTitle: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438} USDC \u{432} Arbitrum?",
    intentWithdrawUsdcCctpCta: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438}",
    intentSendSpotTokenTitle: "\u{41E}\u{442}\u{43F}\u{440}\u{430}\u{432}\u{438}\u{442}\u{44C} \u{442}\u{43E}\u{43A}\u{435}\u{43D}?",
    intentSendSpotTokenCta: "\u{41E}\u{442}\u{43F}\u{440}\u{430}\u{432}\u{438}\u{442}\u{44C}",
    intentSendAssetTitle: "\u{41E}\u{442}\u{43F}\u{440}\u{430}\u{432}\u{438}\u{442}\u{44C} \u{430}\u{43A}\u{442}\u{438}\u{432}?",
    intentSendAssetCta: "\u{41E}\u{442}\u{43F}\u{440}\u{430}\u{432}\u{438}\u{442}\u{44C}",
    intentTransferToOwnHyperEvmTitle: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438} \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432}\u{430} \u{43D}\u{430} \u{432}\u{430}\u{448} \u{430}\u{434}\u{440}\u{435}\u{441} HyperEVM?",
    intentTransferToOwnHyperEvmCta: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438}",
    intentTransferBetweenPerpsAndSpotTitle: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438} USDC \u{43C}\u{435}\u{436}\u{434}\u{443} \u{411}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{44B}\u{43C}\u{438} \u{43A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442}\u{430}\u{43C}\u{438} \u{438} \u{421}\u{43F}\u{43E}\u{442}\u{43E}\u{43C}?",
    intentTransferBetweenPerpsAndSpotCta: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438}",
    intentStakingDepositTitle: "\u{417}\u{430}\u{441}\u{442}\u{435}\u{439}\u{43A}\u{430}\u{442}\u{44C} HYPE?",
    intentStakingDepositCta: "\u{417}\u{430}\u{441}\u{442}\u{435}\u{439}\u{43A}\u{430}\u{442}\u{44C}",
    intentStakingWithdrawTitle: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438} HYPE \u{438}\u{437} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}\u{430}?",
    intentStakingWithdrawCta: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438}",
    intentDelegateTitle: "\u{414}\u{435}\u{43B}\u{435}\u{433}\u{438}\u{440}\u{43E}\u{432}\u{430}\u{442}\u{44C} HYPE?",
    intentDelegateCta: "\u{414}\u{435}\u{43B}\u{435}\u{433}\u{438}\u{440}\u{43E}\u{432}\u{430}\u{442}\u{44C}",
    intentUndelegateTitle: "\u{41E}\u{442}\u{43E}\u{437}\u{432}\u{430}\u{442}\u{44C} \u{434}\u{435}\u{43B}\u{435}\u{433}\u{438}\u{440}\u{43E}\u{432}\u{430}\u{43D}\u{438}\u{435} HYPE?",
    intentUndelegateCta: "\u{41E}\u{442}\u{43E}\u{437}\u{432}\u{430}\u{442}\u{44C}",
    intentLinkStakingAccountTitle: "\u{41F}\u{440}\u{438}\u{432}\u{44F}\u{437}\u{430}\u{442}\u{44C} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}-\u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}?",
    intentLinkStakingAccountCta: "\u{41F}\u{440}\u{438}\u{432}\u{44F}\u{437}\u{430}\u{442}\u{44C}",
    intentChangeAccountModeTitle: "\u{418}\u{437}\u{43C}\u{435}\u{43D}\u{438}\u{442}\u{44C} \u{440}\u{435}\u{436}\u{438}\u{43C} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{430}?",
    intentChangeAccountModeCta: "\u{418}\u{437}\u{43C}\u{435}\u{43D}\u{438}\u{442}\u{44C}",
    intentDepositUsdcTitle: "\u{412}\u{43D}\u{435}\u{441}\u{442}\u{438} USDC?",
    intentDepositUsdcCta: "\u{412}\u{43D}\u{435}\u{441}\u{442}\u{438}",
    intentApproveUsdcForCoreDepositTitle: "\u{420}\u{430}\u{437}\u{440}\u{435}\u{448}\u{438}\u{442}\u{44C} \u{434}\u{435}\u{43F}\u{43E}\u{437}\u{438}\u{442} USDC \u{432} HyperCore?",
    intentApproveUsdcForCoreDepositCta: "\u{420}\u{430}\u{437}\u{440}\u{435}\u{448}\u{438}\u{442}\u{44C}",
    intentDepositUsdcToCoreTitle: "\u{412}\u{43D}\u{435}\u{441}\u{442}\u{438} USDC \u{432} HyperCore?",
    intentDepositUsdcToCoreCta: "\u{412}\u{43D}\u{435}\u{441}\u{442}\u{438}",
    intentMoveHypeToCoreTitle: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438} HYPE \u{432} HyperCore?",
    intentMoveHypeToCoreCta: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438}",
    intentRemoveAgentCta: "\u{423}\u{434}\u{430}\u{43B}\u{438}\u{442}\u{44C}",
    scopeSignInNoTrade: "\u{41D}\u{435}\u{43B}\u{44C}\u{437}\u{44F} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{438}\u{43B}\u{438} \u{43F}\u{435}\u{440}\u{435}\u{43C}\u{435}\u{449}\u{430}\u{442}\u{44C} \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432}\u{430}",
    scopeCreateAccountNoPermissions: "\u{41D}\u{435} \u{437}\u{430}\u{43F}\u{440}\u{430}\u{448}\u{438}\u{432}\u{430}\u{435}\u{442} \u{43F}\u{440}\u{430}\u{432} \u{43D}\u{430} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43B}\u{44E} \u{438}\u{43B}\u{438} \u{43F}\u{435}\u{440}\u{435}\u{432}\u{43E}\u{434}\u{44B}",
    scopeNoFunds: "\u{41D}\u{435}\u{43B}\u{44C}\u{437}\u{44F} \u{432}\u{44B}\u{432}\u{43E}\u{434}\u{438}\u{442}\u{44C} \u{438}\u{43B}\u{438} \u{43F}\u{435}\u{440}\u{435}\u{432}\u{43E}\u{434}\u{438}\u{442}\u{44C} \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432}\u{430}",
    scopeDuration30Days: "\u{414}\u{435}\u{439}\u{441}\u{442}\u{432}\u{443}\u{435}\u{442} 30 \u{434}\u{43D}\u{435}\u{439}",
    scopeDuration180Days: "\u{414}\u{435}\u{439}\u{441}\u{442}\u{432}\u{443}\u{435}\u{442} 180 \u{434}\u{43D}\u{435}\u{439}",
    scopeEnableTradingTrade: "\u{421}\u{43E}\u{437}\u{434}\u{430}\u{43D}\u{438}\u{435} \u{437}\u{430}\u{43A}\u{430}\u{437}\u{43E}\u{432} \u{438} \u{443}\u{43F}\u{440}\u{430}\u{432}\u{43B}\u{435}\u{43D}\u{438}\u{435} \u{438}\u{43C}\u{438} \u{43D}\u{430} \u{44D}\u{442}\u{43E}\u{43C} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{435}",
    scopeDeviceTrade: "\u{421}\u{43E}\u{437}\u{434}\u{430}\u{43D}\u{438}\u{435} \u{437}\u{430}\u{43A}\u{430}\u{437}\u{43E}\u{432} \u{438} \u{443}\u{43F}\u{440}\u{430}\u{432}\u{43B}\u{435}\u{43D}\u{438}\u{435} \u{438}\u{43C}\u{438} \u{441} \u{442}\u{43E}\u{433}\u{43E} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{430}",
    scopeRemoveAgent: "\u{42D}\u{442}\u{43E}\u{442} \u{43A}\u{43B}\u{44E}\u{447} \u{431}\u{43E}\u{43B}\u{44C}\u{448}\u{435} \u{43D}\u{435} \u{441}\u{43C}\u{43E}\u{436}\u{435}\u{442} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{437}\u{430} \u{432}\u{430}\u{441}",
    flowHyperliquid: "Hyperliquid",
    flowPerps: "\u{411}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{44B}\u{435} \u{43A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442}\u{44B}",
    flowSpot: "\u{421}\u{43F}\u{43E}\u{442}",
    flowStaking: "\u{421}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}",
    flowValidator: "\u{412}\u{430}\u{43B}\u{438}\u{434}\u{430}\u{442}\u{43E}\u{440}",
    flowArbitrum: "Arbitrum",
    flowHyperEvm: "HyperEVM",
    destinationRecipient: "\u{410}\u{434}\u{440}\u{435}\u{441} \u{43F}\u{43E}\u{43B}\u{443}\u{447}\u{430}\u{442}\u{435}\u{43B}\u{44F}",
    destinationAgent: "\u{410}\u{434}\u{440}\u{435}\u{441} \u{430}\u{433}\u{435}\u{43D}\u{442}\u{430}",
    destinationValidator: "\u{410}\u{434}\u{440}\u{435}\u{441} \u{432}\u{430}\u{43B}\u{438}\u{434}\u{430}\u{442}\u{43E}\u{440}\u{430}",
    destinationAccount: "\u{41F}\u{440}\u{438}\u{432}\u{44F}\u{437}\u{430}\u{43D}\u{43D}\u{44B}\u{439} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}",
    batchSignatures: "\u{41F}\u{43E}\u{434}\u{43F}\u{438}\u{441}\u{438}",
    batchOneFaceId: "\u{41E}\u{434}\u{438}\u{43D} Face ID \u{43D}\u{430} \u{432}\u{441}\u{435}",
    warningWithdrawTitle: "\u{412}\u{44B}\u{432}\u{43E}\u{434} \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432} \u{43D}\u{435}\u{43B}\u{44C}\u{437}\u{44F} \u{43E}\u{442}\u{43C}\u{435}\u{43D}\u{438}\u{442}\u{44C}",
    warningWithdrawBody: "\u{415}\u{441}\u{43B}\u{438} \u{430}\u{434}\u{440}\u{435}\u{441} \u{43D}\u{435}\u{432}\u{435}\u{440}\u{43D}\u{44B}\u{439}, \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432}\u{430} \u{431}\u{443}\u{434}\u{443}\u{442} \u{43F}\u{43E}\u{442}\u{435}\u{440}\u{44F}\u{43D}\u{44B}.",
    warningTransferTitle: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{43E}\u{434}\u{44B} \u{43D}\u{435}\u{43B}\u{44C}\u{437}\u{44F} \u{43E}\u{442}\u{43C}\u{435}\u{43D}\u{438}\u{442}\u{44C}",
    warningTransferBody: "Hyperliquid \u{43D}\u{435} \u{43C}\u{43E}\u{436}\u{435}\u{442} \u{43E}\u{442}\u{43C}\u{435}\u{43D}\u{438}\u{442}\u{44C} \u{43F}\u{435}\u{440}\u{435}\u{432}\u{43E}\u{434} \u{43D}\u{430} \u{43D}\u{435}\u{432}\u{435}\u{440}\u{43D}\u{44B}\u{439} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}.",
    warningGrantExternalTitle: "\u{422}\u{43E}\u{43B}\u{44C}\u{43A}\u{43E} \u{434}\u{43B}\u{44F} \u{443}\u{441}\u{442}\u{440}\u{43E}\u{439}\u{441}\u{442}\u{432}\u{430}, \u{43A}\u{43E}\u{442}\u{43E}\u{440}\u{44B}\u{43C} \u{432}\u{44B} \u{443}\u{43F}\u{440}\u{430}\u{432}\u{43B}\u{44F}\u{435}\u{442}\u{435}",
    warningGrantExternalBody: "\u{41B}\u{44E}\u{431}\u{43E}\u{439}, \u{443} \u{43A}\u{43E}\u{433}\u{43E} \u{435}\u{441}\u{442}\u{44C} \u{44D}\u{442}\u{43E}\u{442} \u{43A}\u{43B}\u{44E}\u{447}, \u{441}\u{43C}\u{43E}\u{436}\u{435}\u{442} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{43D}\u{430} \u{432}\u{430}\u{448}\u{435}\u{43C} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{435} \u{438} \u{43F}\u{43E}\u{442}\u{435}\u{440}\u{44F}\u{442}\u{44C} \u{441}\u{440}\u{435}\u{434}\u{441}\u{442}\u{432}\u{430} \u{43F}\u{440}\u{438} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43B}\u{435}.",
    warningLinkStakingTitle: "\u{411}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{43E}",
    fieldLabels: [
      "hyperliquidChain": "\u{421}\u{435}\u{442}\u{44C} Hyperliquid",
      "agentAddress": "\u{410}\u{434}\u{440}\u{435}\u{441} \u{430}\u{433}\u{435}\u{43D}\u{442}\u{430}",
      "agentName": "\u{418}\u{43C}\u{44F} \u{430}\u{433}\u{435}\u{43D}\u{442}\u{430}",
      "nonce": "Nonce",
      "time": "Nonce (\u{43C}\u{435}\u{442}\u{43A}\u{430} \u{432}\u{440}\u{435}\u{43C}\u{435}\u{43D}\u{438})",
      "maxFeeRate": "\u{41C}\u{430}\u{43A}\u{441}\u{438}\u{43C}\u{430}\u{43B}\u{44C}\u{43D}\u{430}\u{44F} \u{441}\u{442}\u{430}\u{432}\u{43A}\u{430} \u{43A}\u{43E}\u{43C}\u{438}\u{441}\u{441}\u{438}\u{438} builder",
      "builder": "\u{410}\u{434}\u{440}\u{435}\u{441} builder",
      "destination": "\u{41F}\u{43E}\u{43B}\u{443}\u{447}\u{430}\u{442}\u{435}\u{43B}\u{44C}",
      "token": "\u{422}\u{43E}\u{43A}\u{435}\u{43D}",
      "amount": "\u{421}\u{443}\u{43C}\u{43C}\u{430}",
      "toPerp": "\u{41D}\u{430}\u{43F}\u{440}\u{430}\u{432}\u{43B}\u{435}\u{43D}\u{438}\u{435}",
      "sourceDex": "\u{41E}\u{442}\u{43A}\u{443}\u{434}\u{430}",
      "destinationDex": "\u{41A}\u{443}\u{434}\u{430}",
      "fromSubAccount": "\u{418}\u{437} \u{441}\u{443}\u{431}\u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{430}",
      "destinationRecipient": "\u{41F}\u{43E}\u{43B}\u{443}\u{447}\u{430}\u{442}\u{435}\u{43B}\u{44C}",
      "addressEncoding": "\u{41A}\u{43E}\u{434}\u{438}\u{440}\u{43E}\u{432}\u{43A}\u{430} \u{430}\u{434}\u{440}\u{435}\u{441}\u{430}",
      "destinationChainId": "CCTP-\u{434}\u{43E}\u{43C}\u{435}\u{43D} \u{43D}\u{430}\u{437}\u{43D}\u{430}\u{447}\u{435}\u{43D}\u{438}\u{44F}",
      "gasLimit": "\u{41B}\u{438}\u{43C}\u{438}\u{442} \u{433}\u{430}\u{437}\u{430}",
      "data": "\u{414}\u{430}\u{43D}\u{43D}\u{44B}\u{435} \u{432}\u{44B}\u{437}\u{43E}\u{432}\u{430}",
      "wei": "\u{421}\u{443}\u{43C}\u{43C}\u{430} (HYPE, \u{431}\u{430}\u{437}\u{43E}\u{432}\u{44B}\u{435} \u{435}\u{434}\u{438}\u{43D}\u{438}\u{446}\u{44B} \u{441} 8 \u{437}\u{43D}\u{430}\u{43A}\u{430}\u{43C}\u{438} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{437}\u{430}\u{43F}\u{44F}\u{442}\u{43E}\u{439})",
      "validator": "\u{412}\u{430}\u{43B}\u{438}\u{434}\u{430}\u{442}\u{43E}\u{440}",
      "isUndelegate": "\u{41E}\u{43F}\u{435}\u{440}\u{430}\u{446}\u{438}\u{44F}",
      "user": "\u{410}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}",
      "isFinalize": "\u{428}\u{430}\u{433} \u{43F}\u{440}\u{438}\u{432}\u{44F}\u{437}\u{43A}\u{438}",
      "abstraction": "\u{420}\u{435}\u{436}\u{438}\u{43C} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{430}",
      "to": "\u{41A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442}",
      "chainId": "ID \u{441}\u{435}\u{442}\u{438}",
      "recipient": "\u{41F}\u{43E}\u{43B}\u{443}\u{447}\u{430}\u{442}\u{435}\u{43B}\u{44C}",
      "spender": "\u{41F}\u{43E}\u{43B}\u{443}\u{447}\u{430}\u{442}\u{435}\u{43B}\u{44C} \u{440}\u{430}\u{437}\u{440}\u{435}\u{448}\u{435}\u{43D}\u{438}\u{44F}",
      "maxFeePerGas": "\u{41C}\u{430}\u{43A}\u{441}. \u{43A}\u{43E}\u{43C}\u{438}\u{441}\u{441}\u{438}\u{44F} \u{437}\u{430} \u{433}\u{430}\u{437} (wei)",
      "maxPriorityFeePerGas": "\u{41C}\u{430}\u{43A}\u{441}. \u{43F}\u{440}\u{438}\u{43E}\u{440}\u{438}\u{442}\u{435}\u{442}\u{43D}\u{430}\u{44F} \u{43A}\u{43E}\u{43C}\u{438}\u{441}\u{441}\u{438}\u{44F} \u{437}\u{430} \u{433}\u{430}\u{437} (wei)",
      "maxGasCost": "\u{41C}\u{430}\u{43A}\u{441}. \u{441}\u{435}\u{442}\u{435}\u{432}\u{430}\u{44F} \u{43A}\u{43E}\u{43C}\u{438}\u{441}\u{441}\u{438}\u{44F} (wei)",
      "maxFee": "\u{41C}\u{430}\u{43A}\u{441}. \u{43A}\u{43E}\u{43C}\u{438}\u{441}\u{441}\u{438}\u{44F} \u{43C}\u{43E}\u{441}\u{442}\u{430} (USDC, \u{431}\u{430}\u{437}\u{43E}\u{432}\u{44B}\u{435} \u{435}\u{434}\u{438}\u{43D}\u{438}\u{446}\u{44B} \u{441} 6 \u{437}\u{43D}\u{430}\u{43A}\u{430}\u{43C}\u{438} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{437}\u{430}\u{43F}\u{44F}\u{442}\u{43E}\u{439})",
      "siweDomain": "\u{421}\u{435}\u{440}\u{432}\u{438}\u{441}",
      "siweAddress": "\u{41F}\u{43E}\u{434}\u{43F}\u{438}\u{441}\u{44B}\u{432}\u{430}\u{44E}\u{449}\u{438}\u{439} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}",
      "siweStatement": "\u{417}\u{430}\u{44F}\u{432}\u{43B}\u{435}\u{43D}\u{438}\u{435}",
      "siweUri": "\u{410}\u{434}\u{440}\u{435}\u{441} \u{432}\u{445}\u{43E}\u{434}\u{430}",
      "siweVersion": "\u{412}\u{435}\u{440}\u{441}\u{438}\u{44F} \u{441}\u{43E}\u{43E}\u{431}\u{449}\u{435}\u{43D}\u{438}\u{44F}",
      "siweIssuedAt": "\u{412}\u{44B}\u{434}\u{430}\u{43D}\u{43E} (UTC)",
      "siweExpirationTime": "\u{418}\u{441}\u{442}\u{435}\u{43A}\u{430}\u{435}\u{442} (UTC)",
      "siweRequestId": "ID \u{437}\u{430}\u{43F}\u{440}\u{43E}\u{441}\u{430}",
    ],
    actions: [
      "HyperliquidTransaction:ApproveAgent": Action(
        title: "\u{410}\u{432}\u{442}\u{43E}\u{440}\u{438}\u{437}\u{43E}\u{432}\u{430}\u{442}\u{44C} \u{442}\u{43E}\u{440}\u{433}\u{43E}\u{432}\u{43E}\u{433}\u{43E} \u{430}\u{433}\u{435}\u{43D}\u{442}\u{430}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:ApproveBuilderFee": Action(
        title: "\u{41E}\u{434}\u{43E}\u{431}\u{440}\u{438}\u{442}\u{44C} \u{43A}\u{43E}\u{43C}\u{438}\u{441}\u{441}\u{438}\u{44E} builder",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SpotSend": Action(
        title: "\u{41E}\u{442}\u{43F}\u{440}\u{430}\u{432}\u{438}\u{442}\u{44C} \u{441}\u{43F}\u{43E}\u{442}-\u{442}\u{43E}\u{43A}\u{435}\u{43D}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:Withdraw": Action(
        title: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438} USDC \u{432} Arbitrum",
        fieldLabels: [
          "destination": "\u{41F}\u{43E}\u{43B}\u{443}\u{447}\u{430}\u{442}\u{435}\u{43B}\u{44C} \u{432} Arbitrum",
          "amount": "\u{421}\u{443}\u{43C}\u{43C}\u{430} (USDC)",
        ]
      ),
      "HyperliquidTransaction:UsdClassTransfer": Action(
        title: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438} USDC \u{43C}\u{435}\u{436}\u{434}\u{443} \u{431}\u{435}\u{441}\u{441}\u{440}\u{43E}\u{447}\u{43D}\u{44B}\u{43C}\u{438} \u{43A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442}\u{430}\u{43C}\u{438} \u{438} \u{441}\u{43F}\u{43E}\u{442}\u{43E}\u{43C}",
        fieldLabels: [
          "amount": "\u{421}\u{443}\u{43C}\u{43C}\u{430} (USDC)",
        ]
      ),
      "HyperliquidTransaction:SendAsset": Action(
        title: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438} \u{430}\u{43A}\u{442}\u{438}\u{432}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:SendToEvmWithData": Action(
        title: "\u{41E}\u{442}\u{43F}\u{440}\u{430}\u{432}\u{438}\u{442}\u{44C} USDC \u{432} Arbitrum (CCTP)",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CDeposit": Action(
        title: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438} HYPE \u{432} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:CWithdraw": Action(
        title: "\u{412}\u{44B}\u{432}\u{435}\u{441}\u{442}\u{438} HYPE \u{438}\u{437} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}\u{430}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:TokenDelegate": Action(
        title: "\u{414}\u{435}\u{43B}\u{435}\u{433}\u{438}\u{440}\u{43E}\u{432}\u{430}\u{442}\u{44C} HYPE \u{438}\u{43B}\u{438} \u{43E}\u{442}\u{43E}\u{437}\u{432}\u{430}\u{442}\u{44C} \u{434}\u{435}\u{43B}\u{435}\u{433}\u{438}\u{440}\u{43E}\u{432}\u{430}\u{43D}\u{438}\u{435}",
        fieldLabels: [:]
      ),
      "HyperliquidTransaction:LinkStakingUser": Action(
        title: "\u{41F}\u{440}\u{438}\u{432}\u{44F}\u{437}\u{430}\u{442}\u{44C} \u{441}\u{442}\u{435}\u{439}\u{43A}\u{438}\u{43D}\u{433}-\u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}",
        fieldLabels: [
          "user": "\u{41F}\u{440}\u{438}\u{432}\u{44F}\u{437}\u{44B}\u{432}\u{430}\u{435}\u{43C}\u{44B}\u{439} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}",
        ]
      ),
      "HyperliquidTransaction:UserSetAbstraction": Action(
        title: "\u{421}\u{43C}\u{435}\u{43D}\u{438}\u{442}\u{44C} \u{440}\u{435}\u{436}\u{438}\u{43C} \u{430}\u{43A}\u{43A}\u{430}\u{443}\u{43D}\u{442}\u{430}",
        fieldLabels: [:]
      ),
      "usdcBridgeDeposit": Action(
        title: "\u{412}\u{43D}\u{435}\u{441}\u{442}\u{438} USDC \u{438}\u{437} Arbitrum",
        fieldLabels: [
          "token": "\u{41A}\u{43E}\u{43D}\u{442}\u{440}\u{430}\u{43A}\u{442} USDC",
          "recipient": "\u{41C}\u{43E}\u{441}\u{442} Hyperliquid",
          "amount": "\u{421}\u{443}\u{43C}\u{43C}\u{430} (USDC, \u{431}\u{430}\u{437}\u{43E}\u{432}\u{44B}\u{435} \u{435}\u{434}\u{438}\u{43D}\u{438}\u{446}\u{44B} \u{441} 6 \u{437}\u{43D}\u{430}\u{43A}\u{430}\u{43C}\u{438} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{437}\u{430}\u{43F}\u{44F}\u{442}\u{43E}\u{439})",
        ]
      ),
      "cctpDeposit": Action(
        title: "\u{412}\u{43D}\u{435}\u{441}\u{442}\u{438} USDC \u{438}\u{437} Arbitrum (CCTP)",
        fieldLabels: [
          "recipient": "\u{41F}\u{43E}\u{43B}\u{443}\u{447}\u{430}\u{442}\u{435}\u{43B}\u{44C} \u{432} Hyperliquid",
          "amount": "\u{421}\u{443}\u{43C}\u{43C}\u{430} (USDC, \u{431}\u{430}\u{437}\u{43E}\u{432}\u{44B}\u{435} \u{435}\u{434}\u{438}\u{43D}\u{438}\u{446}\u{44B} \u{441} 6 \u{437}\u{43D}\u{430}\u{43A}\u{430}\u{43C}\u{438} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{437}\u{430}\u{43F}\u{44F}\u{442}\u{43E}\u{439})",
        ]
      ),
      "usdcApproveCoreDeposit": Action(
        title: "\u{41E}\u{434}\u{43E}\u{431}\u{440}\u{438}\u{442}\u{44C} USDC \u{434}\u{43B}\u{44F} \u{432}\u{43D}\u{435}\u{441}\u{435}\u{43D}\u{438}\u{44F} \u{432} HyperCore",
        fieldLabels: [
          "amount": "\u{41E}\u{434}\u{43E}\u{431}\u{440}\u{44F}\u{435}\u{43C}\u{430}\u{44F} \u{441}\u{443}\u{43C}\u{43C}\u{430} (USDC, \u{431}\u{430}\u{437}\u{43E}\u{432}\u{44B}\u{435} \u{435}\u{434}\u{438}\u{43D}\u{438}\u{446}\u{44B} \u{441} 6 \u{437}\u{43D}\u{430}\u{43A}\u{430}\u{43C}\u{438} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{437}\u{430}\u{43F}\u{44F}\u{442}\u{43E}\u{439})",
        ]
      ),
      "usdcCoreDeposit": Action(
        title: "\u{412}\u{43D}\u{435}\u{441}\u{442}\u{438} USDC \u{438}\u{437} HyperEVM \u{432} HyperCore",
        fieldLabels: [
          "amount": "\u{421}\u{443}\u{43C}\u{43C}\u{430} (USDC, \u{431}\u{430}\u{437}\u{43E}\u{432}\u{44B}\u{435} \u{435}\u{434}\u{438}\u{43D}\u{438}\u{446}\u{44B} \u{441} 6 \u{437}\u{43D}\u{430}\u{43A}\u{430}\u{43C}\u{438} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{437}\u{430}\u{43F}\u{44F}\u{442}\u{43E}\u{439})",
          "destinationDex": "Dex \u{43D}\u{430}\u{437}\u{43D}\u{430}\u{447}\u{435}\u{43D}\u{438}\u{44F} (\u{438}\u{43D}\u{434}\u{435}\u{43A}\u{441})",
        ]
      ),
      "hypeToCore": Action(
        title: "\u{41F}\u{435}\u{440}\u{435}\u{432}\u{435}\u{441}\u{442}\u{438} HYPE \u{438}\u{437} HyperEVM \u{432} HyperCore",
        fieldLabels: [
          "amount": "\u{421}\u{443}\u{43C}\u{43C}\u{430} (HYPE, wei \u{441} 18 \u{437}\u{43D}\u{430}\u{43A}\u{430}\u{43C}\u{438} \u{43F}\u{43E}\u{441}\u{43B}\u{435} \u{437}\u{430}\u{43F}\u{44F}\u{442}\u{43E}\u{439})",
        ]
      ),
      "siglaLogin": Action(
        title: "\u{412}\u{445}\u{43E}\u{434} \u{432} Sigla",
        fieldLabels: [:]
      ),
    ]
  )
}
