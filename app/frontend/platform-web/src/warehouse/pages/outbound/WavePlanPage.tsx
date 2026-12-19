import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { WaveCriteria, WavePreview, WaveRequest } from '../../api/types';
import {
  useCreateWaveMutation,
  usePreviewWaveMutation,
  useWaveRulesQuery,
} from '../../api/warehouseApi';
import {
  Checkbox,
  EmptyState,
  NumberInput,
  PageHeader,
  Select,
  TextInput,
  humanise,
  usePermission,
} from '../../components';
import { useResultToast } from '../inventory/inventory-utils';
import { formatQty } from '../page-utils';
import { RequireLocation } from '../RequireLocation';
import { OutboundNav } from './OutboundKit';
import { PICK_MODE_LABELS, splitList } from './outbound-utils';

interface Form {
  ruleId: string;
  cutoffWithinHours: string;
  lineMode: string;
  priorityOnly: boolean;
  courierAccountIds: string;
  channelIds: string;
  pickMode: string;
  maxOrders: string;
  maxLines: string;
  clusterSize: string;
  batchMaxOrders: string;
  orderIds: string;
}

const num = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v));

/** Form → request: blank fields fall back to the chosen rule's values on the server. */
function toRequest(locationId: string, f: Form): WaveRequest {
  const criteria: WaveCriteria = {
    cutoffWithinHours: num(f.cutoffWithinHours),
    lineMode: (f.lineMode || undefined) as WaveCriteria['lineMode'],
    priorityOnly: f.priorityOnly || undefined,
    courierAccountIds: splitList(f.courierAccountIds),
    channelIds: splitList(f.channelIds),
    pickMode: (f.pickMode || undefined) as WaveCriteria['pickMode'],
    maxOrders: num(f.maxOrders),
    maxLines: num(f.maxLines),
    clusterSize: num(f.clusterSize),
    batchMaxOrders: num(f.batchMaxOrders),
  };
  const set = Object.fromEntries(
    Object.entries(criteria).filter(([, v]) => v !== undefined),
  ) as WaveCriteria;
  return {
    locationId,
    ruleId: f.ruleId || undefined,
    criteria: Object.keys(set).length ? set : undefined,
    orderIds: splitList(f.orderIds),
  };
}

function describeCriteria(c: WaveCriteria): string {
  const parts = [
    c.cutoffWithinHours !== undefined && `cut-off within ${c.cutoffWithinHours} h`,
    c.lineMode && c.lineMode !== 'any' && `${c.lineMode}-line`,
    c.priorityOnly && 'priority only',
    c.courierAccountIds?.length && `couriers ${c.courierAccountIds.join(', ')}`,
    c.channelIds?.length && `channels ${c.channelIds.join(', ')}`,
    c.pickMode && PICK_MODE_LABELS[c.pickMode],
    c.maxOrders && `max ${c.maxOrders} orders`,
    c.maxLines && `max ${c.maxLines} lines`,
    c.clusterSize && `${c.clusterSize} orders per cart`,
    c.batchMaxOrders && `batch up to ${c.batchMaxOrders}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'every ready order';
}

/**
 * Plan a wave (spec §7.2, task.md P7-FE-01): start from a wave rule, adjust the criteria,
 * preview the simulation (orders, pick lists, what is left out and why), then create the
 * draft. Release happens on the wave record.
 */
export function WavePlanPage(): JSX.Element {
  return <RequireLocation>{(locationId) => <Planner locationId={locationId} />}</RequireLocation>;
}

function Planner({ locationId }: { locationId: string }): JSX.Element {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const report = useResultToast();
  const canManage = usePermission('wms.waves.manage');
  const { data: rules } = useWaveRulesQuery(locationId);
  const [preview, previewState] = usePreviewWaveMutation();
  const [create, createState] = useCreateWaveMutation();
  const [result, setResult] = useState<{ key: string; preview: WavePreview } | null>(null);
  const [form, setForm] = useState<Form>({
    ruleId: '',
    cutoffWithinHours: params.get('cutoff_within_hours') ?? '',
    lineMode: params.get('line_mode') ?? '',
    priorityOnly: false,
    courierAccountIds: params.get('courier') ?? '',
    channelIds: params.get('channel') ?? '',
    pickMode: '',
    maxOrders: '',
    maxLines: '',
    clusterSize: '',
    batchMaxOrders: '',
    orderIds: params.get('orders')?.split(',').join(', ') ?? '',
  });
  const request = useMemo(() => toRequest(locationId, form), [locationId, form]);
  const key = JSON.stringify(request);
  const fresh = result?.key === key ? result.preview : null;
  const rule = rules?.find((r) => r.id === form.ruleId);
  const set = (patch: Partial<Form>): void => setForm((f) => ({ ...f, ...patch }));

  if (!canManage) return <EmptyState title="Planning waves needs the wave manager permission" />;

  const runPreview = async (): Promise<void> => {
    const res = await preview(request);
    if ('data' in res && res.data) setResult({ key, preview: res.data });
    else report(res, '');
  };

  const createDraft = async (): Promise<void> => {
    const res = await create(request);
    if (report(res, 'Draft wave created') && 'data' in res && res.data)
      navigate(`/warehouse/outbound/waves/${res.data.id}`);
  };

  return (
    <>
      <PageHeader
        title="Plan a wave"
        subtitle="Preview is a simulation: nothing is reserved or written until you create the wave and release it."
        crumbs={[
          { label: 'Outbound' },
          { label: 'Waves', to: '/warehouse/outbound/waves' },
          { label: 'Plan' },
        ]}
      />
      <OutboundNav />
      <div className="wms-card">
        <h2>Rule and criteria</h2>
        <div className="wms-form-grid three">
          <Select
            label="Wave rule"
            value={form.ruleId}
            placeholder="No rule (criteria below)"
            options={(rules ?? [])
              .filter((r) => r.isActive)
              .map((r) => ({ value: r.id, label: `${r.name} (priority ${r.priority})` }))}
            onChange={(e) => set({ ruleId: e.target.value })}
            hint={
              rule
                ? `Rule: ${describeCriteria({ ...rule.conditions, ...rule.outcome })}`
                : 'Blank fields below use the rule’s values.'
            }
          />
          <NumberInput
            label="Cut-off within (hours)"
            value={form.cutoffWithinHours}
            min={0}
            max={720}
            onChange={(e) => set({ cutoffWithinHours: e.target.value })}
          />
          <Select
            label="Lines per order"
            value={form.lineMode}
            placeholder="Rule default"
            options={[
              { value: 'single', label: 'Single-line only' },
              { value: 'multi', label: 'Multi-line only' },
              { value: 'any', label: 'Any' },
            ]}
            onChange={(e) => set({ lineMode: e.target.value })}
          />
          <TextInput
            label="Couriers"
            value={form.courierAccountIds}
            placeholder="Comma-separated courier accounts"
            onChange={(e) => set({ courierAccountIds: e.target.value })}
          />
          <TextInput
            label="Channels"
            value={form.channelIds}
            placeholder="Comma-separated channels"
            onChange={(e) => set({ channelIds: e.target.value })}
          />
          <Select
            label="Pick mode"
            value={form.pickMode}
            placeholder="Rule default"
            options={Object.entries(PICK_MODE_LABELS).map(([value, label]) => ({ value, label }))}
            onChange={(e) => set({ pickMode: e.target.value })}
          />
          <NumberInput
            label="Max orders"
            value={form.maxOrders}
            min={1}
            max={5000}
            onChange={(e) => set({ maxOrders: e.target.value })}
          />
          <NumberInput
            label="Max lines"
            value={form.maxLines}
            min={1}
            max={20000}
            onChange={(e) => set({ maxLines: e.target.value })}
          />
          <NumberInput
            label="Orders per cart (cluster)"
            value={form.clusterSize}
            min={1}
            max={48}
            onChange={(e) => set({ clusterSize: e.target.value })}
          />
          <NumberInput
            label="Orders per batch list"
            value={form.batchMaxOrders}
            min={2}
            max={500}
            onChange={(e) => set({ batchMaxOrders: e.target.value })}
          />
          <TextInput
            label="Only these orders"
            value={form.orderIds}
            placeholder="OMS order ids, comma-separated"
            onChange={(e) => set({ orderIds: e.target.value })}
          />
          <Checkbox
            label="Priority orders only"
            checked={form.priorityOnly}
            onChange={(e) => set({ priorityOnly: e.target.checked })}
          />
        </div>
        <span className="wms-row-actions">
          <button
            type="button"
            className="wms-btn"
            disabled={previewState.isLoading}
            onClick={runPreview}
          >
            {previewState.isLoading ? 'Simulating…' : 'Preview'}
          </button>
          <button
            type="button"
            className="wms-btn primary"
            disabled={!fresh || fresh.totals.orders === 0 || createState.isLoading}
            title={!fresh ? 'Preview the current criteria first' : undefined}
            onClick={createDraft}
          >
            Create draft wave
          </button>
        </span>
        {result && !fresh && (
          <p className="wms-muted">The criteria changed since the preview: preview again.</p>
        )}
      </div>
      {fresh && <PreviewView preview={fresh} />}
    </>
  );
}

function PreviewView({ preview: p }: { preview: WavePreview }): JSX.Element {
  return (
    <>
      <div className="wms-card" aria-label="Wave preview">
        <h2>Preview</h2>
        <p>
          <strong>{formatQty(p.totals.orders)}</strong> order(s), {formatQty(p.totals.lines)}{' '}
          line(s), {formatQty(p.totals.units)} unit(s) in {formatQty(p.totals.picklists)} pick
          list(s)
          {p.kind ? ` · ${humanise(p.kind)} wave` : ''}
        </p>
        <p className="wms-muted">
          {formatQty(p.readyOrders)} ready · {formatQty(p.matched)} match the criteria
          {p.cappedOut > 0
            ? ` · ${formatQty(p.cappedOut)} over the caps wait for the next wave`
            : ''}
          {p.excluded.length > 0 ? ` · ${p.excluded.length} left out (below)` : ''}
        </p>
        <p className="wms-muted">Criteria: {describeCriteria(p.criteria)}</p>
        {p.picklists.length > 0 && (
          <table className="wms-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Mode</th>
                <th className="num">Orders</th>
                <th className="num">Lines</th>
                <th className="num">Units</th>
                <th className="num">Bins</th>
              </tr>
            </thead>
            <tbody>
              {p.picklists.map((l, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{humanise(l.kind)}</td>
                  <td className="num">{formatQty(l.orderIds.length)}</td>
                  <td className="num">{formatQty(l.lineCount)}</td>
                  <td className="num">{formatQty(l.units)}</td>
                  <td className="num">{formatQty(l.bins)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {p.excluded.length > 0 && (
        <div className="wms-card">
          <h2>Left out</h2>
          <table className="wms-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Why</th>
                <th>SKU</th>
                <th className="num">Short</th>
              </tr>
            </thead>
            <tbody>
              {p.excluded.map((e) => (
                <tr key={e.orderId}>
                  <td>{e.orderNo ?? e.orderId}</td>
                  <td>
                    {e.reason === 'stock_short' ? 'Not enough pickable stock' : 'Not reserved'}
                  </td>
                  <td>{e.skuCode ?? e.skuId}</td>
                  <td className="num">{formatQty(e.shortQty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
