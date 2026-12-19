import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { assertLocationInScope, Ctx } from '../common/request-context';
import { FILE_STORE, FileStore } from './file-store';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface UploadedBlob {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

/**
 * Photos and documents (P5-BE-07, D-10): bytes go to the FileStore, metadata to `wms.files`.
 * Downloads are scoped to the file's warehouse and audited (task.md §12, data visibility).
 */
@Injectable()
export class FilesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    @Inject(FILE_STORE) private readonly store: FileStore,
  ) {}

  async upload(
    ctx: Ctx,
    file: UploadedBlob | undefined,
    meta: {
      kind: 'photo' | 'document' | 'label' | 'signature';
      locationId?: string;
      ownerKind?: string;
      ownerId?: string;
    },
  ) {
    if (!file) throw new BadRequestException('Attach a file in the "file" field');
    if (!ALLOWED.includes(file.mimetype))
      throw new BadRequestException(
        `File type ${file.mimetype} is not allowed (JPEG, PNG, WebP, PDF)`,
      );
    if (file.size > MAX_FILE_BYTES) throw new BadRequestException('Files may be at most 10 MB');
    if (meta.locationId) assertLocationInScope(ctx, meta.locationId);
    const id = randomUUID();
    const ext = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    }[file.mimetype];
    const key = `${ctx.organisationId}/${meta.kind}/${id}.${ext}`;
    const stored = await this.store.put(key, file.buffer, file.mimetype);
    await this.dataSource.transaction(async (m) => {
      await m.query(
        `INSERT INTO wms.files (id, organisation_id, location_id, kind, storage_key, file_name, content_type, size_bytes,
            sha256, owner_kind, owner_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id,
          ctx.organisationId,
          meta.locationId ?? null,
          meta.kind,
          key,
          file.originalname.slice(0, 200),
          file.mimetype,
          stored.sizeBytes,
          stored.sha256,
          meta.ownerKind ?? null,
          meta.ownerId ?? null,
          ctx.actor.userId,
        ],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: meta.locationId ?? null,
        action: 'file.uploaded',
        subjectKind: 'file',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { kind: meta.kind, sizeBytes: stored.sizeBytes, ownerKind: meta.ownerKind ?? null },
      });
    });
    return {
      id,
      kind: meta.kind,
      contentType: file.mimetype,
      sizeBytes: stored.sizeBytes,
      sha256: stored.sha256,
    };
  }

  async download(ctx: Ctx, id: string) {
    const [row] = await this.dataSource.query(
      `SELECT id, location_id, storage_key, content_type, file_name FROM wms.files WHERE id = $1 AND organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!row) throw new NotFoundException(`File ${id} not found`);
    if (row.location_id) assertLocationInScope(ctx, row.location_id);
    const body = await this.store.get(row.storage_key);
    await this.dataSource.transaction((m) =>
      this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: row.location_id,
        action: 'file.downloaded',
        subjectKind: 'file',
        subjectId: id,
        actorUserId: ctx.actor.userId,
      }),
    );
    return {
      body,
      contentType: row.content_type as string,
      fileName: row.file_name as string | null,
    };
  }
}
