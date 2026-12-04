// Recreates the full 48 × 36 in trifold poster from the print pack's 12 cards,
// placed exactly where the assembly map puts them (letter-size sheets, untrimmed).
// Outputs a black & white version (matches what gets printed) and a color version.
// Run with: node scripts/poster-full.mjs
import { chromium } from 'playwright-core';
import QRCode from 'qrcode';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const OUT = 'poster-final';
mkdirSync(OUT, { recursive: true });
const URL_LIVE = 'https://sriram-guni.github.io/relay-prototype/';

/* ---------- icons (Lucide, same set the app uses) ---------- */
const ICONS = {};
for (const n of ['refrigerator', 'lamp', 'fan', 'archive', 'microwave', 'shield-check', 'list-checks', 'star', 'circle-dollar-sign']) {
  ICONS[n] = (await import(pathToFileURL(`node_modules/lucide-react/dist/esm/icons/${n}.mjs`).href)).__iconData.node;
}
function icon(name, { size = 40, color = 'currentColor', stroke = 2 } = {}) {
  const nodes = ICONS[name].map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`);
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${nodes.join('')}</svg>`;
}
const mark = (fill) =>
  `<svg viewBox="0 0 48 48" width="100%" height="100%"><rect width="48" height="48" rx="12" fill="${fill}"/><g stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M13 18.5h21M28.5 13l5.5 5.5-5.5 5.5"/><path d="M35 29.5H14M19.5 24 14 29.5l5.5 5.5"/></g></svg>`;

/* ---------- themes ---------- */
const THEMES = {
  bw: {
    ink: '#111111', muted: '#555555', label: '#111111', dash: '#111111', tile: '#EDEDED', accent: '#111111',
    hlBg: 'linear-gradient(transparent 58%, #D4D4D4 58%)', hlColor: '#111111', border: '2pt solid #111111', radius: '16pt',
    sidePanel: '#FFFFFF', centerPanel: '#FFFFFF', card: '#FFFFFF', dark: '#111111', step5: '#111111', relayRow: '#E4E4E4',
    check: '#111111', relayCheck: '#111111', logo: '#111111', shots: 'grayscale(1) contrast(1.05)', qrDark: '#000000', big: '#111111',
  },
  color: {
    ink: '#1B1F3B', muted: '#4A4E66', label: '#B8461A', dash: '#E8632B', tile: '#F3EFE6', accent: '#E8632B',
    hlBg: 'none', hlColor: '#B8461A', border: '1.5pt solid #E2DACB', radius: '16pt',
    sidePanel: '#F3EFE6', centerPanel: '#FFFFFF', card: '#FFFFFF', dark: '#1B1F3B', step5: '#E8632B', relayRow: '#FCEBE2',
    check: '#1B1F3B', relayCheck: '#E8632B', logo: '#E8632B', shots: 'none', qrDark: '#1B1F3B', big: '#E8632B',
  },
};

const font = (f) => pathToFileURL(`node_modules/${f}`).href;
const shot = (n) => pathToFileURL(`${OUT}/screen-${n}.png`).href;

function html(t, qrSvg) {
  const chk = (on, relay) =>
    on
      ? `<svg width="32pt" height="32pt" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="${relay ? t.relayCheck : t.check}"/><path d="M7 12.5l3.2 3.2L17 9" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : `<span class="dash-cell"></span>`;
  const gapRows = [
    ['Storage Scholars', 'Student storage', 0, 1, 1],
    ['Storage Squad', 'Student storage', 0, 1, 1],
    ['Buzzi · Rumie · DormDeal', '.edu marketplace apps', 1, 0, 0],
    ['FB Marketplace, GroupMe', 'General marketplace', 1, 0, 0],
    ['UIUC Dump &amp; Run', 'Campus donation', 0, 0, 0],
  ];
  const steps = [
    ['1', 'MAR–APR', 'List', 'Sellers post items with a cleaning checklist. Relay suggests a price.'],
    ['2', 'APR–MAY', 'Reserve', 'New and returning students browse by hall and pay up front.'],
    ['3', 'MOVE-OUT', 'Pick up', 'Student crews collect from the room. Unsold → Dump &amp; Run.'],
    ['4', 'SUMMER', 'Store', 'Items are cleaned and kept in one local unit.'],
    ['5', 'MOVE-IN', 'Deliver', 'It’s waiting in the buyer’s room. Then the seller gets paid.'],
  ];
  const heard = [
    ['STUDENT WHO MOVED OUT OF ISR', 'Bulky items were the hardest part of move-out. Leaving them behind was easiest.', 'So we', 'built Relay around pickup from the room.'],
    ['FIRST-YEAR WHO MOVED IN THIS AUGUST', 'Bought the basics new, but would buy used if they knew it was clean.', 'So we', 'require a cleaning checklist on every listing.'],
    ['PARENT OF A FIRST-YEAR', 'Put off buying some things until later to avoid one big, sudden expense.', 'So we’ll', 'test a deposit at reservation, with the rest due at delivery.'],
    ['RESIDENT ADVISOR', 'Move-out week leaves a lot of usable stuff in hallways and trash rooms.', 'So we', 'send every unsold item to Dump &amp; Run, not the trash.'],
  ];
  const label = (s) => `<div class="label"><span class="bar"></span>${s}</div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: SG; src: url(${font('@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2')}); font-weight: 700; }
@font-face { font-family: SG; src: url(${font('@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff2')}); font-weight: 500; }
@font-face { font-family: DM; src: url(${font('@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2')}); font-weight: 100 900; }
@page { size: 48in 36in; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 48in; height: 36in; }
body { position: relative; font-family: DM, sans-serif; color: ${t.ink}; background: ${t.centerPanel}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.panel { position: absolute; top: 0; height: 36in; }
.card { position: absolute; background: ${t.card}; border: ${t.border}; border-radius: ${t.radius}; padding: 30pt 32pt; display: flex; flex-direction: column; overflow: hidden; }
.port { width: 8.5in; height: 11in; }
.land { width: 11in; height: 8.5in; }
.label { display: flex; align-items: center; gap: 12pt; font: 700 17pt SG; letter-spacing: 0.14em; color: ${t.label}; text-transform: uppercase; }
.bar { display: inline-block; width: 30pt; height: 8pt; border-radius: 4pt; background: ${t.dash}; }
.h { font: 700 46pt/1.04 SG; letter-spacing: -0.02em; margin-top: 12pt; }
.hl { background: ${t.hlBg}; color: ${t.hlColor}; }
.box { border: ${t.border === 'none' ? '1.5pt solid #E2DACB' : t.border}; border-radius: 14pt; padding: 14pt 18pt; background: ${t.card}; }
.color .box { border-color: #E2DACB; }
.cap { font: 700 14pt DM; letter-spacing: 0.1em; color: ${t.muted}; text-transform: uppercase; }
.tile { background: ${t.tile}; border-radius: 14pt; }
p { font-size: 21pt; line-height: 1.35; }
.muted { color: ${t.muted}; }
.dash-cell { display: inline-block; width: 22pt; height: 5pt; border-radius: 3pt; background: ${t.muted}; opacity: 0.7; }
</style></head><body class="${t === THEMES.color ? 'color' : 'bw'}">

<div class="panel" style="left:0;width:12in;background:${t.sidePanel}"></div>
<div class="panel" style="left:36in;width:12in;background:${t.sidePanel}"></div>

<!-- L1 · Problem -->
<div class="card port" style="left:1.75in;top:0.75in">
  ${label('The problem')}
  <div class="h" style="font-size:56pt">Move-out is UIUC’s biggest trash week.</div>
  <div style="font:700 140pt/0.95 SG;letter-spacing:-0.045em;margin-top:20pt;color:${t.big}">12,000+</div>
  <div style="font:700 27pt/1.25 DM;margin-top:14pt">lbs of student stuff collected by Dump &amp; Run in a single spring</div>
  <div class="muted" style="font-size:18pt;margin-top:10pt">About 70 pallets · Source: WCIA</div>
  <div style="display:flex;justify-content:space-between;margin-top:auto;padding:0 4pt">
    ${[['refrigerator', 'Mini-fridge'], ['lamp', 'Lamp'], ['fan', 'Fan'], ['archive', 'Storage'], ['microwave', 'Microwave']]
      .map(([i, n]) => `<div style="text-align:center;width:96pt">${icon(i, { size: 78, color: t.ink, stroke: 1.6 })}<div style="font:700 17pt DM;margin-top:10pt">${n}</div></div>`)
      .join('')}
  </div>
  <div style="font:700 35pt/1.16 SG;letter-spacing:-0.015em;margin-top:34pt">Three months later, new students buy all of it again — <span class="hl">brand new.</span></div>
</div>

<!-- L2 · Summer gap + who we serve -->
<div class="card port" style="left:1.75in;top:12.5in">
  ${label('The summer gap')}
  <div class="h" style="font-size:54pt">Sellers leave in May. Buyers arrive in August. <span class="hl">Nothing connects the two.</span></div>
  <div style="margin-top:auto">${label('Who we serve')}</div>
  <div class="box" style="margin-top:14pt"><div class="cap">Sellers · March–May</div><div style="font:700 29pt SG;margin-top:4pt">Students leaving the dorms</div><p style="margin-top:4pt;font-size:19pt">Can’t haul a mini-fridge onto a flight home.</p></div>
  <div class="box" style="margin-top:14pt"><div class="cap">Buyers · April–August</div><div style="font:700 29pt/1.12 SG;margin-top:4pt">Incoming first-years, returning students + parents</div><p style="margin-top:4pt;font-size:19pt">Need the same basics, on a budget, before move-in.</p></div>
</div>

<!-- L3 · What we heard -->
<div class="card port" style="left:1.75in;top:24.25in">
  ${label('What we heard')}
  <div class="h" style="font-size:40pt">Interviews with students, a parent and an RA</div>
  <div style="display:flex;flex-direction:column;gap:12pt;margin-top:16pt">
  ${heard
    .map(
      ([who, said, so, did]) => `<div class="box" style="padding:13pt 18pt"><div class="cap" style="font-size:12.5pt">${who}</div>
      <div style="font:500 20pt/1.22 SG;margin-top:5pt">${said}</div>
      <div style="font-size:15.5pt;margin-top:5pt"><b style="color:${t.label}">${so}</b> ${did}</div></div>`,
    )
    .join('')}
  </div>
</div>

<!-- C1 · Title -->
<div class="card land" style="left:12.65in;top:3.75in;justify-content:center;padding:40pt 52pt">
  <div style="display:flex;align-items:center;gap:30pt">
    <div style="width:150pt;height:150pt">${mark(t.logo)}</div>
    <div style="font:700 190pt/0.8 SG;letter-spacing:-0.035em;margin-top:-22pt">Relay</div>
  </div>
  <div style="font:500 34pt/1.2 SG;margin-top:34pt">Sell your dorm stuff in May. It’s waiting in a new student’s room in August.</div>
  <div style="height:3pt;background:${t.ink};margin:26pt 0 18pt"></div>
  <div style="font:700 24pt DM">Aadi Sanjay · Sriram Guni · Emmett Qin</div>
  <div class="muted" style="font:700 16pt DM;margin-top:6pt">TE 200 Idea Fair · Dec 4, 2026</div>
</div>

<!-- C2 · QR -->
<div class="card land" style="left:24.35in;top:3.75in;flex-direction:row;align-items:center;gap:40pt;padding:40pt 48pt">
  <div style="border:${t.border};border-color:${t === THEMES.color ? '#E2DACB' : '#111'};border-radius:22pt;padding:24pt;width:330pt;height:330pt;flex:none;background:#fff">${qrSvg}</div>
  <div>
    ${label('Try it now')}
    <div style="font:700 58pt/1.02 SG;letter-spacing:-0.02em;margin-top:12pt">Scan to open the <span class="hl">live app</span></div>
    <div style="font:700 22pt DM;margin-top:20pt">sriram-guni.github.io/relay-prototype</div>
    <p style="margin-top:12pt">Or try it on our laptop at the table.</p>
    <div class="muted" style="font-size:15pt;margin-top:16pt">Prototype: listings, payments and deliveries are simulated.</div>
  </div>
</div>

<!-- C3 · How Relay works -->
<div class="card land" style="left:12.65in;top:13.75in">
  ${label('How Relay works')}
  <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:12pt;margin-top:18pt">
  ${steps
    .map(
      ([n, when, title, body]) => `<div class="tile" style="padding:18pt 16pt 22pt">
      <div style="width:44pt;height:44pt;border-radius:50%;background:${n === '5' ? t.step5 : t.dark};color:#fff;display:grid;place-items:center;font:700 23pt SG">${n}</div>
      <div class="cap" style="margin-top:16pt;font-size:13pt">${when}</div>
      <div style="font:700 27pt SG;letter-spacing:-0.02em;margin-top:2pt;white-space:nowrap">${title}</div>
      <p style="font-size:18pt;margin-top:8pt">${body}</p></div>`,
    )
    .join('')}
  </div>
  <div style="display:flex;align-items:flex-end;gap:30pt;margin-top:auto">
    <div style="font:700 25pt/1.2 SG;width:300pt">The 3-month gap no one else bridges. <span class="hl">Relay holds the item.</span></div>
    <div style="flex:1;padding-bottom:6pt">
      <div style="display:flex;justify-content:space-between;font:700 18pt SG;letter-spacing:0.08em"><span>MAY</span><span class="muted">JUN</span><span class="muted">JUL</span><span>AUG</span></div>
      <div style="height:10pt;border-radius:5pt;background:${t.accent};margin-top:8pt"></div>
    </div>
  </div>
</div>

<!-- C4 · Trust -->
<div class="card land" style="left:24.35in;top:13.75in">
  ${label('Why students can trust it')}
  <div class="h" style="font-size:66pt">Cleaned. Checked. <span class="hl">Guaranteed.</span></div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:14pt;margin-top:auto">
  ${[
    ['shield-check', 'Verified UIUC students only', 'Only verified university students can buy or sell.'],
    ['list-checks', 'A cleaning checklist on every listing', 'Each category has its own. No bedding or soft goods.'],
    ['star', 'Rated sellers', 'Buyers confirm delivery and rate every handoff.'],
    ['circle-dollar-sign', 'Refund guarantee', 'Money back if an item arrives damaged or doesn’t match its listing.'],
  ]
    .map(
      ([i, h, b]) => `<div class="box" style="display:flex;gap:16pt;padding:18pt 20pt;min-height:150pt">
      <div style="flex:none;color:${t === THEMES.color ? '#E8632B' : t.ink}">${icon(i, { size: 48, stroke: 1.8 })}</div>
      <div><div style="font:700 26pt/1.12 SG">${h}</div><p style="font-size:19pt;margin-top:6pt">${b}</p></div></div>`,
    )
    .join('')}
  </div>
</div>

<!-- C5 · Prototype -->
<div class="card land" style="left:12.65in;top:23.75in">
  <div style="display:flex;justify-content:space-between;align-items:center">${label('The prototype')}<div class="muted" style="font:700 18pt DM">Live web app · scan the code to try it</div></div>
  <div style="display:flex;justify-content:space-around;margin-top:18pt;flex:1;min-height:0">
  ${[['seller-lists', '1 · Seller lists'], ['buyer-reserves', '2 · Buyer reserves'], ['buyer-tracks', '3 · Buyer tracks']]
    .map(
      ([s, c]) => `<div style="display:flex;flex-direction:column;align-items:center;min-height:0">
      <img src="${shot(s)}" style="height:430pt;filter:${t.shots}">
      <div style="font:700 26pt SG;margin-top:12pt">${c}</div></div>`,
    )
    .join('')}
  </div>
</div>

<!-- C6 · Pilot -->
<div class="card land" style="left:24.35in;top:23.75in">
  ${label('The pilot · ISR')}
  <div style="display:grid;grid-template-columns:260pt 1fr 1fr;grid-template-rows:1fr 1fr;gap:14pt;margin-top:18pt;flex:1">
    <div style="grid-row:span 2;background:${t.dark};color:#fff;border-radius:14pt;padding:20pt;display:flex;flex-direction:column;justify-content:flex-end">
      <div style="font:700 116pt/0.9 SG;letter-spacing:-0.04em">200</div>
      <div style="font:700 23pt/1.2 DM;margin-top:12pt">items rehomed in ISR: our pilot goal</div>
    </div>
  ${[
    ['Sellers', 'Cash, no hauling', 'average payout per seller'],
    ['Buyers', 'Cheaper, ready on day one', '% saved vs. retail'],
    ['Campus', 'Less landfill', 'pounds of items diverted'],
    ['Students', 'Paid crew jobs', 'hours of student work'],
  ]
    .map(
      ([k, h, m]) => `<div class="tile" style="padding:14pt 16pt;display:flex;flex-direction:column">
      <div class="cap">${k}</div><div style="font:700 31pt/1.08 SG;margin-top:6pt">${h}</div>
      <p style="font-size:18pt;margin-top:auto">We’ll measure: ${m}</p></div>`,
    )
    .join('')}
  </div>
</div>

<!-- R1 · The gap -->
<div class="card port" style="left:37.75in;top:0.75in">
  ${label('The gap')}
  <div class="h" style="font-size:62pt">Everyone <span class="hl">solves half.</span></div>
  <table style="width:100%;border-collapse:collapse;margin-top:16pt">
    <tr style="border-bottom:4pt solid ${t.ink}">
      <th style="text-align:left;font:700 16pt DM;color:${t.muted};padding:0 0 10pt">Option</th>
      ${['Sells to the next student', 'Holds it over summer', 'Delivers to the room'].map((h) => `<th style="font:700 15pt/1.15 DM;width:104pt;padding:0 2pt 10pt">${h}</th>`).join('')}
    </tr>
    ${gapRows
      .map(
        ([n, s, a, b, c]) => `<tr style="border-bottom:1.5pt solid ${t === THEMES.color ? '#E2DACB' : '#BBBBBB'}">
        <td style="padding:9pt 0"><div style="font:700 19pt/1.1 DM">${n}</div><div class="muted" style="font-size:13.5pt">${s}</div></td>
        ${[a, b, c].map((v) => `<td style="text-align:center">${chk(v)}</td>`).join('')}</tr>`,
      )
      .join('')}
    <tr style="background:${t.relayRow};border-bottom:4pt solid ${t.ink}">
      <td style="padding:10pt 8pt"><div style="font:700 22pt DM">Relay</div><div class="muted" style="font-size:13.5pt">Marketplace + storage + delivery</div></td>
      ${[1, 1, 1].map(() => `<td style="text-align:center">${chk(1, true)}</td>`).join('')}
    </tr>
  </table>
  <div class="muted" style="font-size:14pt;line-height:1.4;margin-top:auto">Sources: WCIA (UIUC move-out cleanup, Dump &amp; Run totals); Smile Politely (U of I Dump &amp; Run); Wake Forest (Storage Scholars); Best Company (Storage Squad); Buzzi app listing; Dealroom (Rumie); App Store (DormDeal)</div>
</div>

<!-- R2 · Ten Types -->
<div class="card port" style="left:37.75in;top:12.5in">
  ${label('Ten Types of Innovation')}
  <div style="display:flex;flex-direction:column;gap:14pt;margin-top:18pt">
  ${[
    ['Profit model · Configuration', 'Float + Switchboard', 'Buyers pay in spring; sellers are paid at delivery in August, so the summer gap funds Relay. Relay takes a commission on every sale.'],
    ['Network · Configuration', 'Secondary Markets + Complementary Partnering', 'Move-out leftovers become a resale market. University Housing for move schedules and room access; Dump &amp; Run takes anything unsold.'],
    ['Service · Experience', 'Supplementary Services + Guarantee', 'Pickup, cleaning, storage and in-room delivery, plus a refund if an item arrives damaged or doesn’t match its listing.'],
  ]
    .map(
      ([k, h, b]) => `<div class="box" style="padding:17pt 20pt"><div class="cap">${k}</div>
      <div style="font:700 29pt/1.1 SG;letter-spacing:-0.01em;margin-top:6pt">${h}</div><p style="margin-top:7pt;font-size:19.5pt">${b}</p></div>`,
    )
    .join('')}
  </div>
  <div class="muted" style="font-size:17pt;margin-top:auto">Partnerships are planned; none are signed yet.</div>
</div>

<!-- R3 · Business + next steps -->
<div class="card port" style="left:37.75in;top:24.25in">
  ${label('Business model')}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:14pt;margin-top:16pt">
    <div class="tile" style="padding:16pt 18pt"><div class="cap">Revenue</div><div style="font:700 26pt/1.15 DM;margin-top:6pt">Commission on every sale + handling fees</div><p style="font-size:17pt;margin-top:8pt">Buyer and seller each pay a fee set by size and weight, even on free items.</p></div>
    <div class="tile" style="padding:16pt 18pt"><div class="cap">Costs</div><div style="font:700 26pt/1.15 DM;margin-top:6pt">Storage unit, crew wages, cleaning</div></div>
  </div>
  <div class="box" style="margin-top:14pt"><div class="cap">Cash timing</div><p style="font-size:21pt;margin-top:4pt">Buyers pay when they reserve. Sellers are paid after delivery. That float covers the summer.</p></div>
  <div style="margin-top:24pt">${label('Next steps')}</div>
  <div style="font-size:24pt;line-height:1.6;margin-top:10pt">
    ${['Test prices and fees with ISR residents', 'Test a deposit option for families', 'Approach University Housing about a pilot'].map((s) => `<div><span style="color:${t.label};margin-right:10pt">→</span>${s}</div>`).join('')}
  </div>
  <div style="margin-top:auto">${label('Where we grow')}</div>
  <div style="display:flex;align-items:center;gap:10pt;margin-top:14pt;font:700 21pt DM">
    <span style="background:${t.dark};color:#fff;border-radius:10pt;padding:10pt 16pt">ISR</span><span class="muted">→</span>
    <span class="tile" style="padding:10pt 16pt">All halls</span><span class="muted">→</span>
    <span class="tile" style="padding:10pt 16pt">Off-campus apartments</span>
  </div>
</div>

</body></html>`;
}

let browser;
try {
  browser = await chromium.launch({ channel: 'msedge' });
} catch {
  browser = await chromium.launch({ channel: 'chrome' });
}
const page = await browser.newPage({ viewport: { width: 48 * 96, height: 36 * 96 }, deviceScaleFactor: 0.5 });
for (const [key, name] of [
  ['bw', 'Relay Poster - Black & White'],
  ['color', 'Relay Poster - Color'],
]) {
  const t = THEMES[key];
  const qrSvg = (await QRCode.toString(URL_LIVE, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: t.qrDark, light: '#FFFFFF' } })).replace('<svg ', '<svg width="100%" height="100%" ');
  const tmp = `${OUT}/.poster-${key}.html`;
  writeFileSync(tmp, html(t, qrSvg));
  await page.goto(pathToFileURL(tmp).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  // Flag any card whose content overflows its sheet.
  const over = await page.evaluate(() =>
    [...document.querySelectorAll('.card')].map((c, i) => [i, c.scrollHeight - c.clientHeight]).filter(([, d]) => d > 1),
  );
  if (over.length) console.warn(`${key}: overflowing cards`, over);
  await page.pdf({ path: `${OUT}/${name}.pdf`, width: '48in', height: '36in', printBackground: true, pageRanges: '1' });
  await page.screenshot({ path: `${OUT}/${name} (preview).png` });
  console.log(`✓ ${name}.pdf + preview`);
}
await browser.close();
