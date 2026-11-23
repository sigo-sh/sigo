# fil-PH native financial review

## Review state

- Locale: `fil-PH`
- Source locale: `en-US`
- Catalog snapshot: current working tree
- Web coverage: `1185/1185` active messages translated
- Mobile coverage: `444/444` active messages translated
- Current status: `draft`
- Required reviewer: native Filipino speaker with trading/crypto product experience

Coverage, automated checks and agent review do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Terminology baseline

| English source | Filipino | Reason |
|---|---|---|
| Order / orders | Order / mga order | `Order` is the established exchange-product term; avoid literal retail or sequence meanings. |
| Fill / filled | Fill / na-fill | Preserve execution semantics and avoid literal “punan”. |
| Wallet / main wallet / API wallet | Wallet / main wallet / API wallet | Keep custody and permission roles distinct. |
| Builder fee / filled notional | Builder fee / filled notional | Preserve the fee basis and authorization boundary. |
| Buy / Long · Sell / Short | Bumili / Long · Magbenta / Short | Preserve both spot and derivatives meanings. |
| Market close | Market close | A market-price position close, not a market lifecycle event. |
| Margin / leverage / liquidation / funding | Margin / leverage / liquidation / funding | Use familiar Philippine crypto and derivatives terminology rather than obscure literal equivalents. |
| Mark price / oracle price | Mark price / oracle price | Keep the two risk and price inputs distinct. |
| Order book / spread / trigger | Order book / spread / trigger | Keep trading terminology precise and compact. |
| Prediction market / outcome / settlement | Prediction market / outcome / settlement | Keep prediction lifecycle terms distinct from order actions. |
| Vault / staking / Perps / Spot | Vault / staking / Perps / Spot | Retain established product-surface terms consistently. |
| Size / shares | Size / share | Preserve the financial unit instead of translating it as a physical dimension. |
| Deposit / withdrawal / transfer | Deposit / withdrawal / transfer | Use recognizable fintech terms with Filipino grammar around actions. |

## Automated and visual evidence

- Automated target-locale quality: coverage, ICU syntax, placeholders, rich-text tags, protected terms, Filipino terminology expectations and SEO copy passed on `2026-08-14`.
- Web desktop review: Trade and Portfolio.
- Web narrow review: Prediction Markets and Vaults at `390 × 844`.
- iOS simulator review: Markets, Trade and Portfolio on iPhone 16 Pro.
- Locale persistence: simulator preference set to `fil-PH` and verified after an App restart.
- External-content limitation: Polymarket Gamma rejects `fil`, so prediction titles, questions, outcomes and descriptions fall back to English. This is upstream content, not a missing Lingui message.

The visual review corrected confirmed translation and layout issues in trading navigation, market data, order entry, portfolio, Vaults and prediction-market terminology. It is an engineering QA pass, not native-language approval.

## Native reviewer checklist

Review against the English source, not another target locale. Use concise professional Filipino with established English fintech and trading terms; reject forced or obscure Tagalog translations.

### Trading and positions

- [ ] Buy/Sell and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post-only, Reduce-only, TP/SL, leverage, margin and liquidation terms match Philippine derivatives-product usage.
- [ ] Position-close messages distinguish submission, execution and completed position reduction.
- [ ] Funding wording is not confused with a generic payment or corporate financing.
- [ ] Price labels distinguish mark, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Deposit, withdrawal, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Main-wallet, API-wallet and builder-fee authorization text states the actual permission and fee basis.
- [ ] Risk and failure messages do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and Vaults

- [ ] Market, outcome, resolution and redemption wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status remain distinct from perpetual-position terminology.
- [ ] English Gamma content is recognized as an upstream fallback because Gamma does not support `fil`.

### Product language and layout

- [ ] Filipino grammar around English trading terms sounds natural to Philippine users.
- [ ] Buttons use concise actions and compact labels avoid forced literal translations.
- [ ] Protected product names and placeholders read naturally within each sentence.
- [ ] Number, punctuation and placeholder placement follow Philippine conventions.
- [ ] No materially clipped, overlapping or misleading text appears in the supplied Web and iOS evidence.

## Sign-off

- Reviewer name:
- Reviewer role/qualification:
- Reviewed commit:
- Review date (`YYYY-MM-DD`):
- Remaining accepted issues (or `none`):
- Decision: `approved` / `changes-requested`

After an `approved` decision, update `docs/localization/review-status.json` with the reviewer, reviewed commit and date, then advance the status according to `docs/localization/README.md`. Any later English `msgid` change invalidates approval for that message.
