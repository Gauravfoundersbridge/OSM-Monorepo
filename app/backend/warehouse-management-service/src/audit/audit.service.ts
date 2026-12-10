import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AuditEntry } from './entities/audit-entry.entity';

export type AuditInput = Pick<
  AuditEntry,
  'organisationId' | 'action' | 'subjectKind' | 'subjectId'
> &
  Partial<
    Pick<
      AuditEntry,
      'locationId' | 'actorUserId' | 'supervisorUserId' | 'deviceId' | 'before' | 'after' | 'reason'
    >
  >;

/** Writes domain audit rows (spec §14) inside the caller's transaction. */
@Injectable()
export class AuditService {
  async record(manager: EntityManager, input: AuditInput): Promise<AuditEntry> {
    const repository = manager.getRepository(AuditEntry);
    return repository.save(repository.create({ ...input, occurredAt: new Date() }));
  }
}
