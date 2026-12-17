import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OrgContext } from '../common/org-context.service';
import { todayInIndia } from '../tax/tax-rates.service';
import {
  AGE_BUCKETS,
  AgeBucket,
  bucketOf,
  daysBetween,
  REFERENCE_LABELS,
  tieModeOf,
} from './close-rules';

export interface TieOutRow {
  accountId: string;
  code: string;
  name: string;
  systemKey: string | null;
  controlKind: string;
  mode: 'items' | 'balance';
  /** Debit balance positive (receivables), credit negative (payables, accruals). */
  balancePaise: number;
  openItems: number;
  /** Open items older than 45 days. */
  staleItems: number;
  /** Balance not carried by any order, AWB, document or settlement reference. */
  unreferencedPaise: number;
  oldestDays: number | null;
  buckets: Record<AgeBucket, number>;
  /** Invoices or bills whose open item differs from the document's balance. */
  mismatches: number;
  status: 'tied' | 'not_tied' | 'balance_only';
}

export interface TieOutReport {
  asOf: string;
  rows: TieOutRow[];
  tied: number;
  notTied: number;
}

export interface OpenItem {
  kind: string | null;
  label: string;
  ref: string | null;
  partyId: string | null;
  partyName: string | null;
  netPaise: number;
  firstDate: string;
  ageDays: number;
  documentNo: string | null;
  documentBalancePaise: number | null;
  mismatch: boolean;
}

const STALE_DAYS = 45;

interface Group {
  account_id: string;
  k: string | null;
  r: string | null;
  party_id: string | null;
  net: string;
  first: string | Date;
}

/**
 * Control account tie-outs (Spec 3 §8.3, §16): a control account is tied when every rupee in
 * it belongs to a named open item and invoices and bills agree with their own balances.
 * Computed from posted journal lines up to `asOf`.
 */
@Injectable()
export class TieOutsService {
  constructor(private readonly orgContext: OrgContext) {}

  report(organisationId: string, entityId: string, asOf: string): Promise<TieOutReport> {
    return this.orgContext.run(organisationId, (manager) =>
      this.reportIn(manager, organisationId, entityId, asOf),
    );
  }

  items(
    organisationId: string,
    entityId: string,
    accountId: string,
    asOf: string,
  ): Promise<OpenItem[]> {
    return this.orgContext.run(organisationId, (manager) =>
      this.itemsIn(manager, organisationId, entityId, accountId, asOf),
    );
  }

  async itemsIn(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    accountId: string,
    asOf: string,
  ): Promise<OpenItem[]> {
    {
      const [account] = await manager.query(
        `SELECT id FROM books.accounts WHERE organisation_id = $1 AND entity_id = $2 AND id = $3 AND control_kind IS NOT NULL`,
        [organisationId, entityId, accountId],
      );
      if (!account) throw new NotFoundException(`Control account ${accountId} not found`);
      const groups = await this.groups(manager, organisationId, entityId, asOf, [accountId]);
      const docs = await this.documentBalances(manager, organisationId, groups, asOf);
      const names = await this.partyNames(
        manager,
        organisationId,
        groups.map((g) => g.party_id),
      );
      return groups
        .filter((g) => Number(g.net) !== 0)
        .map((g): OpenItem => {
          const net = Number(g.net);
          const doc = g.k ? docs.get(`${g.k}:${g.r}`) : undefined;
          const first = dateText(g.first);
          return {
            kind: g.k,
            label: g.k ? `${REFERENCE_LABELS[g.k] ?? g.k} ${doc?.no ?? g.r}` : 'No reference',
            ref: g.r,
            partyId: g.party_id,
            partyName: g.party_id ? (names.get(g.party_id) ?? null) : null,
            netPaise: net,
            firstDate: first,
            ageDays: daysBetween(first, asOf),
            documentNo: doc?.no ?? null,
            documentBalancePaise: doc ? doc.balance : null,
            mismatch: !!doc && doc.balance !== null && doc.balance !== Math.abs(net),
          };
        })
        .sort((a, b) => a.firstDate.localeCompare(b.firstDate));
    }
  }

  async reportIn(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    asOf: string,
  ): Promise<TieOutReport> {
    const accounts: Array<{
      id: string;
      code: string;
      name: string;
      system_key: string | null;
      control_kind: string;
    }> = await manager.query(
      `SELECT id, code, name, system_key, control_kind FROM books.accounts
        WHERE organisation_id = $1 AND entity_id = $2 AND control_kind IS NOT NULL ORDER BY code`,
      [organisationId, entityId],
    );
    const groups = await this.groups(
      manager,
      organisationId,
      entityId,
      asOf,
      accounts.map((a) => a.id),
    );
    const docs = await this.documentBalances(manager, organisationId, groups, asOf);
    const rows: TieOutRow[] = [];
    for (const a of accounts) {
      const mine = groups.filter((g) => g.account_id === a.id);
      if (!mine.length) continue;
      const mode = tieModeOf(a.system_key, a.control_kind);
      const buckets = Object.fromEntries(AGE_BUCKETS.map((b) => [b, 0])) as Record<
        AgeBucket,
        number
      >;
      let balance = 0;
      let unreferenced = 0;
      let open = 0;
      let stale = 0;
      let mismatches = 0;
      let oldest: number | null = null;
      for (const g of mine) {
        const net = Number(g.net);
        balance += net;
        if (net === 0) continue;
        if (!g.k) {
          unreferenced += net;
          continue;
        }
        open += 1;
        const age = daysBetween(dateText(g.first), asOf);
        oldest = oldest === null ? age : Math.max(oldest, age);
        if (age > STALE_DAYS) stale += 1;
        buckets[bucketOf(age)] += net;
        const doc = docs.get(`${g.k}:${g.r}`);
        if (doc && doc.balance !== null && doc.balance !== Math.abs(net)) mismatches += 1;
      }
      if (balance === 0 && open === 0 && unreferenced === 0) continue;
      rows.push({
        accountId: a.id,
        code: a.code,
        name: a.name,
        systemKey: a.system_key,
        controlKind: a.control_kind,
        mode,
        balancePaise: balance,
        openItems: open,
        staleItems: stale,
        unreferencedPaise: unreferenced,
        oldestDays: oldest,
        buckets,
        mismatches,
        status:
          mode === 'balance'
            ? 'balance_only'
            : unreferenced === 0 && mismatches === 0
              ? 'tied'
              : 'not_tied',
      });
    }
    return {
      asOf,
      rows,
      tied: rows.filter((r) => r.status === 'tied').length,
      notTied: rows.filter((r) => r.status === 'not_tied').length,
    };
  }

  private async groups(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    asOf: string,
    accountIds: string[],
  ): Promise<Group[]> {
    if (!accountIds.length) return [];
    // One row per reference; lines without a reference are kept apart per party.
    return manager.query(
      `SELECT jl.account_id, jl.sub_ledger_kind AS k, jl.sub_ledger_id AS r,
              max(jl.party_id::text) AS party_id,
              sum(jl.debit_base_paise - jl.credit_base_paise)::bigint AS net,
              min(jl.journal_date)::text AS first
         FROM books.journal_lines jl JOIN books.journals j ON j.id = jl.journal_id
        WHERE jl.organisation_id = $1 AND jl.entity_id = $2 AND jl.journal_date <= $3
          AND j.status IN ('posted', 'reversed') AND jl.account_id = ANY($4::uuid[])
        GROUP BY jl.account_id, jl.sub_ledger_kind, jl.sub_ledger_id,
                 CASE WHEN jl.sub_ledger_kind IS NULL THEN jl.party_id END`,
      [organisationId, entityId, asOf, accountIds],
    );
  }

  /**
   * Current balances of the invoices and bills behind open items. They are compared only
   * when `asOf` is today or later (`balance` null otherwise): a document's balance today
   * says nothing about a past date.
   */
  private async documentBalances(
    manager: EntityManager,
    organisationId: string,
    groups: Group[],
    asOf: string,
  ): Promise<Map<string, { no: string | null; balance: number | null }>> {
    const map = new Map<string, { no: string | null; balance: number | null }>();
    const compare = asOf >= todayInIndia();
    const ids = (kind: string) =>
      [...new Set(groups.filter((g) => g.k === kind && g.r).map((g) => g.r!))].filter((id) =>
        /^[0-9a-f-]{36}$/i.test(id),
      );
    const sources = [
      ['invoice', 'invoices', 'invoice_no', true],
      ['bill', 'bills', 'bill_no', true],
      ['purchase_receive', 'purchase_receives', 'receive_no', false],
    ] as const;
    for (const [kind, table, column, hasBalance] of sources) {
      const list = ids(kind);
      if (!list.length) continue;
      const rows = await manager.query(
        `SELECT id, ${column} AS no${hasBalance ? ', balance_paise' : ''} FROM books.${table}
          WHERE organisation_id = $1 AND id = ANY($2::uuid[])`,
        [organisationId, list],
      );
      for (const r of rows)
        map.set(`${kind}:${r.id}`, {
          no: r.no,
          balance: hasBalance && compare ? Number(r.balance_paise) : null,
        });
    }
    return map;
  }

  private async partyNames(
    manager: EntityManager,
    organisationId: string,
    ids: Array<string | null>,
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map();
    const rows = await manager.query(
      `SELECT id, display_name FROM books.contacts WHERE organisation_id = $1 AND id = ANY($2::uuid[])`,
      [organisationId, unique],
    );
    return new Map(rows.map((r: { id: string; display_name: string }) => [r.id, r.display_name]));
  }
}

function dateText(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}
