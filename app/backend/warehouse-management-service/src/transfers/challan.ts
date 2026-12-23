import { assemblePdf, pdfText } from '../outbound/packing-docs';

export interface ChallanInput {
  challanNo: string;
  ewayBillNo: string | null;
  stnNo: string;
  from: string;
  to: string;
  vehicleNo: string | null;
  dispatchedAt: string;
  lines: { skuCode: string; skuName: string; batchNo: string | null; qty: number }[];
}

/**
 * Delivery challan for a stock transfer (Books stub, P9-BE-03): an A4 text page. Books will
 * issue the real challan and e-way bill; until then the WMS prints this copy to travel with
 * the goods. Values are left out (the floor handles it; Books holds the valuation).
 */
export function transferChallanPdf(c: ChallanInput): Buffer {
  const rows: [number, string, boolean][] = [
    [16, 'Delivery challan (stock transfer)', true],
    [10, `Challan ${c.challanNo}   STN ${c.stnNo}`, false],
    [10, `E-way bill ${c.ewayBillNo ?? 'not required'}`, false],
    [10, `From ${c.from}`, false],
    [10, `To   ${c.to}`, false],
    [10, `Vehicle ${c.vehicleNo ?? '-'}   Dispatched ${c.dispatchedAt}`, false],
    [10, ' ', false],
    [10, 'Qty      SKU                  Item                                     Batch', true],
    ...c.lines.map(
      (l) =>
        [
          10,
          `${String(l.qty).padEnd(8)} ${l.skuCode.padEnd(20).slice(0, 20)} ${l.skuName.padEnd(40).slice(0, 40)} ${l.batchNo ?? ''}`,
          false,
        ] as [number, string, boolean],
    ),
    [10, ' ', false],
    [9, 'Not for sale. Movement of own goods between locations.', false],
  ];
  const pages: string[] = [];
  for (let i = 0; i < rows.length; i += 60) {
    let y = 800;
    pages.push(
      rows
        .slice(i, i + 60)
        .map(([size, text, bold]) => {
          const op = `BT /${bold ? 'F2' : 'F1'} ${size} Tf 40 ${y} Td (${pdfText(text)}) Tj ET`;
          y -= size + 4;
          return op;
        })
        .join('\n'),
    );
  }
  return assemblePdf(pages, 595, 842);
}
