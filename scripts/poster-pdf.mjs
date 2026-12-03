// Builds a copy of the trifold poster PDF with the three "Prototype Preview"
// phone mockups replaced by real screenshots of the app.
// Usage: node scripts/poster-pdf.mjs "<input poster.pdf>" [output folder]
// Everything else on the poster is left untouched (screenshots are layered on top).
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { PDFDocument, PDFString, rgb, setCharacterSpacing } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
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
await page.getByRole('button', { name: 'Claim for move-in day' }).click();
await page.getByRole('radio', { name: 'Friday, Aug 20, 2027' }).click();
await page.getByRole('button', { name: /^Confirm for/ }).click();
await page.getByText("It's yours!").waitFor();
await page.getByRole('dialog').getByRole('button', { name: 'Keep browsing' }).click();
await page.locator('#screen-discover [data-listing="l-lamp-nugent"]').click();
await page.getByRole('button', { name: 'Claim for move-in day' }).click();
await page.getByRole('radio', { name: 'Saturday, Aug 21, 2027' }).click();
await page.getByRole('button', { name: /^Confirm for/ }).click();
await page.getByRole('dialog').getByRole('button', { name: 'View my claims' }).click();
const lamp = page.locator('article', { hasText: 'Adjustable Desk Lamp' });
await lamp.getByRole('button', { name: 'Confirm pickup' }).click();
await page.getByRole('button', { name: 'Yes, I have it' }).click();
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
