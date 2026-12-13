import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { assertLocationInScope, Ctx, rethrowUnique } from '../common/request-context';
import { Batch } from './entities/batch.entity';
import { CreateBatchDto, OpeningBalanceDto } from './inventory.dto';
import { LedgerService, PostingResult } from './ledger/ledger.service';

/** Write side outside the flows of later phases: batches and opening balances (P3-BE-02/03). */
@Injectable()
export class StockCommandsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async createBatch(
    ctx: Ctx,
    dto: CreateBatchDto,
    m: EntityManager = this.dataSource.manager,
    source: Batch['sourceKind'] = 'grn',
  ): Promise<Batch> {
    const [sku] = await m.query(
      `SELECT code, is_batch_tracked, is_expiry_tracked FROM wms.skus WHERE id = $1 AND organisation_id = $2`,
      [dto.skuId, ctx.organisationId],
    );
    if (!sku) throw new NotFoundException(`SKU ${dto.skuId} not found`);
    if (!sku.is_batch_tracked)
      throw new BadRequestException(`SKU ${sku.code} is not batch-tracked`);
    if (sku.is_expiry_tracked && !dto.expiresOn)
      throw new WmsError('EXPIRY_REQUIRED', `SKU ${sku.code} needs an expiry date`);
    try {
      const repo = m.getRepository(Batch);
      const batch = await repo.save(
        repo.create({
          ...dto,
          sourceKind: source,
          organisationId: ctx.organisationId,
          createdBy: ctx.actor.userId,
          updatedBy: ctx.actor.userId,
        }),
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        action: 'batch.created',
        subjectKind: 'batch',
        subjectId: batch.id,
        actorUserId: ctx.actor.userId,
        after: { skuCode: sku.code, batchNo: batch.batchNo, expiresOn: batch.expiresOn },
      });
      return batch;
    } catch (error) {
      rethrowUnique(error, `Batch ${dto.batchNo}`);
    }
  }

  /** Opening balance: resolves codes, creates missing batches, posts one ledger posting. */
  async openingBalance(
    ctx: Ctx,
    dto: OpeningBalanceDto,
  ): Promise<PostingResult & { batchesCreated: number; dryRun?: boolean }> {
    assertLocationInScope(ctx, dto.locationId);
    try {
      return await this.postOpening(ctx, dto);
    } catch (error) {
      // "Check file": everything ran and validated, then the transaction was rolled back.
      if (error instanceof DryRunRollback) return { ...error.result, dryRun: true };
      throw error;
    }
  }

  private postOpening(
    ctx: Ctx,
    dto: OpeningBalanceDto,
  ): Promise<PostingResult & { batchesCreated: number }> {
    return this.dataSource.transaction(async (m) => {
      const skuCodes = [...new Set(dto.lines.map((l) => l.skuCode))];
      const skus: { id: string; code: string; is_batch_tracked: boolean }[] = await m.query(
        `SELECT id, code, is_batch_tracked FROM wms.skus WHERE organisation_id = $1 AND code = ANY($2)`,
        [ctx.organisationId, skuCodes],
      );
      const skuBy = new Map(skus.map((s) => [s.code, s]));
      const binCodes = [
        ...new Set(dto.lines.map((l) => l.binCode).filter((x): x is string => !!x)),
      ];
      const bins: { id: string; code: string }[] = await m.query(
        `SELECT id, code FROM wms.bins WHERE location_id = $1 AND code = ANY($2)`,
        [dto.locationId, binCodes],
      );
      const binBy = new Map(bins.map((b) => [b.code, b.id]));
      const errors: string[] = [];
      dto.lines.forEach((l, i) => {
        if (!skuBy.has(l.skuCode)) errors.push(`line ${i + 1}: unknown SKU ${l.skuCode}`);
        if (l.binCode && !binBy.has(l.binCode))
          errors.push(`line ${i + 1}: unknown bin ${l.binCode}`);
      });
      if (errors.length) throw new BadRequestException(errors.slice(0, 20).join('; '));

      let batchesCreated = 0;
      const batchIds = new Map<string, string>();
      for (const l of dto.lines) {
        const sku = skuBy.get(l.skuCode)!;
        if (!sku.is_batch_tracked || !l.batchNo) continue;
        const key = `${sku.id}|${l.batchNo}`;
        if (batchIds.has(key)) continue;
        const [found] = await m.query(
          `SELECT id FROM wms.batches WHERE organisation_id = $1 AND sku_id = $2 AND batch_no = $3`,
          [ctx.organisationId, sku.id, l.batchNo],
        );
        if (found) batchIds.set(key, found.id);
        else {
          const b = await this.createBatch(
            ctx,
            {
              skuId: sku.id,
              batchNo: l.batchNo,
              expiresOn: l.expiresOn,
              manufacturedOn: l.manufacturedOn,
              unitCostPaise: l.unitCostPaise,
            },
            m,
            'opening',
          );
          batchIds.set(key, b.id);
          batchesCreated += 1;
        }
      }
      const result = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: dto.locationId,
          reasonCode: 'opening_balance',
          documentKind: 'stock_import',
          documentId: dto.documentId,
          actorUserId: ctx.actor.userId,
          clientEventId: dto.clientEventId,
          forceCapacity: dto.forceCapacity ? { reason: 'opening balance import' } : null,
          lines: dto.lines.map((l) => {
            const sku = skuBy.get(l.skuCode)!;
            return {
              skuId: sku.id,
              batchId: l.batchNo ? (batchIds.get(`${sku.id}|${l.batchNo}`) ?? null) : null,
              toBinId: l.binCode ? binBy.get(l.binCode)! : null,
              toState: l.state ?? 'available',
              qty: l.qty,
              unitCostPaise: l.unitCostPaise,
            };
          }),
        },
        m,
      );
      const posted = { ...result, batchesCreated };
      if (dto.dryRun) throw new DryRunRollback(posted);
      return posted;
    });
  }
}

/** Thrown inside the transaction to roll a dry run back while keeping its result. */
class DryRunRollback extends Error {
  constructor(readonly result: PostingResult & { batchesCreated: number }) {
    super('dry run');
  }
}
