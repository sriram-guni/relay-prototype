// Builds a copy of the trifold poster PDF with the three "Prototype Preview"
// phone mockups replaced by real screenshots of the app.
// Usage: node scripts/poster-pdf.mjs "<input poster.pdf>" [output folder]
// Everything else on the poster is left untouched (screenshots are layered on top).
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { PDFDocument, PDFString, rgb, setCharacterSpacing } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import QRCode from 'qrcode';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { inflateSync } from 'node:zlib';

const [input, outDir = 'poster-final'] = process.argv.slice(2);
if (!input) throw new Error('Pass the poster PDF path');
mkdirSync(outDir, { recursive: true });

// Phone mockup frames on the poster, in PDF points from the top-left (measured from the PDF).
const SLOTS = [
  { name: 'seller-lists', x: 1084, y: 1462, w: 239, h: 464 },
  { name: 'buyer-reserves', x: 1604, y: 1462, w: 239, h: 464 },
  { name: 'buyer-tracks', x: 2129, y: 1462, w: 239, h: 464 },
];
const NAVY = '#1B1F3B';
const BORDER = 6; // css px, matches the mockups' outline weight
const RADIUS = 42;
const VW = 412;
const VH = Math.round(((SLOTS[0].h / SLOTS[0].w) * (VW + 2 * BORDER)) - 2 * BORDER);

/* ---------- 1. capture the three app screens ---------- */
const server = await createServer({ server: { port: 5196 }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge' });
} catch {
  browser = await chromium.launch({ channel: 'chrome' });
}
const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 3, reducedMotion: 'reduce' });
const page = await ctx.newPage();
await page.goto(url, { waitUntil: 'networkidle' });
await page.addStyleTag({ content: '[role=status]{display:none!important} *{caret-color:transparent!important}' });
await page.evaluate(() => document.fonts.ready);
const nav = (n) => page.getByRole('navigation').getByRole('button', { name: new RegExp('^' + n) });
const scrollTo = (screen, id, offset) =>
  page.evaluate(
    ([s, i, o]) => {
      const sc = document.getElementById(s);
      const el = document.getElementById(i);
      if (sc && el) sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - o;
    },
    [screen, id, offset],
  );
const shots = {};
const snap = async (name) => {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350);
  shots[name] = await page.screenshot();
};

// 1 · Seller lists: sample listing with Relay's suggested price.
await nav('List an item').click();
await page.getByRole('button', { name: 'Try sample' }).click();
await scrollTo('screen-list', 'f-category', 8);
await snap('seller-lists');

// 2 · Buyer reserves: the fridge listing with its claim button.
await nav('Discover').click();
await page.locator('#screen-discover [data-listing="l-fridge-townsend"]').click();
await page.getByRole('heading', { name: 'Compact Mini Fridge' }).waitFor();
await snap('buyer-reserves');

// 3 · Buyer tracks: a reserved fridge plus a completed, rated lamp.
await page.getByRole('button', { name: 'Reserve for move-in day' }).click();
await page.getByRole('radio', { name: 'Friday, Aug 20, 2027' }).click();
await page.getByRole('button', { name: /^Confirm for/ }).click();
await page.getByText("It's yours!").waitFor();
await page.getByRole('dialog').getByRole('button', { name: 'Keep browsing' }).click();
await page.locator('#screen-discover [data-listing="l-lamp-nugent"]').click();
await page.getByRole('button', { name: 'Reserve for move-in day' }).click();
await page.getByRole('radio', { name: 'Saturday, Aug 21, 2027' }).click();
await page.getByRole('button', { name: /^Confirm for/ }).click();
await page.getByRole('dialog').getByRole('button', { name: 'View my claims' }).click();
const lamp = page.locator('article', { hasText: 'Adjustable Desk Lamp' });
await lamp.getByRole('button', { name: 'Confirm delivery' }).click();
await page.getByRole('button', { name: 'Yes, it’s here' }).click();
await lamp.getByRole('radio', { name: '5 stars' }).click();
await lamp.getByRole('button', { name: 'Submit rating' }).click();
await nav('Discover').click();
await nav('My claims').click();
await snap('buyer-tracks');

/* ---------- 2. wrap each screen in a navy phone outline (like the mockups) ---------- */
const framed = {};
const fctx = await browser.newContext({ viewport: { width: VW + 2 * BORDER, height: VH + 2 * BORDER }, deviceScaleFactor: 3 });
const fpage = await fctx.newPage();
for (const [name, png] of Object.entries(shots)) {
  const src = `data:image/png;base64,${png.toString('base64')}`;
  await fpage.setContent(
    `<html><body style="margin:0;background:transparent">
      <div id="f" style="box-sizing:border-box;width:${VW + 2 * BORDER}px;height:${VH + 2 * BORDER}px;border:${BORDER}px solid ${NAVY};border-radius:${RADIUS}px;overflow:hidden;background:#F7F4EC">
        <img src="${src}" style="display:block;width:${VW}px;height:${VH}px">
      </div></body></html>`,
  );
  await fpage.waitForFunction(() => document.querySelector('img').complete);
  framed[name] = await fpage.locator('#f').screenshot({ omitBackground: true });
  writeFileSync(join(outDir, `screen-${name}.png`), framed[name]);
}
await browser.close();
await server.close();

/* ---------- 3. place them on the poster ---------- */
const pdf = await PDFDocument.load(readFileSync(input));
const p = pdf.getPage(0);
const H = p.getHeight();
for (const s of SLOTS) {
  const img = await pdf.embedPng(framed[s.name]);
  const pad = 4; // cover the mockup's outline completely
  p.drawRectangle({ x: s.x - pad, y: H - (s.y + s.h) - pad, width: s.w + pad * 2, height: s.h + pad * 2, color: rgb(1, 1, 1) });
  p.drawImage(img, { x: s.x, y: H - (s.y + s.h), width: s.w, height: s.h });
}
/* ---------- replace "Try the clickable Figma prototype at our table" ---------- */
// Original line (measured from the PDF): Space Grotesk Medium 27pt, #4A4E66,
// baseline 1170pt from the bottom, right edge at x = 2502, slightly tightened tracking.
{
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(woffToSfnt(readFileSync('node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff')));
  const SIZE = 27;
  const BASELINE = 1170;
  const RIGHT = 2502;
  const OLD = 'Try the clickable Figma prototype at our table';
  const tracking = (579.18 - font.widthOfTextAtSize(OLD, SIZE)) / OLD.length; // match the poster's letter spacing
  const LEAD = 'Try the live app at our table · ';
  const URL_TEXT = 'sriram-guni.github.io/relay-prototype';
  const text = LEAD + URL_TEXT;
  const width = font.widthOfTextAtSize(text, SIZE) + tracking * text.length;
  const x = RIGHT - width;
  p.drawRectangle({ x: 1900, y: BASELINE - 12, width: RIGHT - 1900 + 8, height: 44, color: rgb(1, 1, 1) });
  p.pushOperators(setCharacterSpacing(tracking));
  p.drawText(text, { x, y: BASELINE, size: SIZE, font, color: rgb(0x4a / 255, 0x4e / 255, 0x66 / 255) });
  p.pushOperators(setCharacterSpacing(0));
  // Make the URL clickable in the digital PDF.
  const urlX = x + font.widthOfTextAtSize(LEAD, SIZE) + tracking * LEAD.length;
  const link = pdf.context.register(
    pdf.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [urlX, BASELINE - 8, RIGHT, BASELINE + 24],
      Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://sriram-guni.github.io/relay-prototype/') },
    }),
  );
  p.node.addAnnot(link);
}

/* ---------- poster fixes: names, impact header, icons, dates, guarantee, QR ---------- */
{
  // Render the original once to sample exact text and background colors.
  const ref = await renderPage(readFileSync(input), 1);
  const PAGE_H = H;
  const pix = (x, yTop) => Array.from(ref.getImageData(Math.round(x), Math.round(yTop), 1, 1).data.slice(0, 3));
  const darkest = (x, yTop, w, h) => {
    const d = ref.getImageData(Math.round(x), Math.round(yTop), Math.round(w), Math.round(h)).data;
    let best = [255, 255, 255];
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < best[0] + best[1] + best[2]) best = [d[i], d[i + 1], d[i + 2]];
    return best;
  };
  const toRgb = ([r, g, b]) => rgb(r / 255, g / 255, b / 255);
  /** Draws text one character at a time with letter spacing (avoids font ligatures like "tt"). */
  const drawTracked = (text, { x, y, size, font, color, tracking = 0 }) => {
    let cx = x;
    for (const ch of text) {
      if (ch !== ' ') p.drawText(ch, { x: cx, y, size, font, color });
      cx += font.widthOfTextAtSize(ch, size) + tracking;
    }
  };
  const medium = await pdf.embedFont(woffToSfnt(readFileSync('node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff')));
  const bold = await pdf.embedFont(woffToSfnt(readFileSync('node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff')));

  /**
   * Replace one line of poster text. Positions come from the PDF's own text layer
   * (x, baseline y in PDF points, font size, measured width), so the new line keeps
   * the original font, size, color, letter spacing and alignment.
   */
  const replaceLine = ({ oldText, x, y, size, w, font, text, align = 'left', coverWidth }) => {
    const tracking = (w - font.widthOfTextAtSize(oldText, size)) / oldText.length;
    const yTop = PAGE_H - y;
    const color = darkest(x, yTop - size * 0.7, Math.min(w, 300), size * 0.7);
    const bg = pix(x - 6, yTop - size * 0.35);
    const newW = font.widthOfTextAtSize(text, size) + tracking * text.length;
    const cw = coverWidth ?? Math.max(w, newW) + 8;
    const coverX = align === 'center' ? x + w / 2 - cw / 2 : x - 3;
    p.drawRectangle({ x: coverX, y: y - size * 0.3, width: cw, height: size * 1.3, color: toRgb(bg) });
    const tx = align === 'center' ? x + w / 2 - newW / 2 : x;
    drawTracked(text, { x: tx, y, size, font, color: toRgb(color), tracking });
    return { tracking, color, width: newW };
  };

  // 1. Team names
  replaceLine({ oldText: 'Aadi Sanjay · Emmet · Sriram · TE 200 Idea Fair · Dec 4, 2026', x: 954, y: 2038.5, size: 30, w: 865.2, font: medium,
    text: 'Aadi Sanjay · Sriram Guni · Emmett Qin · TE 200 Idea Fair · Dec 4, 2026' });

  // 2. Impact header: the cards list measures, not results, so say so.
  replaceLine({ oldText: 'IMPACT · PILOT IN ISR + PAR', x: 954, y: 457.5, size: 33, w: 539.8, font: bold,
    text: 'WHAT OUR PILOT WILL MEASURE · ISR + PAR' });

  // 3. Seller timing matches step 1 (Mar–Apr listing, May move-out pickup).
  replaceLine({ oldText: 'SELLERS · MAY', x: 129, y: 1056.8, size: 24, w: 213.4, font: medium, text: 'SELLERS · MAR–MAY' });

  // 4. Item icons: Rug (a soft good Relay doesn't accept) → Fan, Shelves → Storage, matching the app's categories.
  const ICON = toRgb([27, 31, 59]);
  const leftBg = toRgb(pix(60, 1400));
  const drawIcon = (paths, cx, cyTop, size) => {
    const s = size / 20; // lucide icons occupy ~20 of their 24 units
    for (const d of paths)
      p.drawSvgPath(d, { x: cx - 12 * s, y: PAGE_H - (cyTop - 12 * s), scale: s, borderColor: ICON, borderWidth: 4.5 / s, borderLineCap: 1 });
  };
  p.drawRectangle({ x: 380, y: PAGE_H - 1070, width: 104, height: 100, color: leftBg }); // rug
  p.drawRectangle({ x: 522, y: PAGE_H - 1070, width: 92, height: 100, color: leftBg }); // shelves
  drawIcon(['M10.827 16.379a6.082 6.082 0 0 1-8.618-7.002l5.412 1.45a6.082 6.082 0 0 1 7.002-8.618l-1.45 5.412a6.082 6.082 0 0 1 8.618 7.002l-5.412-1.45a6.082 6.082 0 0 1-7.002 8.618l1.45-5.412Z', 'M12 12v.01'], 430, 1020, 72);
  drawIcon(['M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8', 'M10 12h4'], 568, 1020, 72);
  replaceLine({ oldText: 'Rug', x: 408.7, y: 1494.8, size: 22.5, w: 42.1, font: medium, text: 'Fan', align: 'center', coverWidth: 70 });
  replaceLine({ oldText: 'Shelves', x: 525.6, y: 1494.8, size: 22.5, w: 84.9, font: medium, text: 'Storage', align: 'center', coverWidth: 100 });

  // 5. Guarantee card: name the cleaning checklist (the app's core trust feature).
  const g1 = replaceLine({ oldText: 'Pickup, cleaning, storage and in-room delivery', x: 2719.5, y: 722.3, size: 27, w: 594.6, font: medium,
    text: 'Pickup, checklist cleaning, storage and in-room', coverWidth: 640 });
  replaceLine({ oldText: '— and a refund if an item isn’t as listed.', x: 2719.5, y: 684, size: 27, w: 502.2, font: medium,
    text: 'delivery — and a refund if it isn’t as listed.', coverWidth: 640 });
  if (g1.width > 620) console.warn('Guarantee line may be too wide:', g1.width);

  // 6. QR code card in the empty space under "Who we serve" (same card style as above it).
  const QR_URL = 'https://sriram-guni.github.io/relay-prototype/';
  const qrPng = await QRCode.toBuffer(QR_URL, { margin: 0, width: 1200, errorCorrectionLevel: 'M', color: { dark: NAVY, light: '#FFFFFF' } });
  const qr = await pdf.embedPng(qrPng);
  const card = { x: 90, top: 2046, w: 679, h: 250, r: 18 };
  const cy = PAGE_H - card.top;
  const { x: cxL, w: cw, h: ch, r } = card;
  p.drawSvgPath(
    `M${r} 0H${cw - r}A${r} ${r} 0 0 1 ${cw} ${r}V${ch - r}A${r} ${r} 0 0 1 ${cw - r} ${ch}H${r}A${r} ${r} 0 0 1 0 ${ch - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`,
    { x: cxL, y: cy, color: rgb(1, 1, 1) },
  );
  const qs = 190;
  const qx = cxL + 30;
  p.drawImage(qr, { x: qx, y: cy - ch / 2 - qs / 2, width: qs, height: qs });
  const label = toRgb([0x4a, 0x4e, 0x66]);
  const tx = qx + qs + 34;
  const maxW = cxL + cw - 28 - tx;
  const labelTracking = (213.4 - medium.widthOfTextAtSize('SELLERS · MAY', 24)) / 'SELLERS · MAY'.length;
  drawTracked('TRY IT NOW', { x: tx, y: cy - 62, size: 24, font: medium, color: label, tracking: labelTracking });
  p.drawText('Scan to open', { x: tx, y: cy - 112, size: 40, font: bold, color: toRgb([27, 31, 59]) });
  p.drawText('the live app', { x: tx, y: cy - 156, size: 40, font: bold, color: toRgb([27, 31, 59]) });
  const urlText = 'sriram-guni.github.io/relay-prototype';
  const urlSize = Math.min(24, (maxW / medium.widthOfTextAtSize(urlText, 24)) * 24);
  p.drawText(urlText, { x: tx, y: cy - 200, size: urlSize, font: medium, color: label });
  p.node.addAnnot(
    pdf.context.register(
      pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [cxL, cy - ch, cxL + cw, cy], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(QR_URL) } }),
    ),
  );
}

pdf.setTitle('Relay Trifold Poster (app screenshots)');
const outPdf = join(outDir, basename(input).replace(/\.pdf$/i, '').replace(/\s*\(\d+\)$/, '') + ' - App Screens.pdf');
writeFileSync(outPdf, await pdf.save());

/* ---------- 4. PNG preview of the finished poster ---------- */
const doc = await getDocument({ data: new Uint8Array(readFileSync(outPdf)), standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise;
const pg = await doc.getPage(1);
const vp = pg.getViewport({ scale: 1 });
const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
await pg.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
writeFileSync(outPdf.replace(/\.pdf$/, ' (preview).png'), canvas.toBuffer('image/png'));
console.log(`Saved ${outPdf}`);

/** Converts a WOFF 1.0 font to a plain TTF/OTF buffer (tables are just zlib-compressed). */
function woffToSfnt(woff) {
  const num = woff.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < num; i++) {
    const o = 44 + i * 20;
    const t = { tag: woff.subarray(o, o + 4), off: woff.readUInt32BE(o + 4), comp: woff.readUInt32BE(o + 8), orig: woff.readUInt32BE(o + 12), sum: woff.readUInt32BE(o + 16) };
    const raw = woff.subarray(t.off, t.off + t.comp);
    t.data = t.comp < t.orig ? inflateSync(raw) : raw;
    tables.push(t);
  }
  const pad = (n) => (n + 3) & ~3;
  let size = 12 + num * 16;
  tables.forEach((t) => (size += pad(t.orig)));
  const out = Buffer.alloc(size);
  out.writeUInt32BE(woff.readUInt32BE(4), 0); // sfnt flavor
  let p2 = 1;
  let e = 0;
  while (p2 * 2 <= num) (p2 *= 2), e++;
  out.writeUInt16BE(num, 4);
  out.writeUInt16BE(p2 * 16, 6);
  out.writeUInt16BE(e, 8);
  out.writeUInt16BE(num * 16 - p2 * 16, 10);
  let off = 12 + num * 16;
  tables.forEach((t, i) => {
    const d = 12 + i * 16;
    t.tag.copy(out, d);
    out.writeUInt32BE(t.sum, d + 4);
    out.writeUInt32BE(off, d + 8);
    out.writeUInt32BE(t.orig, d + 12);
    t.data.copy(out, off);
    off += pad(t.orig);
  });
  return out;
}

/** Renders page 1 of a PDF and returns its 2D canvas context (for sampling colors). */
async function renderPage(bytes, scale) {
  const d = await getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise;
  const pg = await d.getPage(1);
  const vp = pg.getViewport({ scale });
  const c = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = c.getContext('2d');
  await pg.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
  return ctx;
}
