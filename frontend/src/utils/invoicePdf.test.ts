import { describe, expect, it } from 'vitest';
import { wrapJpegInPdf } from './invoicePdf';

describe('wrapJpegInPdf', () => {
  it('builds a valid PDF 1.4 container with exact xref offsets and embedded JPEG stream', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const pdf = wrapJpegInPdf(fakeJpeg, 1140, 1800, 288);
    const text = new TextDecoder('latin1').decode(pdf);

    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain(`/Length ${fakeJpeg.length}`);
    expect(text).toContain('/Width 1140 /Height 1800');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);

    // Verify startxref points directly to the xref table
    const match = text.match(/startxref\n(\d+)\n%%EOF/);
    expect(match).not.toBeNull();
    const xrefPos = Number(match![1]);
    expect(text.slice(xrefPos, xrefPos + 5)).toBe('xref\n');

    // Verify every object offset points to its "<id> 0 obj" header
    const xrefLines = text.slice(xrefPos).split('\n').slice(3, 8);
    xrefLines.forEach((line, idx) => {
      const objOffset = Number(line.slice(0, 10));
      expect(text.slice(objOffset, objOffset + 7)).toBe(`${idx + 1} 0 obj`);
    });
  });
});
