import {
  buildEwayPayload,
  buildIrpPayload,
  canCancelEway,
  canCancelIrn,
  canExtend,
  DocLine,
  EDocument,
  EwayInput,
  irnFor,
  pincodeMatchesState,
  validateEDocument,
  validateEway,
  validityDays,
  validUntil,
} from './einvoice-rules';

const line = (over: Partial<DocLine> = {}): DocLine => ({
  description: 'Face serum 30 ml',
  hsnSac: '33049910',
  isService: false,
  quantity: 10,
  unit: 'pcs',
  unitPricePaise: 5_000_00,
  discountPaise: 0,
  taxablePaise: 50_000_00,
  rateBp: 1800,
  igstPaise: 9_000_00,
  cgstPaise: 0,
  sgstPaise: 0,
  cessPaise: 0,
  ...over,
});
const doc = (over: Partial<EDocument> = {}): EDocument => ({
  kind: 'invoice',
  number: 'INV/26-27/00007',
  date: '2026-11-07',
  treatment: 'b2b',
  reverseCharge: false,
  placeOfSupply: '29',
  seller: {
    gstin: '27AAACG1234K1ZM',
    legalName: 'Glow Labs Pvt Ltd',
    line1: 'Plot 4, MIDC',
    city: 'Pune',
    pincode: '411019',
    stateCode: '27',
  },
  buyer: {
    gstin: '29AABCB5678M1ZX',
    legalName: 'Beauty Mart Pvt Ltd',
    line1: '12 MG Road',
    city: 'Bengaluru',
    pincode: '560001',
    stateCode: '29',
  },
  lines: [line()],
  roundOffPaise: 0,
  totalPaise: 59_000_00,
  ...over,
});

describe('e-invoice', () => {
  it('builds the IRP 1.1 JSON', () => {
    const p = buildIrpPayload(doc());
    expect(p).toMatchObject({
      Version: '1.1',
      TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
      DocDtls: { Typ: 'INV', No: 'INV/26-27/00007', Dt: '07/11/2026' },
      SellerDtls: { Gstin: '27AAACG1234K1ZM', Pin: 411019, Stcd: '27', Loc: 'Pune' },
      BuyerDtls: { Gstin: '29AABCB5678M1ZX', Pos: '29', Pin: 560001, Stcd: '29' },
      ValDtls: { AssVal: 50000, IgstVal: 9000, CgstVal: 0, TotInvVal: 59000 },
    });
    expect((p.ItemList as Array<Record<string, unknown>>)[0]).toMatchObject({
      SlNo: '1',
      IsServc: 'N',
      HsnCd: '33049910',
      Qty: 10,
      Unit: 'PCS',
      UnitPrice: 5000,
      AssAmt: 50000,
      GstRt: 18,
      IgstAmt: 9000,
      TotItemVal: 59000,
    });
  });

  it('credit notes refer to the invoice; exports go to URP / 96', () => {
    const cn = buildIrpPayload(
      doc({
        kind: 'credit_note',
        number: 'CN/26-27/00001',
        original: { number: 'INV/26-27/00007', date: '2026-11-07' },
      }),
    );
    expect(cn).toMatchObject({
      DocDtls: { Typ: 'CRN' },
      RefDtls: { PrecDocDtls: [{ InvNo: 'INV/26-27/00007', InvDt: '07/11/2026' }] },
    });
    const exp = buildIrpPayload(
      doc({
        treatment: 'export_under_lut',
        placeOfSupply: '96',
        buyer: { gstin: null, legalName: 'Glow Inc', stateCode: '96' },
      }),
    );
    expect(exp).toMatchObject({
      TranDtls: { SupTyp: 'EXPWOP' },
      BuyerDtls: { Gstin: 'URP', Pin: 999999, Stcd: '96' },
    });
  });

  it('catches the usual IRP failures with guidance', () => {
    const issues = validateEDocument(
      doc({
        buyer: {
          gstin: null,
          legalName: 'Beauty Mart',
          line1: 'x',
          city: 'Pune',
          pincode: '560001',
          stateCode: '27',
        },
        lines: [
          line({ hsnSac: '3304' }),
          line({ hsnSac: '12AB' }),
          line({ isService: true, hsnSac: '330499' }),
        ],
      }),
      6,
    );
    expect(issues.map((i) => i.code)).toEqual([
      'einv.buyer_gstin',
      'einv.buyer_pin_state',
      'einv.hsn_digits',
      'einv.hsn',
      'einv.sac',
    ]);
    expect(issues[1].guidance).toMatch(/PIN outside the state/);
    expect(validateEDocument(doc(), 6)).toEqual([]);
  });

  it('knows which state a PIN belongs to, roughly', () => {
    expect(pincodeMatchesState('411019', '27')).toBe(true);
    expect(pincodeMatchesState('560001', '27')).toBe(false);
    expect(pincodeMatchesState('999999', '27')).toBeNull();
  });

  it('computes the IRN like the IRP and allows cancelling for 24 hours only', () => {
    const irn = irnFor('27AAACG1234K1ZM', '2026-27', 'INV', 'INV/26-27/00007');
    expect(irn).toMatch(/^[0-9a-f]{64}$/);
    expect(irnFor('27AAACG1234K1ZM', '2026-27', 'INV', 'inv/26-27/00007')).toBe(irn);
    const ack = new Date('2026-11-07T10:00:00Z');
    expect(canCancelIrn(ack, new Date('2026-11-08T09:00:00Z'), false)).toBeNull();
    expect(canCancelIrn(ack, new Date('2026-11-08T11:00:00Z'), false)).toMatch(/credit note/);
    expect(canCancelIrn(ack, new Date('2026-11-07T11:00:00Z'), true)).toMatch(/e-way bill first/);
  });
});

describe('e-way bill', () => {
  const ewb = (over: Partial<EwayInput> = {}): EwayInput => ({
    documentKind: 'invoice',
    number: 'INV/26-27/00007',
    date: '2026-11-07',
    seller: doc().seller,
    buyer: doc().buyer,
    lines: [line()],
    totalPaise: 59_000_00,
    distanceKm: 840,
    transportMode: 'road',
    vehicleType: 'regular',
    vehicleNo: 'MH12AB1234',
    ...over,
  });

  it('gives a day per 200 km (20 km over-dimensional), to midnight IST of the last day', () => {
    expect(validityDays(150, 'regular')).toBe(1);
    expect(validityDays(840, 'regular')).toBe(5);
    expect(validityDays(45, 'odc')).toBe(3);
    // Generated 7 Nov 10:00 IST, 150 km → valid until 8 Nov 23:59:59 IST.
    expect(validUntil(new Date('2026-11-07T04:30:00Z'), 150, 'regular').toISOString()).toBe(
      '2026-11-08T18:29:59.000Z',
    );
  });

  it('extends only near expiry and cancels only within 24 hours', () => {
    const until = new Date('2026-11-08T18:29:59Z');
    expect(canExtend(until, new Date('2026-11-08T12:00:00Z'))).toBeNull();
    expect(canExtend(until, new Date('2026-11-08T05:00:00Z'))).toMatch(/8 hours before/);
    expect(canExtend(until, new Date('2026-11-09T05:00:00Z'))).toMatch(/new e-way bill/);
    expect(
      canCancelEway(new Date('2026-11-07T04:30:00Z'), new Date('2026-11-08T05:00:00Z')),
    ).toMatch(/24 hours/);
  });

  it('checks Part B, vehicle number and transport documents', () => {
    expect(validateEway(ewb())).toEqual([]);
    expect(validateEway(ewb({ vehicleNo: null })).map((i) => i.code)).toEqual(['ewb.part_b']);
    expect(validateEway(ewb({ vehicleNo: 'MH 12 X' })).map((i) => i.code)).toEqual([
      'ewb.vehicle_no',
    ]);
    expect(
      validateEway(ewb({ transportMode: 'rail', vehicleNo: null })).map((i) => i.code),
    ).toEqual(['ewb.transport_doc']);
  });

  it('builds the bulk JSON with IGST rates between states', () => {
    const p = buildEwayPayload(ewb({ vehicleNo: 'mh-12-ab-1234' }));
    const bill = (p.billLists as Array<Record<string, unknown>>)[0];
    expect(bill).toMatchObject({
      supplyType: 'O',
      docType: 'INV',
      docDate: '07/11/2026',
      fromPincode: 411019,
      toPincode: 560001,
      toStateCode: 29,
      transMode: '1',
      transDistance: '840',
      vehicleNo: 'MH12AB1234',
      igstValue: 9000,
      totInvValue: 59000,
    });
    expect((bill.itemList as Array<Record<string, unknown>>)[0]).toMatchObject({
      hsnCode: 33049910,
      igstRate: 18,
      cgstRate: 0,
    });
  });
});
