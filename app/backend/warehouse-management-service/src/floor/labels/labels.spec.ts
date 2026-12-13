import { LabelContent, renderPdf, renderZpl } from './labels';

const label: LabelContent = {
  title: 'A-01-01-01',
  lines: ['BLR-01 / Zone PICK', 'Fragile ^ handle'],
  barcode: 'A-01-01-01',
  vars: { location: 'BLR-01' },
};

describe('label rendering (P6-BE-06)', () => {
  it('fills the default ZPL and strips ZPL control characters from data', () => {
    const zpl = renderZpl([label, { ...label, title: 'A-01-01-02', barcode: 'A-01-01-02' }], 'bin');
    expect(zpl.split('\n')).toHaveLength(2);
    expect(zpl).toContain('^FDA-01-01-01^FS');
    expect(zpl).toContain('^BCN,90,N,N,N^FDA-01-01-01^FS');
    expect(renderZpl([label], 'sku')).toContain('^FDFragile   handle^FS');
  });

  it('uses an organisation template when there is one', () => {
    expect(renderZpl([label], 'bin', '^XA^FD{{location}}|{{title}}^FS^XZ')).toBe(
      '^XA^FDBLR-01|A-01-01-01^FS^XZ',
    );
  });

  it('writes a valid PDF with one page per label and a correct cross-reference table', () => {
    const pdf = renderPdf([label, label]).toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf).toContain('/Count 2');
    expect(pdf).toContain('(A-01-01-01) Tj');
    // Every xref offset points at the start of its object.
    const xrefAt = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    const offsets = pdf
      .slice(xrefAt)
      .split('\n')
      .filter((l) => / 00000 n $/.test(l))
      .map((l) => Number(l.slice(0, 10)));
    offsets.forEach((offset, i) => expect(pdf.startsWith(`${i + 1} 0 obj\n`, offset)).toBe(true));
  });
});
