import type { Bill } from '../api/types';
import { formatINR } from './currency';
import { paymentMethodLabel } from './status';

export interface InvoicePdfMeta {
  transactionId?: string;
  method?: string;
  tableNumber?: number;
  handledBy?: string | null;
}

/** Wraps raw baseline JPEG bytes into a single-page PDF 1.4 document with exact xref offsets. */
export function wrapJpegInPdf(
  jpegBytes: Uint8Array,
  imgWidth: number,
  imgHeight: number,
  pageWidthPt = 288,
): Uint8Array {
  const enc = new TextEncoder();
  const pageHeightPt = Number(((imgHeight / imgWidth) * pageWidthPt).toFixed(2));
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLength = 0;

  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    byteLength += bytes.length;
  };

  const startObj = (id: number) => {
    offsets[id] = byteLength;
    push(`${id} 0 obj\n`);
  };

  const contentStream = `q\n${pageWidthPt} 0 0 ${pageHeightPt} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = enc.encode(contentStream);

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  startObj(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  startObj(2);
  push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  startObj(3);
  push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] ` +
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
  );

  startObj(4);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
  );
  push(jpegBytes);
  push('\nendstream\nendobj\n');

  startObj(5);
  push(`<< /Length ${contentBytes.length} >>\nstream\n`);
  push(contentBytes);
  push('endstream\nendobj\n');

  const xrefOffset = byteLength;
  push(`xref\n0 ${offsets.length}\n`);
  push('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i += 1) {
    push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(byteLength);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function drawDashedRule(ctx: CanvasRenderingContext2D, x: number, y: number, width: number) {
  ctx.save();
  ctx.strokeStyle = '#c4b592';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();
  ctx.restore();
}

function renderReceiptCanvas(bill: Bill, meta?: InvoicePdfMeta): HTMLCanvasElement {
  const scale = 3; // ~288 DPI crisp thermal print output
  const width = 380;
  const padX = 28;
  const innerW = width - padX * 2;
  const bodyFont = '400 12.5px "Inter", "Segoe UI", Arial, sans-serif';
  const boldFont = '600 12.5px "Inter", "Segoe UI", Arial, sans-serif';

  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('Canvas 2D context unavailable');

  const metaRows: Array<[string, string]> = [
    ['Order', bill.orderId],
    ...(meta?.tableNumber !== undefined ? [['Table', `#${meta.tableNumber}`] as [string, string]] : []),
    ['Date', new Date().toLocaleString()],
    ...(meta?.transactionId ? [['Txn ID', meta.transactionId] as [string, string]] : []),
    ...(meta?.method ? [['Method', paymentMethodLabel(meta.method)] as [string, string]] : []),
    ...(meta?.handledBy ? [['Handled by', meta.handledBy] as [string, string]] : []),
  ];

  measure.font = bodyFont;
  const wrappedItems = bill.items.map((line) => ({
    lines: wrapText(measure, `${line.foodItem.name} × ${line.quantity}`, innerW - 92),
    amount: formatINR(line.subtotal),
  }));
  const itemHeight = wrappedItems.reduce((sum, entry) => sum + entry.lines.length * 18 + 6, 0);

  const height =
    34 + // top padding
    32 + // Restaurant OS brand
    24 + // Tax Invoice subtitle + gap
    18 + // dashed divider
    metaRows.length * 20 +
    20 + // dashed divider
    itemHeight +
    18 + // dashed divider
    3 * 22 + // subtotal, gst, discount
    42 + // solid rule + grand total
    46; // footer + bottom padding

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Subtle gold hairline at top edge
  ctx.fillStyle = '#d4af6a';
  ctx.fillRect(0, 0, width, 4);

  // Outer receipt frame
  ctx.strokeStyle = '#dfd6be';
  ctx.lineWidth = 1;
  ctx.strokeRect(10.5, 10.5, width - 21, height - 21);

  let y = 44;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#18130a';
  ctx.font = '600 26px "Cormorant Garamond", Georgia, serif';
  ctx.fillText('Restaurant OS', width / 2, y);

  y += 20;
  ctx.fillStyle = '#756442';
  ctx.font = '600 10px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.fillText('TAX INVOICE', width / 2, y);

  y += 18;
  drawDashedRule(ctx, padX, y, innerW);
  y += 18;

  for (const [label, value] of metaRows) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6b5c3e';
    ctx.font = bodyFont;
    ctx.fillText(label, padX, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#18130a';
    ctx.font = boldFont;
    ctx.fillText(value, padX + innerW, y);
    y += 20;
  }

  y += 2;
  drawDashedRule(ctx, padX, y, innerW);
  y += 18;

  for (const entry of wrappedItems) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#18130a';
    ctx.font = boldFont;
    ctx.fillText(entry.amount, padX + innerW, y);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#18130a';
    ctx.font = bodyFont;
    for (let i = 0; i < entry.lines.length; i += 1) {
      ctx.fillText(entry.lines[i], padX, y + i * 18);
    }
    y += entry.lines.length * 18 + 6;
  }

  y += 2;
  drawDashedRule(ctx, padX, y, innerW);
  y += 18;

  const totals: Array<[string, string]> = [
    ['Subtotal', formatINR(bill.subtotal)],
    ['GST (5%)', formatINR(bill.gst)],
    ['Discount', formatINR(bill.discount)],
  ];
  for (const [label, value] of totals) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#5f5136';
    ctx.font = bodyFont;
    ctx.fillText(label, padX, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#18130a';
    ctx.font = bodyFont;
    ctx.fillText(value, padX + innerW, y);
    y += 22;
  }

  ctx.strokeStyle = '#18130a';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(padX, y - 6);
  ctx.lineTo(padX + innerW, y - 6);
  ctx.stroke();

  y += 16;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#18130a';
  ctx.font = '700 15px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.fillText('Total', padX, y);

  ctx.textAlign = 'right';
  ctx.fillText(formatINR(bill.finalTotal), padX + innerW, y);

  y += 30;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#756442';
  ctx.font = '400 11px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.fillText('Thank you for dining with us.', width / 2, y);

  return canvas;
}

export async function downloadInvoicePdf(bill: Bill, meta?: InvoicePdfMeta): Promise<void> {
  if ('fonts' in document) {
    await document.fonts.ready.catch(() => {});
  }
  const canvas = renderReceiptCanvas(bill, meta);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('Failed to encode invoice image'))),
      'image/jpeg',
      0.94,
    );
  });
  const jpegBytes = new Uint8Array(await blob.arrayBuffer());
  const pdfBytes = wrapJpegInPdf(jpegBytes, canvas.width, canvas.height);
  const pdfBlob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(pdfBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `invoice_${bill.orderId}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
