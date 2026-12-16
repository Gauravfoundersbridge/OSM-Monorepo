import { BadRequestException, ConflictException } from '@nestjs/common';
import { Queue } from 'bull';
import { Repository } from 'typeorm';
import { OrdersService } from '../orders.service';
import { ImportJob } from './import-job.entity';
import { ImportJobsService, PROGRESS_EVERY, UploadedImportFile } from './import-jobs.service';
import { ImportMappingTemplate } from './import-mapping.entity';
import { ORDER_CSV_TEMPLATE, orderImportTemplateXlsx } from './order-csv';
import { parseCsv } from './csv';
import { writeXlsx } from '../../common/xlsx/xlsx';
import { OrderImportService } from './order-import.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const ACTOR = { source: 'user' as const, by: 'u-1' };

/** In-memory stand-in for a TypeORM repository: just the calls the service makes. */
function memoryRepo<T extends { id: string }>() {
  const rows = new Map<string, T>();
  let seq = 0;
  const matches = (row: T, where: Partial<T>) =>
    Object.entries(where).every(([key, value]) => (row as Record<string, unknown>)[key] === value);
  const repo = {
    rows,
    create: (data: Partial<T>) => ({ ...data }) as T,
    save: jest.fn(async (row: T) => {
      const saved = {
        createdAt: new Date(),
        ...row,
        id: row.id ?? `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
      };
      rows.set(saved.id, saved);
      return saved;
    }),
    findOne: jest.fn(
      async ({ where }: { where: Partial<T> }) =>
        [...rows.values()].find((row) => matches(row, where)) ?? null,
    ),
    find: jest.fn(async ({ where }: { where: Partial<T> }) =>
      [...rows.values()].filter((row) => matches(row, where)),
    ),
    update: jest.fn(async (where: Partial<T>, patch: Partial<T>) => {
      for (const row of rows.values()) if (matches(row, where)) Object.assign(row, patch);
    }),
  };
  return repo;
}

function setup() {
  const jobs = memoryRepo<ImportJob>();
  const mappings = memoryRepo<ImportMappingTemplate>();
  const seen = new Set<string>();
  const create = jest.fn(async (...[, dto]: [string, { channelOrderId?: string }, unknown?]) => {
    const duplicate = seen.has(dto.channelOrderId ?? '');
    seen.add(dto.channelOrderId ?? '');
    return { order: { id: `id-${dto.channelOrderId}` }, duplicate };
  });
  const queue = { add: jest.fn(async () => ({ id: 1 })) };
  const service = new ImportJobsService(
    jobs as unknown as Repository<ImportJob>,
    mappings as unknown as Repository<ImportMappingTemplate>,
    new OrderImportService({ create } as unknown as OrdersService),
    queue as unknown as Queue,
  );
  return { service, jobs, mappings, create, queue };
}

const file = (text: string, name = 'orders.csv'): UploadedImportFile => ({
  originalname: name,
  size: text.length,
  buffer: Buffer.from(text),
});

const SHOPIFY = [
  'Name,Shipping Name,Shipping Phone,Shipping Address1,Shipping City,Shipping Province Name,Shipping Zip,Payment Method,Lineitem sku,Lineitem name,Lineitem quantity,Lineitem price',
  '#1001,Asha,9876543210,12 MG Road,Pune,Maharashtra,411001,Cash on Delivery (COD),MUG-1,Mug,2,250',
  '#1001,Asha,9876543210,12 MG Road,Pune,Maharashtra,411001,Cash on Delivery (COD),CAP-1,Cap,x,199',
  '#1002,Ravi,98765,1 Main,Pune,Maharashtra,411002,Prepaid,TEE,Tee,1,499',
  '#1003,Meera,9876543211,5 Lake Rd,Kochi,Kerala,682001,Prepaid,TEE,Tee,1,499',
].join('\n');

/** n orders, one line each; every 10th has a bad pincode. */
function bigCsv(orders: number): string {
  const rows = [
    'order_number,payment_mode,customer_name,customer_phone,address_line1,city,state,pincode,sku,item_name,quantity,unit_price',
  ];
  for (let i = 1; i <= orders; i++)
    rows.push(
      `B-${i},prepaid,Buyer ${i},9876543210,1 Road,Pune,MH,${i % 10 === 0 ? '12' : '411001'},S,Item,1,10`,
    );
  return rows.join('\n');
}

describe('ImportJobsService', () => {
  it('previews a Shopify export with a suggested mapping and per-row errors, creating nothing', async () => {
    const { service, create, jobs } = setup();
    const preview = await service.preview(ORG, file(SHOPIFY), {}, ACTOR);
    expect(create).not.toHaveBeenCalled();
    expect(preview).toMatchObject({
      rowCount: 4,
      orderCount: 3,
      columns: expect.arrayContaining(['Name']),
    });
    expect(preview.suggestedMapping).toMatchObject({
      order_number: 'Name',
      pincode: 'Shipping Zip',
    });
    expect(preview.sampleRows[0]).toMatchObject({
      row: 2,
      values: { order_number: '1001', payment_mode: 'cod' },
      errors: [],
    });
    expect([...new Set(preview.errors.map((e) => `${e.row}:${e.field}`))]).toEqual([
      '3:quantity',
      '4:customer_phone',
    ]);
    expect(preview.errorCount).toBe(preview.errors.length);
    expect(jobs.rows.get(preview.jobId)).toMatchObject({
      status: 'preview',
      organisationId: ORG,
      createdBy: 'u-1',
    });
  });

  it('reports unmapped required fields instead of row errors', async () => {
    const { service } = setup();
    const preview = await service.preview(
      ORG,
      file(SHOPIFY),
      { mapping: '{"order_number":"Name"}' },
      ACTOR,
    );
    expect(preview.orderCount).toBe(0);
    expect(preview.errors).toEqual(
      expect.arrayContaining([{ row: 0, field: 'mapping', message: 'Choose a column for sku' }]),
    );
    await expect(
      service.start(
        ORG,
        undefined,
        { previewId: preview.jobId, mapping: { order_number: 'Name' } },
        ACTOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('runs a previewed job: creates good orders, writes errors file with original rows', async () => {
    const { service, create, queue } = setup();
    const { jobId } = await service.preview(ORG, file(SHOPIFY), {}, ACTOR);
    await expect(service.start(ORG, undefined, { previewId: jobId }, ACTOR)).resolves.toEqual({
      jobId,
      status: 'queued',
    });
    expect(queue.add).toHaveBeenCalledWith(
      'run',
      { jobId, organisationId: ORG },
      expect.any(Object),
    );

    await service.run(ORG, jobId);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][2]).toMatchObject({ source: 'import', by: 'u-1' });
    const view = await service.get(ORG, jobId);
    expect(view).toMatchObject({
      status: 'done',
      total: 3,
      processed: 3,
      created: 1,
      duplicates: 0,
      failed: 2,
      errorsFileUrl: `/v1/orders/import/jobs/${jobId}/errors.csv`,
    });

    const { csv, fileName } = await service.errorsCsv(ORG, jobId);
    expect(fileName).toBe('orders-errors.csv');
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toMatch(/^row,Name,.*,Lineitem price,error$/);
    expect(lines).toHaveLength(4); // header + both rows of #1001 + #1002
    expect(lines[1]).toMatch(/^2,#1001,.*,Not imported: another row of order 1001 has errors$/);
    expect(lines[2]).toMatch(/^3,#1001,.*,x,199,item 2: quantity/);
    expect(lines[3]).toMatch(/^4,#1002,.*customer_phone/);
  });

  it('imports an Excel (.xlsx) file end to end: preview, stored job, run, errors file', async () => {
    const { service, create } = setup();
    const buffer = writeXlsx(parseCsv(SHOPIFY).map((row) => row.cells));
    const upload: UploadedImportFile = { originalname: 'orders.xlsx', size: buffer.length, buffer };
    const preview = await service.preview(ORG, upload, {}, ACTOR);
    const { jobId } = await service.start(ORG, undefined, { previewId: preview.jobId }, ACTOR);
    await service.run(ORG, jobId);
    expect(create).toHaveBeenCalledTimes(1);
    expect(await service.get(ORG, jobId)).toMatchObject({ status: 'done', created: 1, failed: 2 });
    const { csv, fileName } = await service.errorsCsv(ORG, jobId);
    expect(fileName).toBe('orders-errors.csv');
    expect(csv.trim().split('\r\n')).toHaveLength(4);
  });

  it('reads the Excel import template like the CSV one', async () => {
    const { service } = setup();
    const buffer = orderImportTemplateXlsx();
    const preview = await service.preview(
      ORG,
      { originalname: 'template.xlsx', size: buffer.length, buffer },
      {},
      ACTOR,
    );
    const csvPreview = await service.preview(ORG, file(ORDER_CSV_TEMPLATE), {}, ACTOR);
    expect(preview.columns).toEqual(csvPreview.columns);
    expect(preview.rowCount).toBe(csvPreview.rowCount);
    expect(preview.sampleRows).toEqual(csvPreview.sampleRows);
  });

  it('refuses legacy .xls with a plain message', async () => {
    const { service } = setup();
    await expect(service.preview(ORG, file('x', 'orders.xls'), {}, ACTOR)).rejects.toThrow(
      /Save the file as \.xlsx/,
    );
  });

  it('counts a re-uploaded file as duplicates', async () => {
    const { service } = setup();
    for (let attempt = 0; attempt < 2; attempt++) {
      const { jobId } = await service.start(ORG, file(ORDER_CSV_TEMPLATE), {}, ACTOR);
      await service.run(ORG, jobId);
      const view = await service.get(ORG, jobId);
      expect(view).toMatchObject(
        attempt === 0
          ? { created: 2, duplicates: 0, failed: 0 }
          : { created: 0, duplicates: 2, failed: 0 },
      );
      expect(view.errorsFileUrl).toBeUndefined();
    }
  });

  it('handles 5,000 lines, saving counters every 100 orders', async () => {
    const { service, jobs } = setup();
    const { jobId } = await service.start(ORG, file(bigCsv(5000)), {}, ACTOR);
    await service.run(ORG, jobId);
    const progress = jobs.update.mock.calls.filter(
      ([, patch]) => 'processed' in patch && !('status' in patch),
    );
    expect(progress).toHaveLength(5000 / PROGRESS_EVERY);
    expect(progress[0][1]).toMatchObject({ processed: 100 });
    expect(await service.get(ORG, jobId)).toMatchObject({
      status: 'done',
      total: 5000,
      created: 4500,
      failed: 500,
    });
    const { csv } = await service.errorsCsv(ORG, jobId);
    expect(csv.trim().split('\r\n')).toHaveLength(501);
  });

  it("keeps going when one order throws, and hides other tenants' jobs", async () => {
    const { service, create } = setup();
    create.mockRejectedValueOnce(new ConflictException('Order WEB-1001 already exists'));
    create.mockRejectedValueOnce(new Error('connection lost'));
    const { jobId } = await service.start(ORG, file(ORDER_CSV_TEMPLATE), {}, ACTOR);
    await service.run(ORG, jobId);
    expect(await service.get(ORG, jobId)).toMatchObject({ status: 'done', failed: 2 });
    const { csv } = await service.errorsCsv(ORG, jobId);
    expect(csv).toContain('Order WEB-1001 already exists');
    expect(csv).toContain('Could not save this order: connection lost');
    await expect(service.get('11111111-1111-4111-8111-111111111111', jobId)).rejects.toThrow(
      'Import job not found',
    );
  });

  it('saves named mappings, replacing by name, and uses them by name', async () => {
    const { service, mappings } = setup();
    await service.saveMapping(ORG, 'Shopify', { order_number: 'Name' });
    await service.saveMapping(ORG, 'Shopify ', { order_number: 'Name', sku: 'Lineitem sku' });
    expect(mappings.rows.size).toBe(1);
    await expect(service.saveMapping(ORG, 'Bad', { nope: 'x' })).rejects.toThrow(
      'Unknown fields: nope',
    );
    const preview = await service.preview(ORG, file(SHOPIFY), { mappingName: 'Shopify' }, ACTOR);
    expect(preview.mapping).toEqual({ order_number: 'Name', sku: 'Lineitem sku' });
  });
});
