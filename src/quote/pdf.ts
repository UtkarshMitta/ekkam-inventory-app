import { jsPDF } from 'jspdf';
import type { QuoteView } from '../lib/quoteView';

const GOLD: [number, number, number] = [163, 130, 63];
const GOLD_DARK: [number, number, number] = [125, 98, 48];
const GOLD_SOFT: [number, number, number] = [246, 240, 228];
const INK: [number, number, number] = [35, 32, 27];
const MUTED: [number, number, number] = [122, 116, 106];
const LINE: [number, number, number] = [231, 220, 197];

let assets: Promise<{ regular: string; semibold: string; logo: string }> | null = null;

async function toBase64(url: string) {
  const buf = await (await fetch(url)).arrayBuffer();
  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Fonts and logo are bundled and cached by the service worker, so this works offline. */
function loadAssets() {
  assets ??= Promise.all([
    toBase64(`${import.meta.env.BASE_URL}fonts/NotoSans_400Regular.ttf`),
    toBase64(`${import.meta.env.BASE_URL}fonts/NotoSans_600SemiBold.ttf`),
    toBase64(`${import.meta.env.BASE_URL}brand/logo-pdf.png`),
  ]).then(([regular, semibold, logo]) => ({ regular, semibold, logo }));
  assets.catch(() => (assets = null));
  return assets;
}

export async function quotePdf(v: QuoteView): Promise<Blob> {
  const a = await loadAssets();
  // Noto Sans has the ₹ sign; jsPDF's built-in fonts don't.
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.addFileToVFS('NotoSans-Regular.ttf', a.regular);
  doc.addFont('NotoSans-Regular.ttf', 'Noto', 'normal');
  doc.addFileToVFS('NotoSans-SemiBold.ttf', a.semibold);
  doc.addFont('NotoSans-SemiBold.ttf', 'Noto', 'bold');

  const W = 210;
  const M = 20;
  const right = W - M;
  let y = 14;

  const font = (weight: 'normal' | 'bold', size: number, color = INK) => {
    doc.setFont('Noto', weight);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const ensure = (h: number) => {
    if (y + h > 280) {
      doc.addPage();
      y = 20;
    }
  };

  doc.addImage(a.logo, 'PNG', W / 2 - 16, y, 32, 32, 'logo', 'FAST');
  y += 36;
  if (v.companyLine) {
    font('normal', 9, MUTED);
    doc.text(v.companyLine, W / 2, y, { align: 'center' });
    y += 4;
  }

  y += 4;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(M, y, right, y);
  font('bold', 11, GOLD_DARK);
  doc.setCharSpace(2.2);
  doc.text('QUOTATION', W / 2, y + 6.5, { align: 'center' });
  doc.setCharSpace(0);
  doc.line(M, y + 10, right, y + 10);
  y += 18;

  // Meta: quote details on the left, client on the right.
  const left: [string, string][] = [['Quote no.', v.number]];
  if (v.date) left.push(['Date', v.date]);
  left.push(['Prepared by', v.preparedBy]);
  const rightCol = v.client.map((c) => [c.label, c.value] as [string, string]);
  const colW = (right - M) / 2 - 4;
  let ly = y;
  let ry = y;
  for (const [k, val] of left) {
    font('normal', 9, MUTED);
    doc.text(k, M, ly);
    font('normal', 10);
    doc.text(val, M + 24, ly);
    ly += 5.5;
  }
  for (const [k, val] of rightCol) {
    font('normal', 9, MUTED);
    doc.text(k, M + colW + 8, ry);
    font('normal', 10);
    const lines = doc.splitTextToSize(val, colW - 20) as string[];
    doc.text(lines, M + colW + 28, ry);
    ry += 5.5 * Math.max(1, lines.length);
  }
  y = Math.max(ly, ry) + 6;

  for (const s of v.sections) {
    ensure(16);
    font('bold', 9, GOLD_DARK);
    doc.setCharSpace(0.8);
    doc.text(s.title.toUpperCase(), M, y);
    doc.setCharSpace(0);
    y += 3;
    doc.setDrawColor(...GOLD);
    doc.setLineWidth(0.4);
    doc.line(M, y, right, y);
    y += 5.5;
    for (const r of s.rows) {
      const label = r.qty ? `${r.label}  × ${r.qty}` : r.label;
      const lines = doc.splitTextToSize(label, right - M - 40) as string[];
      ensure(lines.length * 5 + 3);
      font('normal', 10.5);
      doc.text(lines, M, y);
      if (r.amount) doc.text(r.amount, right, y, { align: 'right' });
      y += lines.length * 5 + 1;
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.15);
      doc.setLineDashPattern([0.8, 0.8], 0);
      doc.line(M, y - 2.6, right, y - 2.6);
      doc.setLineDashPattern([], 0);
      y += 2.5;
    }
    y += 3;
  }

  if (v.totals.length) {
    const h = v.totals.length * 7 + 6;
    ensure(h + 4);
    y += 2;
    doc.setFillColor(...GOLD_SOFT);
    doc.roundedRect(M, y, right - M, h, 2, 2, 'F');
    let ty = y + 8;
    v.totals.forEach((t, i) => {
      const last = i === v.totals.length - 1;
      font('bold', last ? 12 : 10.5, last ? GOLD_DARK : INK);
      doc.text(t.label, M + 5, ty);
      doc.text(t.value, right - 5, ty, { align: 'right' });
      ty += 7;
    });
    y += h + 6;
  }

  if (v.footer) {
    ensure(12);
    font('normal', 9, MUTED);
    doc.text(doc.splitTextToSize(v.footer, right - M) as string[], W / 2, y + 4, { align: 'center' });
  }

  return doc.output('blob');
}

export function pdfFileName(v: QuoteView) {
  const client = v.client.find((c) => c.label === 'Client' || c.label === 'Company')?.value ?? '';
  const safe = client.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');
  return `Ekkam-Quote-${v.number}${safe ? '-' + safe : ''}.pdf`;
}
