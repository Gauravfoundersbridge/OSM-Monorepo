import { describe, expect, it } from 'vitest';
import { blankPerson, contactFormFrom, contactInput, termsLabel } from './contactForm';
import { Contact } from './contactTypes';
import { itemFormFrom, itemInput } from './itemForm';

describe('contact form', () => {
  it('starts as a consumer customer or a registered vendor', () => {
    expect(contactFormFrom(null, 'customer')).toMatchObject({
      isCustomer: true,
      isVendor: false,
      gstTreatment: 'consumer',
    });
    expect(contactFormFrom(null, 'vendor')).toMatchObject({
      isCustomer: false,
      isVendor: true,
      gstTreatment: 'registered',
    });
  });

  it('builds the API input: rupees to paise, empties as null, vendor fields only for vendors', () => {
    const form = {
      ...contactFormFrom(null, 'customer'),
      displayName: ' Nykaa Retail ',
      gstTreatment: 'registered' as const,
      gstin: '07aapfu0939f1zx',
      paymentTermsDays: '30',
      creditLimit: '5,00,000',
      billing: { line1: ' 1 CP ', city: '', stateCode: '07' },
      persons: [{ ...blankPerson(true), name: 'Asha', email: 'asha@x.in' }, blankPerson()],
      tdsSection: '194C',
    };
    const { input, problems } = contactInput(form);
    expect(problems).toEqual([]);
    expect(input).toMatchObject({
      displayName: 'Nykaa Retail',
      gstin: '07AAPFU0939F1ZX',
      companyName: null,
      paymentTermsDays: 30,
      creditLimitPaise: 50000000,
      billingAddress: { line1: '1 CP', stateCode: '07' },
      shippingAddress: null,
      contactPersons: [{ name: 'Asha', email: 'asha@x.in', isPrimary: true }],
      tdsSection: null,
      deducteeKind: null,
    });
  });

  it('vendor: deductee type from PAN; overseas: place of supply 96; GSTIN dropped when not needed', () => {
    const vendor = contactInput({
      ...contactFormFrom(null, 'vendor'),
      displayName: 'Ravi',
      gstTreatment: 'unregistered',
      gstin: 'X',
      pan: 'abcpr1234k',
      tdsSection: '194C',
    });
    expect(vendor.input).toMatchObject({
      gstin: null,
      pan: 'ABCPR1234K',
      deducteeKind: 'individual_huf',
      tdsSection: '194C',
    });
    const overseas = contactInput({
      ...contactFormFrom(null, 'customer'),
      displayName: 'Acme Inc',
      gstTreatment: 'overseas',
      placeOfSupply: '27',
    });
    expect(overseas.input?.placeOfSupply).toBe('96');
  });

  it('vendor bank details: checked, both or neither, sent only for vendors', () => {
    const vendor = {
      ...contactFormFrom(null, 'vendor'),
      displayName: 'Pack Co',
      gstTreatment: 'unregistered' as const,
    };
    expect(
      contactInput({ ...vendor, bankAccountNumber: '5010 0012 345678', bankIfsc: 'hdfc0001234' })
        .input,
    ).toMatchObject({ bankAccountNumber: '50100012345678', bankIfsc: 'HDFC0001234' });
    expect(
      contactInput({ ...vendor, bankAccountNumber: '12AB', bankIfsc: 'HDFC1234' }).problems,
    ).toEqual(['Bank account number must be 6 to 18 digits', 'IFSC must look like HDFC0001234']);
    expect(contactInput({ ...vendor, bankAccountNumber: '50100012345678' }).problems).toEqual([
      'Give both the bank account number and the IFSC',
    ]);
    const customer = {
      ...contactFormFrom(null, 'customer'),
      displayName: 'Nykaa',
      bankAccountNumber: '50100012345678',
      bankIfsc: 'HDFC0001234',
    };
    expect(contactInput(customer).input).toMatchObject({ bankAccountNumber: null, bankIfsc: null });
  });

  it('lists every problem at once', () => {
    expect(
      contactInput({
        ...contactFormFrom(null, 'customer'),
        isCustomer: false,
        gstTreatment: 'registered',
        pan: 'ABC',
        email: 'nope',
        paymentTermsDays: '400',
        creditLimit: '1.234',
        persons: [{ ...blankPerson(), email: 'a@b.in' }],
      }).problems,
    ).toEqual([
      'Enter the display name',
      'Tick customer, vendor or both',
      'GSTIN is needed for this GST treatment',
      'PAN must look like ABCDE1234F',
      'Email looks wrong',
      'Payment terms: a number of days up to 365',
      'Credit limit must be rupees with up to 2 decimals',
      'Every contact person needs a name',
    ]);
  });

  it('loads a saved contact back into the form', () => {
    const saved = {
      displayName: 'A',
      isCustomer: true,
      isVendor: false,
      gstTreatment: 'consumer',
      creditLimitPaise: 125050,
      paymentTermsDays: 45,
      contactPersons: [{ name: 'B', isPrimary: true }],
    } as unknown as Contact;
    const form = contactFormFrom(saved, 'customer');
    expect(form).toMatchObject({ creditLimit: '1250.50', paymentTermsDays: '45' });
    expect(form.persons[0]).toMatchObject({ name: 'B', isPrimary: true });
    expect([termsLabel(null), termsLabel(0), termsLabel(30)]).toEqual([
      'Due on receipt',
      'Due on receipt',
      'Net 30',
    ]);
  });
});

describe('item form', () => {
  it('builds input; blank account means the default; purchase fields only when bought', () => {
    const { input, problems } = itemInput({
      ...itemFormFrom(null),
      name: 'Serum',
      hsnSac: '33049910',
      salesPrice: '499',
      purchasePrice: '180',
    });
    expect(problems).toEqual([]);
    expect(input).toMatchObject({
      itemType: 'goods',
      taxCode: 'GST18',
      salesPricePaise: 49900,
      salesAccountId: null,
      isPurchasable: false,
      purchasePricePaise: null,
    });
  });

  it('checks HSN against goods or service, prices and use', () => {
    expect(
      itemInput({ ...itemFormFrom(null), name: 'Ship', itemType: 'service', hsnSac: '3304' })
        .problems,
    ).toEqual(['Services use a SAC code, which starts with 99']);
    expect(
      itemInput({
        ...itemFormFrom(null),
        name: 'X',
        hsnSac: '9965',
        salesPrice: '1.234',
        isSellable: false,
      }).problems,
    ).toEqual([
      'Tick sales, purchases or both',
      'Codes starting with 99 are for services; goods need an HSN code',
      'Selling price must be rupees with up to 2 decimals',
    ]);
  });
});
