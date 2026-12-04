// Exports DEMO.md and PITCH.md as styled PDF and Word (.docx) handouts into ./handouts.
// Run with: node scripts/docs-export.mjs
import { marked } from 'marked';
import { chromium } from 'playwright-core';
import {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, Packer, PageNumber, Paragraph, ShadingType,
  Table, TableCell, TableRow, TextRun, WidthType,
} from 'docx';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const OUT = 'handouts';
mkdirSync(OUT, { recursive: true });
const DOCS = [
  { src: 'PITCH.md', name: 'Relay - Pitch Script' },
  { src: 'DEMO.md', name: 'Relay - Demo Guide' },
];
const NAVY = '1B1F3B';
const ORANGE = 'B8461A';
const MUTED = '5A5E73';

/* ------------------------------ PDF ------------------------------ */
const font = (f) => pathToFileURL(`node_modules/${f}`).href;
const CSS = `
@font-face { font-family: SG; src: url(${font('@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2')}); font-weight: 700; }
@font-face { font-family: SG; src: url(${font('@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff2')}); font-weight: 500; }
@font-face { font-family: DM; src: url(${font('@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2')}); font-weight: 100 900; }
@page { size: Letter; margin: 0.7in 0.75in 0.8in; }
body { font: 10.5pt/1.5 DM, system-ui, sans-serif; color: #1B1F3B; }
.brand { display:flex; align-items:center; gap:10px; margin-bottom: 18px; padding-bottom: 12px; border-bottom: 2px solid #E8632B; }
.brand svg { width: 28px; height: 28px; }
.brand b { font: 700 18pt SG; letter-spacing: -0.03em; }
.brand span { margin-left:auto; color:#5A5E73; font-size: 9pt; }
h1 { font: 700 22pt/1.15 SG; letter-spacing: -0.02em; margin: 0 0 6px; }
h2 { font: 700 13pt SG; color: #B8461A; text-transform: uppercase; letter-spacing: 0.06em; margin: 22px 0 6px; break-after: avoid; }
h3 { font: 700 12.5pt SG; margin: 18px 0 4px; break-after: avoid; }
p { margin: 6px 0; }
em { color: #5A5E73; }
blockquote { margin: 8px 0; padding: 8px 14px; background: #FCEBE2; border-left: 3px solid #E8632B; border-radius: 6px; break-inside: avoid; }
blockquote p { margin: 4px 0; }
ul, ol { margin: 6px 0; padding-left: 20px; }
li { margin: 3px 0; }
table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 9.5pt; break-inside: avoid; }
th { text-align: left; background: #1B1F3B; color: #fff; font-weight: 600; padding: 6px 8px; }
td { border-bottom: 1px solid #E2DACB; padding: 6px 8px; vertical-align: top; }
hr { border: 0; border-top: 1px solid #E2DACB; margin: 18px 0; }
code { font-size: 9.5pt; }
`;
const MARK = `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#E8632B"/><g stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M13 18.5h21M28.5 13l5.5 5.5-5.5 5.5"/><path d="M35 29.5H14M19.5 24 14 29.5l5.5 5.5"/></g></svg>`;

let browser;
try {
  browser = await chromium.launch({ channel: 'msedge' });
} catch {
  browser = await chromium.launch({ channel: 'chrome' });
}
const page = await browser.newPage();
for (const d of DOCS) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
    <div class="brand">${MARK}<b>Relay</b><span>TE 200 Idea Fair · Aadi Sanjay · Sriram Guni · Emmett Qin</span></div>
    ${marked.parse(readFileSync(d.src, 'utf8'))}</body></html>`;
  const tmp = `${OUT}/.${d.src}.html`;
  writeFileSync(tmp, html);
  await page.goto(pathToFileURL(tmp).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: `${OUT}/${d.name}.pdf`,
    format: 'Letter',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: `<div style="font:8px sans-serif;color:#8C8577;width:100%;text-align:center">${d.name} · Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
    margin: { top: '0.7in', bottom: '0.8in', left: '0.75in', right: '0.75in' },
  });
  console.log(`✓ ${d.name}.pdf`);
}
await browser.close();

/* ------------------------------ DOCX ------------------------------ */
// Inline tokens (bold, italic, code, links) → TextRuns
function runs(tokens, style = {}) {
  const out = [];
  for (const t of tokens ?? []) {
    if (t.type === 'strong') out.push(...runs(t.tokens, { ...style, bold: true }));
    else if (t.type === 'em') out.push(...runs(t.tokens, { ...style, italics: true, color: MUTED }));
    else if (t.type === 'codespan') out.push(new TextRun({ ...style, text: decode(t.text), font: 'Consolas' }));
    else if (t.type === 'link') out.push(...runs(t.tokens, { ...style, color: ORANGE, underline: {} }));
    else if (t.type === 'br') out.push(new TextRun({ break: 1 }));
    else if (t.tokens) out.push(...runs(t.tokens, style));
    else out.push(new TextRun({ ...style, text: decode(t.text ?? t.raw ?? '') }));
  }
  return out;
}
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function blocks(tokens, ctx = {}) {
  const out = [];
  for (const t of tokens) {
    switch (t.type) {
      case 'heading':
        out.push(new Paragraph({
          heading: [HeadingLevel.TITLE, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][Math.min(t.depth, 3) - (t.depth === 1 ? 1 : 1)] ?? HeadingLevel.HEADING_3,
          children: runs(t.tokens),
          spacing: { before: t.depth === 1 ? 0 : 280, after: 100 },
        }));
        break;
      case 'paragraph':
        out.push(new Paragraph({
          children: runs(t.tokens),
          spacing: { after: 120 },
          ...(ctx.quote ? { shading: { type: ShadingType.CLEAR, fill: 'FCEBE2' }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'E8632B', space: 8 } }, indent: { left: 200 } } : {}),
        }));
        break;
      case 'blockquote':
        out.push(...blocks(t.tokens, { ...ctx, quote: true }));
        break;
      case 'list':
        t.items.forEach((it, i) => {
          const inner = it.tokens.flatMap((x) => (x.type === 'text' || x.type === 'paragraph' ? runs(x.tokens ?? [{ type: 'text', text: x.text }]) : []));
          out.push(new Paragraph({
            children: t.ordered ? [new TextRun({ text: `${(t.start || 1) + i}. ` }), ...inner] : inner,
            bullet: t.ordered ? undefined : { level: 0 },
            indent: t.ordered ? { left: 360, hanging: 260 } : undefined,
            spacing: { after: 60 },
          }));
          out.push(...blocks(it.tokens.filter((x) => x.type === 'list'), ctx));
        });
        break;
      case 'table': {
        const cols = t.header.length;
        const cell = (c, head) => new TableCell({
          children: [new Paragraph({ children: runs(c.tokens, head ? { bold: true, color: 'FFFFFF' } : {}) })],
          shading: head ? { type: ShadingType.CLEAR, fill: NAVY } : undefined,
          margins: { top: 80, bottom: 80, left: 100, right: 100 },
        });
        out.push(new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [new TableRow({ tableHeader: true, children: t.header.map((c) => cell(c, true)) }), ...t.rows.map((r) => new TableRow({ children: r.map((c) => cell(c, false)) }))],
          columnWidths: Array(cols).fill(Math.floor(9360 / cols)),
        }));
        out.push(new Paragraph({ text: '' }));
        break;
      }
      case 'hr':
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'E2DACB', space: 4 } }, spacing: { after: 160 } }));
        break;
      case 'space':
        break;
      default:
        if (t.tokens) out.push(new Paragraph({ children: runs(t.tokens) }));
    }
  }
  return out;
}

for (const d of DOCS) {
  const tokens = marked.lexer(readFileSync(d.src, 'utf8'));
  const doc = new Document({
    creator: 'Relay team',
    title: d.name,
    styles: {
      default: { document: { run: { font: 'Calibri', size: 21, color: NAVY } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', run: { size: 44, bold: true, color: NAVY, font: 'Calibri' } },
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', run: { size: 26, bold: true, color: ORANGE, allCaps: true, characterSpacing: 20 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', run: { size: 25, bold: true, color: NAVY } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', run: { size: 23, bold: true, color: NAVY } },
      ],
    },
    sections: [{
      properties: { page: { margin: { top: 1000, bottom: 1000, left: 1080, right: 1080 } } },
      footers: {
        default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${d.name} · Page `, size: 16, color: '8C8577' }), new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '8C8577' })] })] }),
      },
      children: [
        new Paragraph({ children: [new TextRun({ text: 'Relay', bold: true, size: 30, color: 'E8632B' }), new TextRun({ text: '   TE 200 Idea Fair · Aadi Sanjay · Sriram Guni · Emmett Qin', size: 17, color: MUTED })], spacing: { after: 240 }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: 'E8632B', space: 6 } } }),
        ...blocks(tokens),
      ],
    }],
  });
  writeFileSync(`${OUT}/${d.name}.docx`, await Packer.toBuffer(doc));
  console.log(`✓ ${d.name}.docx`);
}
