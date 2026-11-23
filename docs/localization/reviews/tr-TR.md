# tr-TR native financial review

## Review state

- Locale: `tr-TR`
- Source locale: `en-US`
- Catalog snapshot: current working tree
- Web coverage: `1185/1185` active messages translated
- Mobile coverage: `444/444` active messages translated
- Current status: `draft`
- Required reviewer: native Turkish speaker with trading/crypto product experience

Coverage, automated checks and agent review do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Terminology baseline

| English source | Turkish | Reason |
|---|---|---|
| Order / orders | Emir / emirler | Exchange instructions, not retail purchases. |
| Fill / filled | Gerçekleşme / gerçekleşti | Exchange execution, not literal filling. |
| Wallet / master wallet / API wallet | Cüzdan / ana cüzdan / API cüzdanı | Keep custody and permission roles distinct. |
| Builder fee / filled notional | Builder ücreti / gerçekleşen işlemin nosyonel değeri | Preserve the fee basis and authorization boundary. |
| Buy / Long · Sell / Short | Al / Long · Sat / Short | Preserve both spot and derivatives meanings. |
| Market close | Piyasa fiyatından kapatma | A market-price position close, not a market lifecycle event. |
| Margin / liquidation / funding | Marj / likidasyon / fonlama | Use Turkish derivatives-product terminology. |
| Mark price / oracle price | Referans fiyat / oracle fiyatı | Keep the two risk and price inputs distinct. |
| Order book / spread / trigger | Emir defteri / spread / tetikleme | Keep trading terminology precise and compact. |
| Prediction market / outcome / resolution | Tahmin piyasası / sonuç / sonuçlandırma | Keep prediction lifecycle terms distinct from order actions. |
| Vault / staking / perpetual | Vault / staking / perpetual | Retain established crypto product terms consistently. |
| Size / shares | Miktar / pay | Preserve the financial unit instead of physical dimensions. |
| Spot / Perps | Spot / Perps | Preserve product-surface names. |

## Automated and visual evidence

- Automated target-locale quality: coverage, ICU syntax, placeholders, rich-text tags, protected terms, terminology expectations and SEO copy passed on `2026-08-13`.
- Web desktop review: Trade, Portfolio, Prediction Markets and Vaults at 1280 px.
- Web narrow review: Trade and Prediction Markets at 390 × 844 px.
- iOS simulator review: Markets, Trade, Earn and Portfolio on iPhone 16 Pro.
- Locale switching: Portuguese → Türkçe persisted across an app restart.
- External-content limitation: Polymarket Gamma can return individual titles, labels or descriptions in English when its Turkish field is unavailable; this is an upstream field-level fallback, not a missing Lingui message.

The visual review removed confirmed machine-translation errors in navigation, order entry, margin, position closing, wallet permissions, deposits, Vaults and prediction-market terminology. It is an engineering QA pass, not native-language approval.

## Native reviewer checklist

Review against the English source, not another target locale. Use concise professional Turkish and reject literal everyday-language wording where Turkish trading products use a stable term.

### Trading and positions

- [ ] Al/Sat and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post-only, Reduce-only, TP/SL, leverage, margin and liquidation terms match Turkish derivatives-product usage.
- [ ] Position-close messages distinguish submission, execution and completed position reduction.
- [ ] Funding wording is not confused with generic corporate financing.
- [ ] Price labels distinguish mark/reference, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Yatırma, çekim, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Ana cüzdan, API cüzdanı and builder-fee authorization text states the actual permission and fee basis.
- [ ] Risk and failure messages do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and vaults

- [ ] Tahmin piyasası, sonuç, sonuçlandırma and itfa wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status remain distinct from perpetual-position terminology.
- [ ] Upstream Gamma titles that fall back to English are recognized as external content, not missing PO translations.

### Product language and layout

- [ ] Tone is concise, professional and consistently Turkish.
- [ ] Buttons use natural imperatives; compact labels avoid literal English syntax.
- [ ] Turkish suffixes around protected product names and placeholders read naturally.
- [ ] Number, punctuation and placeholder placement read naturally.
- [ ] No materially clipped, overlapping or misleading text appears in the supplied Web and iOS evidence.

## Sign-off

- Reviewer name:
- Reviewer role/qualification:
- Reviewed commit:
- Review date (`YYYY-MM-DD`):
- Remaining accepted issues (or `none`):
- Decision: `approved` / `changes-requested`

After an `approved` decision, update `docs/localization/review-status.json` with the reviewer, reviewed commit and date, then advance the status according to `docs/localization/README.md`. Any later English `msgid` change invalidates approval for that message.
