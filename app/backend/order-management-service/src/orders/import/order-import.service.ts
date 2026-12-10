import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { CreateOrderDto } from '../dto/create-order.dto';
import { OrdersService } from '../orders.service';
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

    // Group rows by order number, keeping file order.
    const groups = new Map<string, { lines: number[]; records: CsvRecord[] }>();
    const results: ImportedOrderResult[] = [];
    for (const row of dataRows) {
      const record: CsvRecord = {};
      header.forEach((name, index) => {
        if (name) record[name as OrderCsvColumn] = row.cells[index] ?? '';
      });
      const orderNumber = record.order_number?.trim() ?? '';
      if (!orderNumber) {
        results.push({
          orderNo: '',
          lines: [row.line],
          outcome: 'failed',
          errors: ['order_number is required'],
        });
        continue;
      }
      const group = groups.get(orderNumber) ?? { lines: [], records: [] };
      group.lines.push(row.line);
      group.records.push(record);
      groups.set(orderNumber, group);
    }
    if (groups.size > MAX_IMPORT_ORDERS)
      throw new BadRequestException(`At most ${MAX_IMPORT_ORDERS} orders per file`);

    for (const [orderNumber, group] of groups) {
      results.push(await this.importOne(organisationId, orderNumber, group.lines, group.records));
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

  private async importOne(
    organisationId: string,
    orderNo: string,
    lines: number[],
    records: CsvRecord[],
  ): Promise<ImportedOrderResult> {
    const dto = plainToInstance(CreateOrderDto, toCreateOrderPayload(records));
    const errors = flattenErrors(await validate(dto, { whitelist: true })).map((message) =>
      toCsvFieldNames(
        message.replace(/^lines\.(\d+)\./, (_, index: string) => `item ${Number(index) + 1}: `),
      ),
    );
    if (errors.length) return { orderNo, lines, outcome: 'failed', errors };
    try {
      const { order, duplicate } = await this.orders.create(organisationId, dto);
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
