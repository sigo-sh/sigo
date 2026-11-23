export function renderHtmlDocument(content: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sigla 测试证据地图</title>
  <style>
    :root {
      color-scheme: dark;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: #08111d;
      color: #eaf0f7;
      font-synthesis: none;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      min-width: 320px;
      background:
        radial-gradient(circle at 12% -10%, rgba(32, 126, 157, .18), transparent 30rem),
        #08111d;
      color: #eaf0f7;
    }
    button, select { font: inherit; }
    button, summary, select { outline-color: #4ad6b0; }
    main { max-width: 1240px; margin: 0 auto; padding: 52px 32px 72px; }
    h1, h2, h3, p { margin-top: 0; }
    h1 { max-width: 820px; margin-bottom: 16px; font-size: clamp(32px, 5vw, 56px); line-height: 1.08; letter-spacing: -.035em; }
    h2 { margin-bottom: 8px; font-size: 24px; letter-spacing: -.02em; }
    h3 { margin: 20px 0 12px; font-size: 18px; line-height: 1.4; }
    code { font-family: "SFMono-Regular", Consolas, monospace; color: #8fa0b6; font-size: 12px; }
    .eyebrow { margin-bottom: 10px; color: #4ad6b0; font-size: 11px; font-weight: 800; letter-spacing: .16em; text-transform: uppercase; }
    .page-header { padding-bottom: 34px; border-bottom: 1px solid #233248; }
    .verdict__flag { display: inline-flex; margin: 8px 0 18px; padding: 7px 10px; border: 1px solid currentColor; border-radius: 3px; font-size: 13px; font-weight: 750; }
    .verdict__flag[data-tone="safe"] { color: #4ad6b0; background: rgba(74, 214, 176, .08); }
    .verdict__flag[data-tone="danger"] { color: #ff7d87; background: rgba(255, 125, 135, .08); }
    .subtitle, .muted, .section-note, .section-heading p { color: #8fa0b6; line-height: 1.7; }
    .subtitle { max-width: 760px; margin-bottom: 28px; font-size: 15px; }
    .run-meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0; border: 1px solid #233248; background: rgba(14, 26, 41, .58); }
    .run-meta div { min-width: 0; padding: 14px 16px; border-right: 1px solid #233248; }
    .run-meta div:last-child { border-right: 0; }
    .run-meta dt { margin-bottom: 5px; color: #65778e; font-size: 11px; }
    .run-meta dd { margin: 0; overflow-wrap: anywhere; font-size: 13px; }
    .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1px; margin: 24px 0 48px; padding: 1px; background: #233248; }
    .summary-grid article { min-height: 130px; padding: 20px; background: #0e1a29; }
    .summary-grid span, .summary-grid small { display: block; color: #8fa0b6; font-size: 12px; }
    .summary-grid strong { display: block; margin: 8px 0 4px; font: 500 38px/1 "SFMono-Regular", Consolas, monospace; }
    .summary-grid [data-tone="attention"] strong { color: #f1b84b; }
    .scope-section, .priority-section, .failure-panel { margin: 48px 0; }
    .section-heading { display: flex; align-items: end; justify-content: space-between; gap: 24px; margin-bottom: 20px; }
    .section-heading p { margin-bottom: 0; font-size: 13px; }
    .section-heading .eyebrow { color: #65778e; }
    .scope-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 1px; margin: 0; padding: 1px; list-style: none; background: #233248; }
    .scope-list li { position: relative; min-height: 98px; padding: 18px; background: #0e1a29; }
    .scope-list li::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 3px; background: #65778e; }
    .scope-list li[data-suite-status="executed"]::before { background: #4ad6b0; }
    .scope-list li[data-suite-status="partial"]::before { background: #f1b84b; }
    .scope-list li[data-suite-status="failed"]::before { background: #ff7d87; }
    .scope-list span, .scope-list strong, .scope-list small { display: block; }
    .scope-list span { margin-bottom: 8px; color: #8fa0b6; font-size: 12px; }
    .scope-list strong { font-size: 14px; }
    .scope-list small { margin-top: 6px; color: #65778e; line-height: 1.4; }
    .risk-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
    .risk-card { position: relative; min-height: 285px; padding: 20px 20px 18px 24px; overflow: hidden; border: 1px solid #2b3b50; background: #0e1a29; }
    .risk-card::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 4px; background: #f1b84b; }
    .risk-card[data-priority-risk="failed"]::before { background: #ff7d87; }
    .risk-card__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .risk-label { display: inline-block; color: #f1b84b; font-size: 11px; font-weight: 800; }
    .risk-label[data-risk="failed"] { color: #ff7d87; }
    .risk-label[data-risk="ready"] { color: #4ad6b0; }
    .risk-label[data-risk="missing"] { color: #8fa0b6; }
    .gap-lead { margin-bottom: 5px; font-size: 13px; }
    .gap-lead strong { color: #f1b84b; }
    .risk-card .muted { min-height: 44px; margin-bottom: 12px; font-size: 12px; }
    .scenario-list { display: grid; gap: 5px; min-height: 65px; }
    .scenario-list code, .scenario-list span { overflow: hidden; color: #8fa0b6; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
    .text-action, .secondary-action { cursor: pointer; border: 0; font-weight: 750; }
    .text-action { position: absolute; bottom: 18px; left: 24px; padding: 0; background: none; color: #4ad6b0; font-size: 12px; }
    .text-action:hover { color: #7be4c8; }
    .secondary-action { padding: 10px 14px; border: 1px solid #3a4d64; background: #101f31; color: #eaf0f7; font-size: 12px; }
    .secondary-action:hover { border-color: #4ad6b0; }
    .secondary-section { margin-top: 16px; border: 1px solid #233248; background: rgba(14, 26, 41, .6); }
    .secondary-section > summary { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 20px; cursor: pointer; list-style: none; font-weight: 750; }
    .secondary-section > summary::-webkit-details-marker { display: none; }
    .secondary-section > summary::after { content: "+"; order: 3; color: #4ad6b0; font: 400 20px/1 monospace; }
    .secondary-section[open] > summary::after { content: "−"; }
    .secondary-section > summary small { margin-left: auto; color: #8fa0b6; font-weight: 400; }
    .secondary-section__body { padding: 0 20px 22px; border-top: 1px solid #233248; }
    .section-note { margin: 18px 0; font-size: 12px; }
    .filters { display: flex; flex-wrap: wrap; gap: 12px; margin: 16px 0; }
    .filters label { display: grid; gap: 6px; color: #8fa0b6; font-size: 11px; }
    .filters select { min-width: 160px; padding: 9px 32px 9px 10px; border: 1px solid #304158; border-radius: 0; background: #0b1725; color: #eaf0f7; }
    .table-wrap { overflow-x: auto; border: 1px solid #233248; }
    table { width: 100%; min-width: 1050px; border-collapse: collapse; background: #0b1725; }
    th, td { padding: 14px 12px; border-right: 1px solid #1c2a3d; border-bottom: 1px solid #233248; text-align: left; vertical-align: top; }
    th:last-child, td:last-child { border-right: 0; }
    th { position: sticky; top: 0; background: #101f31; color: #8fa0b6; font-size: 11px; }
    tr:last-child td { border-bottom: 0; }
    tr.is-highlighted td { animation: highlight 1.6s ease-out; }
    .capability { min-width: 200px; }
    .capability strong, .capability code { display: block; margin-top: 7px; }
    .dependency-details { margin-top: 12px; color: #8fa0b6; font-size: 11px; }
    .dependency-details summary { cursor: pointer; }
    .dependency-details p { margin: 7px 0 0; line-height: 1.5; }
    .cell { display: inline-block; min-width: 80px; padding: 4px 7px; border: 1px solid currentColor; font-size: 11px; font-weight: 750; text-align: center; }
    .reason, .scenario, .detail-link { display: block; max-width: 160px; margin-top: 7px; font-size: 11px; line-height: 1.45; }
    .reason, .scenario { color: #8fa0b6; }
    .detail-link { color: #4ad6b0; }
    [data-status="passed"] .cell { color: #4ad6b0; background: rgba(74, 214, 176, .07); }
    [data-status="failed"] .cell { color: #ff7d87; background: rgba(255, 125, 135, .07); }
    [data-status="missing"] .cell { color: #f1b84b; background: rgba(241, 184, 75, .07); }
    [data-status="optional"] .cell { color: #8fa0b6; }
    [data-status="not-applicable"] .cell { color: #65778e; }
    .inventory table { min-width: 850px; }
    .failures { display: grid; gap: 8px; padding: 0; list-style: none; }
    .failures li { padding: 14px; border-left: 3px solid #ff7d87; background: rgba(255, 125, 135, .08); }
    .failures strong, .failures code { display: block; }
    .failures code { margin-top: 5px; }
    [hidden] { display: none !important; }
    @keyframes highlight { 0%, 45% { background: rgba(74, 214, 176, .16); } 100% { background: transparent; } }
    @media (max-width: 900px) {
      .run-meta, .summary-grid { grid-template-columns: repeat(2, 1fr); }
      .run-meta div:nth-child(2) { border-right: 0; }
      .run-meta div:nth-child(-n+2) { border-bottom: 1px solid #233248; }
      .risk-grid { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-width: 640px) {
      main { padding: 32px 16px 52px; }
      h1 { font-size: 34px; }
      .summary-grid { grid-template-columns: repeat(2, 1fr); }
      .summary-grid article { min-height: 110px; padding: 16px; }
      .summary-grid strong { font-size: 30px; }
      .risk-grid { grid-template-columns: 1fr; }
      .section-heading { display: block; }
      .section-heading .secondary-action { margin-top: 16px; }
      .secondary-section > summary { align-items: flex-start; }
      .secondary-section > summary small { display: none; }
    }
    @media (prefers-reduced-motion: reduce) {
      html { scroll-behavior: auto; }
      tr.is-highlighted td { animation: none; background: rgba(74, 214, 176, .16); }
    }
  </style>
</head>
<body>
  <main>${content}</main>
</body>
</html>`;
}
