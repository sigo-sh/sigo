# pt-PT native financial review

## Review state

- Locale: `pt-PT`
- Source locale: `en-US`
- Catalog snapshot: current working tree
- Web coverage: `1185/1185` active messages translated
- Mobile coverage: `443/443` active messages translated
- Current status: `draft`
- Required reviewer: native European Portuguese speaker with trading/crypto product experience

Coverage, automated checks and agent review do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Completed automated and agent checks

- [x] ICU syntax, placeholders, rich-text tags and protected product, network and token names
- [x] European Portuguese terminology rules and ambiguous-copy context rules
- [x] SEO copy exhaustiveness
- [x] GNU gettext format validation for both catalogs
- [x] Desktop and narrow Web visual review of trade, portfolio, prediction and vault surfaces
- [x] iOS language switching and representative markets, trade, portfolio, earn and preferences review

Visual evidence is stored under `.scratch/localization/pt-PT/web/` and `.scratch/localization/pt-PT/mobile/`. The agent review corrected high-visibility literal translations found in the rendered product, including `Today`, account-health labels and the 24-hour-volume label. This evidence validates catalog integration and layout only; the native-review checklist below remains open.

## Verification record

- Verified on: `2026-08-13`
- Web unit suite: `122` files, `750` tests passed
- Mobile unit suite: `22` files, `149` tests passed
- Catalog extraction: consecutive Web and Mobile extraction runs produced byte-identical catalogs
- Catalog compile: Web Lingui compile passed; Mobile consumes the checked-in PO catalogs directly
- Static checks: target-locale quality, visible-source ownership, English-source ownership, catalog coverage, gettext format, typecheck baseline and diff integrity passed
- Visual checks: desktop and narrow Web surfaces passed; iOS locale switching and representative surface flow passed; corrected portfolio terminology was re-asserted in a final Maestro flow

## Terminology baseline

| English source | European Portuguese | Reason |
|---|---|---|
| Order / orders | Ordem / ordens | Exchange instructions, not retail purchases. |
| Fill / filled | Execução / executado | Exchange execution, not literal filling. |
| Wallet / master wallet / API wallet | Carteira / carteira principal / carteira de API | Keep custody and permission roles distinct. |
| Builder fee / filled notional | Comissão do builder / valor nocional executado | Preserve the fee basis and authorization boundary. |
| Buy / Long · Sell / Short | Comprar / Long · Vender / Short | Preserve both spot and derivatives meanings. |
| Market close | Fecho a mercado | A market-price position close, not a market lifecycle event. |
| Margin / mark price / funding | Margem / preço de referência / funding | Use concise trading-product conventions. |
| Order book / spread / trigger | Livro de ordens / spread / ativação | Keep trading terminology precise and consistent. |
| Prediction market / outcome / resolution | Mercado de previsão / resultado / resolução | Keep prediction lifecycle terms distinct from order actions. |
| Vault / staking / perpetual | Vault / staking / perpetual | Retain established crypto product terms consistently. |
| Size / shares | Quantidade / participações | Preserve the financial unit instead of physical dimensions. |
| Spot / Perps | Spot / Perps | Preserve product-surface names. |

## Native reviewer checklist

Review against the English source, not another target locale. Use concise professional European Portuguese, address the user consistently with formal-neutral constructions, and reject Brazilian-only product wording where a natural pt-PT form exists.

### Trading and positions

- [ ] Comprar/Vender and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post-only, Reduce-only, TP/SL, leverage, margin and liquidation terms match Portuguese derivatives-product usage.
- [ ] Position-close messages distinguish submission, execution and completed position reduction.
- [ ] Funding wording is not confused with generic corporate financing.
- [ ] Price labels distinguish mark/reference, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Depósito, levantamento, transferência, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Carteira principal, carteira de API and builder-fee authorization text states the actual permission and fee basis.
- [ ] Risk and failure messages do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and vaults

- [ ] Mercado de previsão, resultado, resolução and resgate wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status remain distinct from perpetual-position terminology.
- [ ] Upstream Gamma titles that fall back to English are recognized as external content, not missing PO translations.

### Product language and layout

- [ ] Tone is concise, professional and consistently European Portuguese.
- [ ] Buttons use natural imperatives or infinitives consistently; compact labels avoid literal English syntax.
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
