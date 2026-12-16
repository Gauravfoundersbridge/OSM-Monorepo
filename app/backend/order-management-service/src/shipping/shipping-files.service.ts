import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ShippingFile, ShippingFileKind } from '../shipments/entities/shipment.entity';

export const CONTENT_TYPES = {
  pdf: 'application/pdf',
  zpl: 'application/zpl',
  csv: 'text/csv; charset=utf-8',
} as const;

/** Labels, manifests and POD documents (stand-in for the platform file store). */
@Injectable()
export class ShippingFilesService {
  constructor(@InjectRepository(ShippingFile) private readonly files: Repository<ShippingFile>) {}

  async save(
    organisationId: string,
    file: { kind: ShippingFileKind; contentType: string; filename: string; content: Buffer },
    manager?: EntityManager,
  ): Promise<string> {
    const repo = manager ? manager.getRepository(ShippingFile) : this.files;
    const row = await repo.save(
      repo.create({
        organisationId,
        kind: file.kind,
        contentType: file.contentType,
        filename: file.filename,
        sizeBytes: file.content.length,
        content: file.content,
      }),
    );
    return row.id;
  }

  async get(organisationId: string, id: string): Promise<ShippingFile> {
    const file = await this.files
      .createQueryBuilder('f')
      .addSelect('f.content')
      .where('f.id = :id AND f.organisation_id = :organisationId', { id, organisationId })
      .getOne();
    if (!file) throw new NotFoundException('File not found.');
    return file;
  }
}

/** Public URL path of a stored file (relative to the API base). */
export const fileUrl = (id: string) => `/v1/shipping/files/${id}`;
