import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { CostStripInterceptor, stripCostFields } from './cost-strip.interceptor';
import { WmsActor } from './wms-actor';

const row = {
  sku: 'SKU-1',
  qty: 4,
  unit_cost_paise: '1200',
  valuePaise: '4800',
  mrp_paise: '1999',
  batches: [{ batch_no: 'B1', costLayerId: 'x', expires_on: '2027-01-01' }],
};

function run(actor: Partial<WmsActor> | undefined): Promise<unknown> {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ wmsActor: actor }) }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of(row) };
  return lastValueFrom(new CostStripInterceptor().intercept(context, next));
}

describe('cost stripping', () => {
  it('removes cost and valuation fields recursively but keeps MRP', () => {
    expect(stripCostFields(row)).toEqual({
      sku: 'SKU-1',
      qty: 4,
      mrp_paise: '1999',
      batches: [{ batch_no: 'B1', expires_on: '2027-01-01' }],
    });
  });

  it('strips for users without wms.valuation.read', async () => {
    await expect(run({ permissions: ['wms.read'] })).resolves.not.toHaveProperty('unit_cost_paise');
  });

  it('keeps costs for finance (wms.valuation.read)', async () => {
    await expect(run({ permissions: ['wms.read', 'wms.valuation.read'] })).resolves.toEqual(row);
  });
});
