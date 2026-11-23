# fr-FR native financial review

## Review state

- Locale: `fr-FR`
- Source locale: `en-US`
- Catalog snapshot: current working tree based on `4a99994bb8c8f9a0ae7b0bb6c3c52776c30e05d2`
- Web coverage: 1185/1185
- Mobile coverage: 443/443
- Current status: `draft`
- Required reviewer: native French speaker with trading/crypto product experience

Coverage, automated checks and agent review do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Automated checks completed

- ICU syntax, placeholders, rich-text tags and protected product, network and token names
- Locale terminology rules and ambiguous-copy context rules
- SEO copy exhaustiveness
- GNU gettext format validation for both catalogs
- Desktop Web visual review plus 390 px prediction and trade-shell review
- iOS language switching plus markets, portfolio and earn-screen visual review

Visual evidence is stored under `.scratch/localization/fr-FR/`. Representative artifacts are:

- `web/trade-desktop-final.png`
- `web/portfolio-desktop-final.png`
- `web/prediction-desktop-final.png`
- `web/vaults-desktop-final.png`
- `web/trade-mobile-final.png`
- `web/prediction-mobile-final.png`
- `mobile/preferences-french.png`
- `mobile/markets-french-final.png`
- `mobile/portfolio-french-final.png`
- `mobile/earn-french-final.png`

The narrow Web and iOS perpetual shells and localized navigation were checked, but their live bodies remained in a loading state because the local Hyperliquid WebSocket disconnected. Native review must therefore revisit the loaded trade form on both shells; this runtime failure is not counted as translation approval.

## Pre-review corrections

The repository audit corrected deterministic semantic errors before native review:

| English source | Corrected French | Reason |
|---|---|---|
| Order / orders | Ordre / ordres | Use trading instructions, not retail-commerce `commande`. |
| Fill / filled | Exécution / exécuté | Describe exchange execution rather than literal filling. |
| Wallet / master wallet / API wallet | Wallet / wallet principal / wallet API | Keep custody and permission roles distinct. |
| Builder fee / filled notional | Frais de builder / notionnel exécuté | Preserve the actual fee basis and authorization boundary. |
| Buy / Long · Sell / Short | Acheter / Long · Vendre / Short | Preserve both spot and derivatives meanings. |
| Market close | Clôture au marché | Describe a market-price position close, not a market lifecycle event. |
| Margin / mark price / funding | Marge / prix de référence / funding | Use French trading-product conventions rather than generic literal translations. |
| Order book / spread / trigger | Carnet d’ordres / spread / déclencheur | Keep compact trading terminology precise and consistent. |
| Prediction market / outcome / resolution | Marché prédictif / résultat / résolution | Keep prediction-market lifecycle terminology distinct from order actions. |
| Vault / staking / perpetual | Vault / staking / perpétuel | Retain established crypto product terms consistently. |
| Earn | Rendements | Describe the vault and staking product surface, not the literal verb `remporter`. |
| Formal user address | `vous` forms | Match the repository’s professional French style guide consistently. |

Deterministic failures are blocked by `scripts/i18n-target-quality.mjs`, including protected product/network names, rejected French mistranslations and context-sensitive labels.

## Native reviewer checklist

Review against the English source, not another target locale. Use concise professional French and address the user consistently with `vous`.

### Trading and positions

- [ ] Acheter/Vendre and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post-only, Reduce-only, TP/SL, leverage, margin and liquidation terms match French derivatives-product usage.
- [ ] Position-close messages distinguish order submission, execution and completed position reduction.
- [ ] Funding rate/payment wording is not confused with generic corporate financing.
- [ ] Price labels distinguish mark, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Deposit, withdrawal, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Wallet principal, wallet API and builder-fee authorization text states the actual permission and fee basis without weakening it.
- [ ] Risk and failure messages are actionable and do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and vaults

- [ ] Marché prédictif, résultat, résolution and redemption wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status are distinct from perpetual-position terminology.
- [ ] Upstream Gamma titles that fall back to English are recognized as external content, not missing PO translations.

### Product language and layout

- [ ] Tone is concise and professional, with consistent `vous` forms and correct French punctuation spacing.
- [ ] Buttons use natural infinitives; compact labels avoid literal English syntax.
- [ ] Number, punctuation and placeholder placement read naturally.
- [ ] No materially clipped, overlapping or misleading text appears in the supplied Web and iOS evidence.
- [ ] Recheck the loaded iOS perpetual trade form once the local WebSocket path is healthy.

## Sign-off

Complete this only after reviewing both PO catalogs and the representative visual evidence.

- Reviewer name:
- Reviewer role/qualification:
- Reviewed commit:
- Review date (`YYYY-MM-DD`):
- Remaining accepted issues (or `none`):
- Decision: `approved` / `changes-requested`

After an `approved` decision, update `docs/localization/review-status.json` with the reviewer, reviewed commit and date, then advance the status according to `docs/localization/README.md`. Any later English `msgid` change invalidates approval for that message.
