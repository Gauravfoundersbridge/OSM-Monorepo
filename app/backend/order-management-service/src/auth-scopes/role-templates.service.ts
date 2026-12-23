import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

const TTL_MS = 60_000;

/** Role → permission codes, brand overrides first, built-in rows second; cached for a minute. */
@Injectable()
export class RoleTemplatesService {
  private cache = new Map<string, { at: number; perms: string[] }>();

  constructor(private readonly dataSource: DataSource) {}

  async permissionsFor(organisationId: string | null, role: string): Promise<string[]> {
    const key = `${organisationId ?? '-'}:${role}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.perms;
    const rows: { permissions: string[] }[] = await this.dataSource.query(
      `SELECT permissions FROM oms_role_templates
        WHERE role = $1 AND (organisation_id = $2 OR organisation_id IS NULL)
        ORDER BY organisation_id NULLS LAST LIMIT 1`,
      [role, organisationId],
    );
    const perms = rows[0]?.permissions ?? [];
    this.cache.set(key, { at: Date.now(), perms });
    return perms;
  }

  async list(organisationId: string) {
    return this.dataSource.query(
      `SELECT DISTINCT ON (role) id, organisation_id AS "organisationId", role, label, permissions
         FROM oms_role_templates WHERE organisation_id = $1 OR organisation_id IS NULL
        ORDER BY role, organisation_id NULLS LAST`,
      [organisationId],
    );
  }
}
