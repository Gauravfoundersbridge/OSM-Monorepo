import { gstinCheckChar } from '../tax/gstin';
import { checkItem, ContactFields, kindFromPan, normaliseContact } from './contact-rules';

const gstin = (body: string) => body + gstinCheckChar(body);
const KA = gstin('29AAPFU0939F1Z');

const contact = (extra: Partial<ContactFields>): ContactFields => ({
  isCustomer: true,
  isVendor: false,
  gstTreatment: 'consumer',
  gstin: null,
  pan: null,
  placeOfSupply: null,
  billingAddress: null,
  shippingAddress: null,
  contactPersons: [],
  deducteeKind: null,
  tdsSection: null,
  udyamNumber: null,
  msmeType: null,
  ...extra,
});

describe('contacts', () => {
  it('registered business: checks the GSTIN, takes PAN and place of supply from it', () => {
    const { contact: c, problems } = normaliseContact(
      contact({ gstTreatment: 'registered', gstin: KA.toLowerCase() }),
    );
    expect(problems).toEqual([]);
    expect(c).toMatchObject({ gstin: KA, pan: 'AAPFU0939F', placeOfSupply: '29' });
  });

  it('needs a GSTIN only for registered, composition, SEZ and deemed export', () => {
    expect(normaliseContact(contact({ gstTreatment: 'registered' })).problems).toEqual([
      'GSTIN is needed for this GST treatment',
    ]);
    expect(normaliseContact(contact({ gstTreatment: 'consumer', gstin: KA })).problems).toEqual([
      'Remove the GSTIN or choose a registered GST treatment',
    ]);
    expect(
      normaliseContact(contact({ gstTreatment: 'registered', gstin: KA.slice(0, 14) + 'A' }))
        .problems[0],
    ).toMatch(/check character/i);
    expect(
      normaliseContact(contact({ gstTreatment: 'registered', gstin: KA, pan: 'AAACG1234K' }))
        .problems,
    ).toEqual(['PAN AAACG1234K does not match the GSTIN (PAN AAPFU0939F)']);
  });

  it('vendor bank details: digits and IFSC checked, both or neither', () => {
    const ok = normaliseContact(
      contact({ isVendor: true, bankAccountNumber: '5010 0012 3456 78', bankIfsc: 'hdfc0001234' }),
    );
    expect(ok.problems).toEqual([]);
    expect(ok.contact).toMatchObject({
      bankAccountNumber: '50100012345678',
      bankIfsc: 'HDFC0001234',
    });
    expect(
      normaliseContact(contact({ bankAccountNumber: '12AB', bankIfsc: 'HDFC1234' })).problems,
    ).toEqual([
      'Bank account number must be 6 to 18 digits',
      'IFSC must look like HDFC0001234 (4 letters, 0, then 6 letters or digits)',
    ]);
    expect(normaliseContact(contact({ bankIfsc: 'HDFC0001234' })).problems).toEqual([
      'Give both the bank account number and the IFSC',
    ]);
  });

  it('place of supply: overseas is 96; otherwise GSTIN, then shipping, then billing state', () => {
    expect(normaliseContact(contact({ gstTreatment: 'overseas' })).contact.placeOfSupply).toBe(
      '96',
    );
    expect(
      normaliseContact(
        contact({ shippingAddress: { stateCode: '07' }, billingAddress: { stateCode: '27' } }),
      ).contact.placeOfSupply,
    ).toBe('07');
    expect(
      normaliseContact(contact({ billingAddress: { stateCode: '27' } })).contact.placeOfSupply,
    ).toBe('27');
    expect(
      normaliseContact(contact({ billingAddress: { stateCode: '99', pincode: '0123' } })).problems,
    ).toEqual([
      'Billing address: 99 is not a GST state code',
      'Billing address: PIN code must be 6 digits',
    ]);
  });

  it('vendors: deductee type from PAN, TDS section and Udyam checked', () => {
    const { contact: c } = normaliseContact(
      contact({
        isCustomer: false,
        isVendor: true,
        gstTreatment: 'unregistered',
        pan: 'abcpr1234k',
      }),
    );
    expect(c).toMatchObject({ pan: 'ABCPR1234K', deducteeKind: 'individual_huf' });
    expect(
      normaliseContact(
        contact({
          isVendor: true,
          gstTreatment: 'unregistered',
          pan: 'ABCPR1234K',
          deducteeKind: 'company',
          tdsSection: '194X',
          udyamNumber: 'udyam-mh-1',
          msmeType: 'micro',
        }),
      ).problems,
    ).toEqual([
      'Deductee type does not match the PAN (its 4th letter tells the type)',
      '194X is not a TDS section Books knows',
      'Udyam number must look like UDYAM-MH-01-0001234',
    ]);
    expect(kindFromPan('AABFM1234C')).toBe('firm');
  });

  it('needs a role and one primary person at most', () => {
    expect(
      normaliseContact(
        contact({
          isCustomer: false,
          contactPersons: [
            { name: 'A', isPrimary: true },
            { name: 'B', isPrimary: true },
          ],
        }),
      ).problems,
    ).toEqual([
      'A contact must be a customer, a vendor or both',
      'Only one contact person can be primary',
    ]);
  });
});

describe('items', () => {
  const item = (extra: Partial<Parameters<typeof checkItem>[0]>) =>
    checkItem({
      itemType: 'goods',
      hsnSac: null,
      isSellable: true,
      isPurchasable: false,
      ...extra,
    });

  it('goods take HSN, services take SAC (starting 99)', () => {
    expect(item({ hsnSac: '33049910' })).toEqual([]);
    expect(item({ itemType: 'service', hsnSac: '996812' })).toEqual([]);
    expect(item({ itemType: 'service', hsnSac: '3304' })).toEqual([
      'Services use a SAC code, which starts with 99',
    ]);
    expect(item({ hsnSac: '9965' })).toEqual([
      'Codes starting with 99 are SAC (services); goods need an HSN code',
    ]);
    expect(item({ hsnSac: '33A4' })).toEqual(['HSN/SAC must be 4, 6 or 8 digits']);
  });

  it('must be sold, bought or both', () => {
    expect(item({ isSellable: false })).toEqual(['An item must be sold, bought or both']);
  });
});
