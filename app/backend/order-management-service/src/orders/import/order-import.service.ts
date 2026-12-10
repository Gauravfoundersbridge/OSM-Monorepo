import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { CreateOrderDto } from '../dto/create-order.dto';
import { OrdersService } from '../orders.service';
import { ChangeActor } from '../status/order-status';
import { parseCsv } from './csv';
import {
  CsvRecord,
  ORDER_CSV_COLUMNS,
  OrderCsvColumn,
  REQUIRED_COLUMNS,
  toCreateOrderPayload,
  toCsvFieldNames,
} from './order-csv';

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_ORDERS = 1000;

export type ImportOutcome = 'created' | 'duplicate' | 'failed';

export interface ImportedOrderResult {
  orderNo: string;
  /** Line numbers in the uploaded file (header is line 1). */
  lines: number[];
  outcome: ImportOutcome;
  orderId?: string;
  errors?: string[];
}

export interface ImportSummary {
  totalRows: number;
  totalOrders: number;
  created: number;
  duplicates: number;
  failed: number;
  results: ImportedOrderResult[];
}

@Injectable()
export class OrderImportService {
  constructor(private readonly orders: OrdersService) {}

  async importCsv(organisationId: string, text: string): Promise<ImportSummary> {
    let rows;
    try {
      rows = parseCsv(text);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
    if (rows.length < 2)
      throw new BadRequestException('CSV needs a header row and at least one data row');

    const header = rows[0].cells.map((cell) => cell.trim().toLowerCase());
    const known = new Set<string>(ORDER_CSV_COLUMNS);
    const unknown = header.filter((name) => name && !known.has(name));
    const missing = REQUIRED_COLUMNS.filter((name) => !header.includes(name));
    if (missing.length || unknown.length)
      throw new BadRequestException(
        [
          missing.length ? `Missing columns: ${missing.join(', ')}` : '',
          unknown.length ? `Unknown columns: ${unknown.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('. '),
      );

    const dataRows = rows.slice(1);
    if (dataRows.length > MAX_IMPORT_ROWS)
      throw new BadRequestException(`At most ${MAX_IMPORT_ROWS} rows per file`);

    const records = dataRows.map((row) => {
      const record: CsvRecord = {};
      header.forEach((name, index) => {
        if (name) record[name as OrderCsvColumn] = row.cells[index] ?? '';
      });
      return { line: row.line, record };
    });
    const { groups, ungrouped } = groupByOrderNumber(records);
    const results: ImportedOrderResult[] = [...ungrouped];
    if (groups.length > MAX_IMPORT_ORDERS)
      throw new BadRequestException(`At most ${MAX_IMPORT_ORDERS} orders per file`);

    for (const group of groups) {
      results.push(await this.importGroup(organisationId, group));
    }
    results.sort((a, b) => a.lines[0] - b.lines[0]);

    return {
      totalRows: dataRows.length,
      totalOrders: results.length,
      created: results.filter((r) => r.outcome === 'created').length,
      duplicates: results.filter((r) => r.outcome === 'duplicate').length,
      failed: results.filter((r) => r.outcome === 'failed').length,
      results,
    };
  }

  /** Validates one order's rows without touching the database (used by preview and import). */
  async validateGroup(records: CsvRecord[]): Promise<{ dto: CreateOrderDto; errors: string[] }> {
    const dto = plainToInstance(CreateOrderDto, toCreateOrderPayload(records));
    const errors = flattenErrors(await validate(dto, { whitelist: true })).map((message) =>
      toCsvFieldNames(
        message.replace(/^lines\.(\d+)\./, (_, index: string) => `item ${Number(index) + 1}: `),
      ),
    );
    return { dto, errors };
  }

  /**
   * Validates and creates one order through OrdersService.create with source `import`, so status
   * history and the outbox event are written (spec §5.4). Re-uploads come back as duplicates.
   */
  async importGroup(
    organisationId: string,
    { orderNo, lines, records }: OrderRowGroup,
    actor: ChangeActor = { source: 'import' },
  ): Promise<ImportedOrderResult> {
    const { dto, errors } = await this.validateGroup(records);
    if (errors.length) return { orderNo, lines, outcome: 'failed', errors };
    try {
      const { order, duplicate } = await this.orders.create(organisationId, dto, actor);
      return {
        orderNo,
        lines,
        outcome: duplicate ? 'duplicate' : 'created',
        orderId: order.id,
      };
    } catch (error) {
      if (error instanceof HttpException)
        return { orderNo, lines, outcome: 'failed', errors: [error.message] };
      throw error;
    }
  }
}

export interface OrderRowGroup {
  orderNo: string;
  /** Line numbers in the uploaded file (header is line 1), one per record. */
  lines: number[];
  records: CsvRecord[];
}

/**
 * Groups line rows into orders by order_number, keeping file order (spec §5.4: one row per
 * line with the order number repeating). Rows without an order number are failed results.
 */
export function groupByOrderNumber(rows: { line: number; record: CsvRecord }[]): {
  groups: OrderRowGroup[];
  ungrouped: ImportedOrderResult[];
} {
  const groups = new Map<string, OrderRowGroup>();
  const ungrouped: ImportedOrderResult[] = [];
  for (const { line, record } of rows) {
    const orderNo = record.order_number?.trim() ?? '';
    if (!orderNo) {
      ungrouped.push({
        orderNo: '',
        lines: [line],
        outcome: 'failed',
        errors: ['order_number is required'],
      });
      continue;
    }
    const group = groups.get(orderNo) ?? { orderNo, lines: [], records: [] };
    group.lines.push(line);
    group.records.push(record);
    groups.set(orderNo, group);
  }
  return { groups: [...groups.values()], ungrouped };
}

/** class-validator errors → "lines.1.quantity must not be less than 1" style messages. */
function flattenErrors(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((error) => {
    const path = prefix ? `${prefix}.${error.property}` : error.property;
    const own = Object.values(error.constraints ?? {}).map((message) =>
      prefix ? message.replace(error.property, path) : message,
    );
    return [...own, ...flattenErrors(error.children ?? [], path)];
  });
}
