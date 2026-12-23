import { apiClient } from '../api/client';

/** Operations dashboard (Build Spec 1 §7.6): every number links to its filtered list. */
export interface DashboardItem {
  label: string;
  value: number | string;
  link?: string | null;
  tone?: 'ok' | 'warn' | 'critical' | 'info' | null;
}

export interface DashboardCard {
  key: string;
  title: string;
  items: DashboardItem[];
}

export async function getOpsDashboard(
  query: { locationId?: string; channel?: string } = {},
): Promise<DashboardCard[]> {
  const params = Object.fromEntries(Object.entries(query).filter(([, v]) => v));
  const data = (await apiClient.get<{ cards?: DashboardCard[] }>('/v1/oms/dashboard', { params }))
    .data;
  return data?.cards ?? [];
}

/** Links from the API are module-relative (`/orders/...`) or bare (`all?tab=…`); normalise. */
export function dashboardHref(link: string | null | undefined): string | null {
  if (!link) return null;
  if (/^https?:\/\//.test(link)) return link;
  if (link.startsWith('/orders')) return link;
  if (link.startsWith('/oms')) return `/orders${link.slice(4)}`;
  return `/orders/${link.replace(/^\//, '')}`;
}
