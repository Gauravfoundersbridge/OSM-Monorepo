/**
 * Flattens the dashboard sections into generic cards (`{ key, title, items: [{label, value,
 * link, tone}] }`), the shape the web renders (§7.6 "every number links to the filtered list").
 */
export interface DashboardCardItem {
  label: string;
  value: number | string;
  link?: string | null;
  tone?: 'ok' | 'warn' | 'critical' | 'info' | null;
}
export interface DashboardCard {
  key: string;
  title: string;
  items: DashboardCardItem[];
}

type Counted = { count: number; link?: string | null };
type Keyed = { key: string; label: string; count: number; link?: string | null };

const warnIf = (n: number) => (n > 0 ? ('warn' as const) : ('ok' as const));
const critIf = (n: number) => (n > 0 ? ('critical' as const) : ('ok' as const));
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toCards(v: any): DashboardCard[] {
  const cards: DashboardCard[] = [];
  const item = (label: string, c: Counted | undefined, tone?: DashboardCardItem['tone']) => ({
    label,
    value: c?.count ?? 0,
    link: c?.link ?? null,
    tone: tone ?? null,
  });

  if (v.funnel)
    cards.push({
      key: 'funnel',
      title: 'Orders today',
      items: [
        ...(v.funnel.items as Keyed[]).map((i) => ({
          label: i.label,
          value: i.count,
          link: i.link ?? null,
        })),
        item('On hold', v.funnel.onHold, warnIf(v.funnel.onHold?.count ?? 0)),
        item('Cancelled', v.funnel.cancelled),
      ],
    });
  if (v.risk)
    cards.push({
      key: 'risk',
      title: 'Verify (risk)',
      items: [
        item(
          'Awaiting customer',
          v.risk.awaitingCustomer,
          warnIf(v.risk.awaitingCustomer?.count ?? 0),
        ),
        item('Call desk', v.risk.deskCall, critIf(v.risk.deskCall?.count ?? 0)),
        item('Held', v.risk.held, warnIf(v.risk.held?.count ?? 0)),
      ],
    });
  if (Array.isArray(v.cutoffs) && v.cutoffs.length)
    cards.push({
      key: 'cutoffs',
      title: 'Cut-offs today',
      items: v.cutoffs
        .slice(0, 8)
        .map(
          (c: {
            locationName: string;
            courierLabel: string;
            cutoffTime: string;
            ordersAtRisk: number;
            link?: string;
          }) => ({
            label: `${c.locationName} · ${c.courierLabel} · ${c.cutoffTime}`,
            value: c.ordersAtRisk,
            link: c.link ?? null,
            tone: warnIf(c.ordersAtRisk),
          }),
        ),
    });
  if (v.slaBreaches)
    cards.push({
      key: 'sla',
      title: 'SLA breaches',
      items: [
        {
          label: 'Open',
          value: v.slaBreaches.open,
          link: v.slaBreaches.link,
          tone: critIf(v.slaBreaches.open),
        },
        ...(v.slaBreaches.byKind as Keyed[]).map((k) => ({
          label: k.label,
          value: k.count,
          link: k.link ?? null,
        })),
      ],
    });
  if (v.ndr)
    cards.push({
      key: 'ndr',
      title: 'NDR open',
      items: [
        { label: 'Open', value: v.ndr.open, link: v.ndr.link, tone: warnIf(v.ndr.open) },
        ...(v.ndr.byAge as Keyed[]).map((k) => ({
          label: k.label,
          value: k.count,
          link: k.link ?? null,
        })),
      ],
    });
  if (v.returns || v.refunds)
    cards.push({
      key: 'returns',
      title: 'Returns and refunds',
      items: [
        item(
          'Returns to approve',
          v.returns?.pendingApproval,
          warnIf(v.returns?.pendingApproval?.count ?? 0),
        ),
        item('Returns to receive', v.returns?.pendingReceipt),
        item(
          'Refunds to approve',
          v.refunds?.pendingApproval,
          warnIf(v.refunds?.pendingApproval?.count ?? 0),
        ),
        item('Refunds failed', v.refunds?.failed, critIf(v.refunds?.failed?.count ?? 0)),
        {
          label: 'Refund value pending',
          value: rupees(v.refunds?.pendingPaise ?? 0),
          link: v.refunds?.pendingApproval?.link ?? null,
          tone: null,
        },
      ],
    });
  if (v.couriers)
    cards.push({
      key: 'couriers',
      title: 'Courier health',
      items: [
        item(
          'Label failures today',
          v.couriers.labelFailuresToday,
          critIf(v.couriers.labelFailuresToday?.count ?? 0),
        ),
        item(
          'Pickups missed (7 d)',
          v.couriers.pickupsMissed7d,
          warnIf(v.couriers.pickupsMissed7d?.count ?? 0),
        ),
        ...(v.couriers.accounts ?? [])
          .filter((a: { health: string }) => a.health === 'down' || a.health === 'degraded')
          .map((a: { label: string; health: string; link?: string }) => ({
            label: a.label,
            value: a.health,
            link: a.link ?? null,
            tone: a.health === 'down' ? 'critical' : 'warn',
          })),
      ],
    });
  if (v.channels)
    cards.push({
      key: 'channels',
      title: 'Channel sync',
      items: v.channels.connections?.length
        ? v.channels.connections.map(
            (c: {
              name: string;
              status: string;
              health: string;
              failures24h: number;
              pushErrors: number;
              link?: string;
            }) => ({
              label: c.name,
              value:
                c.failures24h || c.pushErrors
                  ? `${c.failures24h} sync / ${c.pushErrors} push errors`
                  : c.status,
              link: c.link ?? null,
              tone: c.failures24h || c.pushErrors || c.health === 'down' ? 'warn' : 'ok',
            }),
          )
        : [{ label: 'No channel connected', value: '—', link: '/orders/channels', tone: 'info' }],
    });
  if (Array.isArray(v.topExceptions) && v.topExceptions.length)
    cards.push({
      key: 'exceptions',
      title: 'Top exceptions',
      items: (v.topExceptions as Keyed[]).map((e) => ({
        label: e.label,
        value: e.count,
        link: e.link ?? null,
        tone: 'warn' as const,
      })),
    });
  return cards;
}
