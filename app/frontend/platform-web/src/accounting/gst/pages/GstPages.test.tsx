import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { renderWithEntity } from '../../test/renderWithEntity';
import * as taxApi from '../../tax/taxApi';
import { GstRegistration } from '../../tax/taxTypes';
import * as api from '../gstApi';
import { CalendarRow, EDocRow, GstReturn, Gstr2bView, TdsPayableRow } from '../gstTypes';
import { EInvoicesPage } from './EInvoicesPage';
import { FilingCalendarPage } from './FilingCalendarPage';
import { Gstr1Page } from './Gstr1Page';
import { Gstr2bPage } from './Gstr2bPage';
import { Gstr3bPage } from './Gstr3bPage';
import { TdsChallansPage } from './TdsChallansPage';

vi.mock('../gstApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../gstApi')>()),
  listReturns: vi.fn(),
  getReturn: vi.fn(),
  prepareGstr1: vi.fn(),
  prepareGstr3b: vi.fn(),
  markFiled: vi.fn(),
  filingCalendar: vi.fn(),
  get2b: vi.fn(),
  act2b: vi.fn(),
  gspStatus: vi.fn(),
  listEDocs: vi.fn(),
  generateIrn: vi.fn(),
  tdsPayable: vi.fn(),
  listChallans: vi.fn(),
  createChallan: vi.fn(),
}));
vi.mock('../../tax/taxApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../tax/taxApi')>()),
  listGstRegistrations: vi.fn(),
}));
vi.mock('../../banking/bankingApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../banking/bankingApi')>()),
  listBankAccounts: vi
    .fn()
    .mockResolvedValue([
      { id: 'b1', accountId: 'bank-ledger', name: 'HDFC Current', isActive: true },
    ]),
}));

const REG = {
  id: 'reg-1',
  entityId: 'ent-1',
  gstin: '27AAACG1234K1ZM',
  legalName: 'Glow Labs Private Limited',
  tradeName: 'Glow Labs',
  stateCode: '27',
  registrationType: 'regular',
  filingFrequency: 'monthly',
  effectiveFrom: '2026-04-01',
  isPrimary: true,
  isActive: true,
  itcStrict: true,
} as GstRegistration;

const heads = (igst = 0, cgst = 0, sgst = 0) => ({
  igstPaise: igst,
  cgstPaise: cgst,
  sgstPaise: sgst,
  cessPaise: 0,
});
const gstr1 = (over: Partial<GstReturn> = {}): GstReturn =>
  ({
    id: 'ret-1',
    entityId: 'ent-1',
    gstRegistrationId: 'reg-1',
    gstin: REG.gstin,
    returnType: 'gstr1',
    period: '2026-11',
    periodFrom: '2026-11-01',
    periodTo: '2026-11-30',
    status: 'prepared',
    dueDate: '2026-12-11',
    summary: {
      totals: { taxablePaise: 1_00_000_00, ...heads(0, 9_000_00, 9_000_00) },
      sections: [
        {
          key: 'b2b',
          table: '4A, 4B, 6B, 6C',
          label: 'B2B',
          totals: { count: 1, taxablePaise: 1_00_000_00, ...heads(0, 9_000_00, 9_000_00) },
        },
        {
          key: 'hsn',
          table: '12',
          label: 'HSN summary',
          totals: { count: 1, taxablePaise: 1_00_000_00, ...heads(0, 9_000_00, 9_000_00) },
        },
      ],
    },
    payload: {},
    documentIds: ['inv-1'],
    issues: [
      {
        level: 'warning',
        code: 'gstr1.hsn_digits',
        message: 'INV/26-27/00001: HSN 3304 has fewer than 6 digits',
      },
    ],
    preparedAt: '2026-12-10T10:00:00Z',
    preparedBy: 'satyam',
    filedOn: null,
    arn: null,
    filedBy: null,
    journalId: null,
    sections: [
      {
        id: 's1',
        section: 'b2b',
        rows: [
          {
            id: 'inv-1',
            number: 'INV/26-27/00001',
            date: '2026-11-03',
            party: 'Beauty Mart',
            gstin: '27AABCB5678M1ZX',
            placeOfSupply: '27',
            valuePaise: 1_18_000_00,
            taxablePaise: 1_00_000_00,
            cgstPaise: 9_000_00,
            sgstPaise: 9_000_00,
          },
        ],
        documentIds: ['inv-1'],
        taxablePaise: 1_00_000_00,
        taxPaise: 18_000_00,
      },
    ],
    ...over,
  }) as GstReturn;

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(taxApi.listGstRegistrations).mockResolvedValue([REG]);
  vi.mocked(api.gspStatus).mockResolvedValue({
    mode: 'mock',
    direct: true,
    note: 'TEST mode: IRNs are NOT valid.',
  });
});
afterEach(cleanup);

it('GSTR-1: prepare, see the tables and warnings, mark filed with the ARN', async () => {
  vi.mocked(api.listReturns).mockResolvedValue([]);
  vi.mocked(api.prepareGstr1).mockResolvedValue(gstr1());
  vi.mocked(api.markFiled).mockResolvedValue(
    gstr1({ status: 'filed', arn: 'AA271126001234X', filedOn: '2026-12-11' }),
  );
  renderWithEntity(<Gstr1Page />);
  await waitFor(() => expect(screen.getByText(/is not prepared yet/)).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Prepare GSTR-1' }));
  expect(await screen.findByRole('link', { name: 'INV/26-27/00001' })).toHaveAttribute(
    'href',
    '/accounting/invoices/inv-1',
  );
  expect(vi.mocked(api.prepareGstr1).mock.calls[0][0]).toBe('reg-1');
  expect(screen.getByText('1 warning to check')).toBeInTheDocument();
  expect(screen.getByText(/Download the JSON and upload it/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Mark as filed' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/ARN/), { target: { value: 'bad' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as filed' }));
  expect(await within(dialog).findByText(/14–15 letters and digits/)).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText(/ARN/), { target: { value: 'aa271126001234x' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as filed' }));
  expect(await screen.findByText(/are locked/)).toBeInTheDocument();
  expect(vi.mocked(api.markFiled).mock.calls[0][1]).toMatchObject({ arn: 'AA271126001234X' });
});

it('GSTR-3B: shows the set-off and the cash to pay; filing asks for the bank', async () => {
  const ret = gstr1({
    id: 'ret-3',
    returnType: 'gstr3b',
    dueDate: '2026-12-20',
    summary: {
      input: {
        outwardTaxable: { taxablePaise: 1_00_000_00, ...heads(0, 9_000_00, 9_000_00) },
        outwardZeroRated: { taxablePaise: 0, ...heads() },
        outwardNilExemptPaise: 0,
        inwardRcm: { taxablePaise: 10_000_00, ...heads(1_800_00) },
        outwardNonGstPaise: 0,
        interStateUnregistered: [],
        itc: {
          importGoods: heads(),
          importServices: heads(),
          rcm: heads(1_800_00),
          isd: heads(),
          other: heads(0, 2_000_00, 2_000_00),
        },
        reversals: { rules: heads(), others: heads() },
        ineligible: { section17_5: heads(), others: heads() },
        exemptInward: { interPaise: 0, intraPaise: 0 },
        openingCredit: heads(),
        interest: heads(),
        lateFee: heads(),
      },
      result: {
        netItc: heads(1_800_00, 2_000_00, 2_000_00),
        creditAvailable: heads(1_800_00, 2_000_00, 2_000_00),
        outwardTax: heads(0, 9_000_00, 9_000_00),
        utilisation: [
          {
            head: 'igst',
            liabilityPaise: 0,
            fromIgstPaise: 0,
            fromCgstPaise: 0,
            fromSgstPaise: 0,
            fromCessPaise: 0,
            cashPaise: 0,
          },
          {
            head: 'cgst',
            liabilityPaise: 9_000_00,
            fromIgstPaise: 1_800_00,
            fromCgstPaise: 2_000_00,
            fromSgstPaise: 0,
            fromCessPaise: 0,
            cashPaise: 5_200_00,
          },
          {
            head: 'sgst',
            liabilityPaise: 9_000_00,
            fromIgstPaise: 0,
            fromCgstPaise: 0,
            fromSgstPaise: 2_000_00,
            fromCessPaise: 0,
            cashPaise: 7_000_00,
          },
          {
            head: 'cess',
            liabilityPaise: 0,
            fromIgstPaise: 0,
            fromCgstPaise: 0,
            fromSgstPaise: 0,
            fromCessPaise: 0,
            cashPaise: 0,
          },
        ],
        creditUsed: heads(1_800_00, 2_000_00, 2_000_00),
        cashForTax: heads(0, 5_200_00, 7_000_00),
        cashForRcm: heads(1_800_00),
        closingCredit: heads(),
        totalCashPaise: 14_000_00,
        warnings: [],
      },
      notes: ['ITC on bills of this period not yet in GSTR-2B is held back (strict claiming).'],
      openingCreditFrom: '2026-10',
    },
  });
  vi.mocked(api.listReturns).mockResolvedValue([ret]);
  vi.mocked(api.getReturn).mockResolvedValue(ret);
  renderWithEntity(<Gstr3bPage />);
  expect(await screen.findByText('6.1 Payment of tax')).toBeInTheDocument();
  expect(screen.getAllByText('₹14,000.00').length).toBeGreaterThan(0);
  expect(screen.getByText(/held back/)).toBeInTheDocument();
  expect(screen.getByText(/carried from GSTR-3B 2026-10/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Mark as filed' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByLabelText(/Tax paid \(₹14,000.00\) from/)).toHaveValue('bank-ledger');
});

it('GSTR-2B: disputing needs a reason; the vendor-not-filed tab offers the follow-up email', async () => {
  const view: Gstr2bView = {
    gstRegistrationId: 'reg-1',
    gstin: REG.gstin,
    period: '2026-11',
    lastImport: {
      fileName: 'GSTR2B_112026.json',
      generatedOn: '2026-12-14',
      rowsRead: 2,
      importedAt: '2026-12-15T10:00:00Z',
      importedBy: 'satyam',
    },
    counts: { matched: 1, mismatch: 1, notInBooks: 0, notIn2b: 1, accepted: 0, disputed: 0 },
    entries: [
      {
        id: 'e1',
        period: '2026-11',
        docType: 'inv',
        supplierGstin: '27AABCP1234K1ZX',
        supplierName: 'PackRight',
        invoiceNo: 'PRB-120',
        invoiceDate: '2026-11-05',
        invoiceValuePaise: 10_900_00,
        taxablePaise: 10_000_00,
        reverseCharge: false,
        itcAvailable: true,
        itcReason: null,
        supplierFiledOn: null,
        matchStatus: 'mismatch',
        billId: 'b120',
        vendorCreditId: null,
        differences: ['CGST: 2B ₹450.00, books ₹900.00'],
        action: 'pending',
        actionNote: null,
        bookNo: 'PRB-120',
        bookDate: '2026-11-05',
        ...heads(0, 450_00, 450_00),
      },
    ],
    notIn2b: [
      {
        billId: 'b121',
        billNo: 'PRB-121',
        billDate: '2026-11-20',
        vendorId: 'v1',
        vendorName: 'PackRight',
        vendorGstin: '27AABCP1234K1ZX',
        vendorEmail: 'ap@pack.example',
        vendorPhone: null,
        itcPaise: 900_00,
        totalPaise: 5_900_00,
      },
    ],
    followUps: [
      {
        vendorId: 'v1',
        vendorName: 'PackRight',
        email: 'ap@pack.example',
        subject: 'GSTR-1: invoices not yet reported',
        body: 'Please report PRB-121',
      },
    ],
  };
  vi.mocked(api.get2b).mockResolvedValue(view);
  renderWithEntity(<Gstr2bPage />);
  expect(await screen.findByText('CGST: 2B ₹450.00, books ₹900.00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Dispute' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
  expect(await within(dialog).findByText(/Say why/)).toBeInTheDocument();
  expect(api.act2b).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

  fireEvent.click(screen.getByRole('tab', { name: /Vendor has not filed/ }));
  expect(screen.getByRole('link', { name: 'Email the vendor' }).getAttribute('href')).toMatch(
    /^mailto:ap%40pack.example\?subject=/,
  );
  expect(screen.getByRole('link', { name: 'PRB-121' })).toBeInTheDocument();
});

it('E-invoices: the TEST banner, a failed IRN with its guidance, generate one', async () => {
  const row = (over: Partial<EDocRow>): EDocRow => ({
    documentKind: 'invoice',
    documentId: 'inv-1',
    documentNo: 'INV/26-27/00001',
    date: '2026-11-03',
    customer: 'Beauty Mart',
    customerGstin: '27AABCB5678M1ZX',
    totalPaise: 59_000_00,
    status: 'pending',
    irn: null,
    ackNo: null,
    ackDate: null,
    source: null,
    error: null,
    guidance: null,
    einvoiceId: null,
    cancellableUntil: null,
    ...over,
  });
  vi.mocked(api.listEDocs).mockResolvedValue([
    row({}),
    row({
      documentId: 'inv-2',
      documentNo: 'INV/26-27/00002',
      status: 'failed',
      error: 'Buyer PIN code missing or not 6 digits',
      guidance: "Enter the customer's billing address PIN code.",
    }),
  ]);
  vi.mocked(api.generateIrn).mockResolvedValue({ id: 'e1', status: 'generated' } as never);
  renderWithEntity(<EInvoicesPage />);
  expect(await screen.findByText('TEST mode: IRNs are NOT valid.')).toBeInTheDocument();
  expect(
    await screen.findByText("Enter the customer's billing address PIN code."),
  ).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Generate IRN' })[0]);
  await waitFor(() => expect(api.generateIrn).toHaveBeenCalledWith('invoice', 'inv-1'));
  expect(await screen.findByText('IRN generated for INV/26-27/00001.')).toBeInTheDocument();
});

it('TDS challans: unpaid deductions by section; a challan needs its BSR code and serial', async () => {
  const d: TdsPayableRow = {
    id: 'd1',
    section: '194C',
    deducteeName: 'Quick Print',
    pan: 'AABCQ4321L',
    txnDate: '2026-11-08',
    fy: '2026-27',
    quarter: 3,
    basePaise: 1_50_000_00,
    rateBp: 200,
    tdsPaise: 3_000_00,
    sourceKind: 'bill',
    reference: 'QP/556',
    challanId: null,
    challanLabel: null,
  };
  vi.mocked(api.tdsPayable).mockResolvedValue([d]);
  vi.mocked(api.listChallans).mockResolvedValue([]);
  vi.mocked(api.createChallan).mockResolvedValue({} as never);
  renderWithEntity(<TdsChallansPage />);
  expect(await screen.findByText('Section 194C')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Record challan' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('checkbox', { name: /Pay Quick Print/ })).toBeChecked();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save challan' }));
  expect(await within(dialog).findByText(/BSR code is the 7 digits/)).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText('BSR code'), { target: { value: '0510308' } });
  fireEvent.change(within(dialog).getByLabelText('Challan serial'), { target: { value: '12345' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save challan' }));
  await waitFor(() => expect(api.createChallan).toHaveBeenCalled());
  expect(vi.mocked(api.createChallan).mock.calls[0][0]).toMatchObject({
    section: '194C',
    taxPaise: 3_000_00,
    bsrCode: '0510308',
    challanSerial: '12345',
    deductionIds: ['d1'],
  });
});

it('Filing calendar: open returns with late ones marked', async () => {
  const row = (over: Partial<CalendarRow>): CalendarRow => ({
    kind: 'gstr3b',
    label: 'GSTR-3B',
    gstRegistrationId: 'reg-1',
    gstin: REG.gstin,
    period: '2026-10',
    dueDate: '2026-11-20',
    status: 'not_prepared',
    returnId: null,
    arn: null,
    filedOn: null,
    daysLate: 26,
    lateFeeEstimatePaise: 1_300_00,
    ...over,
  });
  vi.mocked(api.filingCalendar).mockResolvedValue([
    row({}),
    row({
      kind: 'gstr1',
      label: 'GSTR-1',
      status: 'filed',
      arn: 'AA27',
      daysLate: 0,
      lateFeeEstimatePaise: 0,
    }),
  ]);
  renderWithEntity(<FilingCalendarPage />);
  expect(await screen.findByText('Not prepared · 26 days late')).toBeInTheDocument();
  expect(screen.getByText('₹1,300.00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: /All/ }));
  expect(screen.getByText('Filed')).toBeInTheDocument();
});
