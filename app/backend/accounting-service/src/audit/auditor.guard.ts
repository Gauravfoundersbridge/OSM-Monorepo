import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { OrgContext } from '../common/org-context.service';
import { AppConfig } from '../config/config';
import { auditorMayCall, datesInWindow, Window } from './audit-rules';

export interface AuditScope {
  user: string;
  windows: Array<Window & { entityId: string; engagementId: string }>;
}

type AuditRequest = Request & {
  booksAudit?: AuditScope;
  user?: { role?: string; email?: string; sub?: string };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The caller's role and who they are. With login on, both come from the verified token
 * (Spec 0 login design: claims `role`, `sub`, email) once auth-service issues them (B-14);
 * until then nobody is an auditor in production. With AUTH_DISABLED (local and test only)
 * the `x-user-role` and `x-user-id` headers stand in, so auditor access can be tried.
 */
export function callerOf(
  request: AuditRequest,
  authDisabled: boolean,
): { role: string | null; user: string | null } {
  if (authDisabled) {
    const role = request.headers['x-user-role'];
    const user = request.headers['x-user-id'];
    return {
      role: typeof role === 'string' ? role.toLowerCase() : null,
      user: typeof user === 'string' ? user.toLowerCase() : null,
    };
  }
  return {
    role: request.user?.role?.toLowerCase() ?? null,
    user: (request.user?.email ?? request.user?.sub ?? null)?.toLowerCase() ?? null,
  };
}

/**
 * Auditors (Spec 3 §2, acceptance scenario 17) read only: reports, the ledger, entries and
 * the auditor pack, for the companies and fiscal years they were given. Every other
 * caller passes untouched.
 */
@Injectable()
export class AuditorGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly orgContext: OrgContext,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<AuditRequest>();
    if (!request.path.startsWith('/books/')) return true;
    const caller = callerOf(request, this.config.get<AppConfig>('app')?.authDisabled ?? false);
    if (caller.role !== 'auditor') return true;

    const decision = auditorMayCall(request.method, request.path);
    if (!decision.allow) throw new ForbiddenException(decision.reason);
    const org = request.headers['x-organisation-id'];
    if (typeof org !== 'string' || !UUID.test(org) || !caller.user)
      throw new ForbiddenException('audit.no_access: No audit access for this user');

    const rows: Array<{ id: string; entity_id: string; year_from: string; year_to: string }> =
      await this.orgContext.run(org, (m) =>
        m.query(
          `SELECT id, entity_id, year_from::text, year_to::text FROM books.audit_engagements
            WHERE organisation_id = $1 AND status = 'active' AND email = $2`,
          [org.toLowerCase(), caller.user],
        ),
      );
    if (!rows.length)
      throw new ForbiddenException('audit.no_access: No audit access for this user');
    const scope: AuditScope = {
      user: caller.user,
      windows: rows.map((r) => ({
        engagementId: r.id,
        entityId: r.entity_id,
        from: r.year_from,
        to: r.year_to,
      })),
    };
    request.booksAudit = scope;

    const entityId = typeof request.query.entityId === 'string' ? request.query.entityId : null;
    if (entityId && !scope.windows.some((w) => w.entityId === entityId))
      throw new ForbiddenException('audit.no_access: No audit access for this company');
    if (decision.checkDates) {
      const from = request.query.from as string | undefined;
      const to = request.query.to as string | undefined;
      if (!scope.windows.some((w) => w.entityId === entityId && datesInWindow(from, to, w)))
        throw new ForbiddenException('audit.window: Choose dates inside the year under audit');
    }
    const journal = /^\/books\/journals\/([0-9a-f-]{36})$/i.exec(request.path)?.[1];
    if (journal) {
      const [row] = await this.orgContext.run(org, (m) =>
        m.query(
          `SELECT entity_id, journal_date::text AS d FROM books.journals WHERE id = $1 AND organisation_id = $2`,
          [journal, org.toLowerCase()],
        ),
      );
      if (
        row &&
        !scope.windows.some((w) => w.entityId === row.entity_id && row.d >= w.from && row.d <= w.to)
      )
        throw new ForbiddenException('audit.window: This entry is outside the year under audit');
    }
    return true;
  }
}

/** The auditor's scope on this request, or undefined for everyone else. */
export const AuditScopeOf = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuditRequest>().booksAudit,
);

/** The auditor's windows for a company, or undefined for everyone else. */
export function windowsFor(scope: AuditScope | undefined, entityId: string): Window[] | undefined {
  if (!scope) return undefined;
  const windows = scope.windows.filter((w) => w.entityId === entityId);
  if (!windows.length)
    throw new ForbiddenException('audit.no_access: No audit access for this company');
  return windows;
}
