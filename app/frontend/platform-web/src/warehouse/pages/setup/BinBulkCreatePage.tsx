import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useBinTypesQuery, useBulkCreateBinsMutation, useZonesQuery } from '../../api/warehouseApi';
import type { BulkCreateInput, BulkCreateReport } from '../../api/types';
import { Checkbox, KpiCard, PageHeader, Select, TextInput, useToast } from '../../components';
import { RequireLocation } from '../RequireLocation';
import { formatQty } from '../page-utils';
import { NEW_PATTERN, PatternForm, patternSize, sampleCode, validatePattern } from './setup-utils';

type Step = 'pattern' | 'preview' | 'result';
const STEPS: { value: Step; label: string }[] = [
  { value: 'pattern', label: '1. Pattern' },
  { value: 'preview', label: '2. Preview' },
  { value: 'result', label: '3. Result' },
];

/** Bulk-create wizard: pattern → preview (dry run) → confirm → result (task.md P2-FE-04). */
export function BinBulkCreatePage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Bulk create bins"
        subtitle="Generate a whole rack layout at once. Codes follow zone-aisle-rack-shelf-bin; pick sequence walks the aisles in a serpentine."
        crumbs={[
          { label: 'Setup', to: '/warehouse/setup' },
          { label: 'Bins', to: '/warehouse/setup/bins' },
          { label: 'Bulk create' },
        ]}
      />
      <RequireLocation>{(locationId) => <Wizard locationId={locationId} />}</RequireLocation>
    </>
  );
}

function Wizard({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const zones = useZonesQuery(locationId);
  const binTypes = useBinTypesQuery();
  const [run, runState] = useBulkCreateBinsMutation();
  const [step, setStep] = useState<Step>('pattern');
  const [form, setForm] = useState<PatternForm>(NEW_PATTERN);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<BulkCreateReport | null>(null);
  const [result, setResult] = useState<BulkCreateReport | null>(null);

  const zone = zones.data?.find((z) => z.id === form.zoneId);
  const count = patternSize(form);
  const set =
    (key: keyof PatternForm, upper = false) =>
    (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: upper ? e.target.value.toUpperCase() : e.target.value }));

  const body = (dryRun: boolean): BulkCreateInput => ({
    locationId,
    zoneId: form.zoneId,
    binTypeId: form.binTypeId,
    ...(form.prefix ? { prefix: form.prefix } : {}),
    aisles: { from: Number(form.aisleFrom), to: Number(form.aisleTo) },
    racks: { from: Number(form.rackFrom), to: Number(form.rackTo) },
    shelves: { from: form.shelfFrom, to: form.shelfTo },
    bins: { from: Number(form.binFrom), to: Number(form.binTo) },
    isPickable: form.isPickable,
    isReceivable: form.isReceivable,
    mixedSkuAllowed: form.mixedSkuAllowed,
    mixedBatchAllowed: form.mixedBatchAllowed,
    dryRun,
  });

  const toPreview = async (): Promise<void> => {
    const found = validatePattern(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    const response = await run(body(true));
    if ('error' in response) {
      toast((response.error as { message: string }).message, 'error');
      return;
    }
    setPreview(response.data);
    setStep('preview');
  };

  const confirm = async (): Promise<void> => {
    const response = await run(body(false));
    if ('error' in response) {
      toast((response.error as { message: string }).message, 'error');
      return;
    }
    setResult(response.data);
    setStep('result');
    toast(`${response.data.created} bins created`, 'success');
  };

  return (
    <>
      <ol className="wms-steps" aria-label="Steps">
        {STEPS.map((s) => (
          <li
            key={s.value}
            aria-current={s.value === step ? 'step' : undefined}
            className={s.value === step ? 'current' : ''}
          >
            {s.label}
          </li>
        ))}
      </ol>

      {step === 'pattern' && (
        <section className="wms-card">
          <div className="wms-form-grid">
            <Select
              label="Zone"
              value={form.zoneId}
              error={errors.zoneId}
              placeholder="Choose a zone"
              options={(zones.data ?? [])
                .filter((z) => z.status === 'active')
                .map((z) => ({ value: z.id, label: `${z.code} · ${z.name}` }))}
              onChange={set('zoneId')}
            />
            <Select
              label="Bin type"
              value={form.binTypeId}
              error={errors.binTypeId}
              placeholder="Choose a bin type"
              options={(binTypes.data ?? [])
                .filter((t) => t.isActive)
                .map((t) => ({ value: t.id, label: `${t.code} · ${t.name}` }))}
              onChange={set('binTypeId')}
            />
            <TextInput
              label="Code prefix"
              value={form.prefix}
              error={errors.prefix}
              hint="Defaults to the zone code."
              onChange={set('prefix', true)}
            />
          </div>
          <div className="wms-form-grid four">
            <TextInput
              label="Aisles from"
              value={form.aisleFrom}
              error={errors.aisles}
              inputMode="numeric"
              onChange={set('aisleFrom')}
            />
            <TextInput
              label="Aisles to"
              value={form.aisleTo}
              inputMode="numeric"
              onChange={set('aisleTo')}
            />
            <TextInput
              label="Racks from"
              value={form.rackFrom}
              error={errors.racks}
              inputMode="numeric"
              onChange={set('rackFrom')}
            />
            <TextInput
              label="Racks to"
              value={form.rackTo}
              inputMode="numeric"
              onChange={set('rackTo')}
            />
            <TextInput
              label="Shelves from"
              value={form.shelfFrom}
              error={errors.shelves}
              maxLength={1}
              onChange={set('shelfFrom', true)}
            />
            <TextInput
              label="Shelves to"
              value={form.shelfTo}
              maxLength={1}
              onChange={set('shelfTo', true)}
            />
            <TextInput
              label="Bins per shelf from"
              value={form.binFrom}
              error={errors.bins}
              inputMode="numeric"
              onChange={set('binFrom')}
            />
            <TextInput
              label="Bins per shelf to"
              value={form.binTo}
              inputMode="numeric"
              onChange={set('binTo')}
            />
          </div>
          <div className="wms-checks">
            <Checkbox
              label="Pickable"
              checked={form.isPickable}
              onChange={(e) => setForm((f) => ({ ...f, isPickable: e.target.checked }))}
            />
            <Checkbox
              label="Receivable"
              checked={form.isReceivable}
              onChange={(e) => setForm((f) => ({ ...f, isReceivable: e.target.checked }))}
            />
            <Checkbox
              label="Mixed SKUs"
              checked={form.mixedSkuAllowed}
              onChange={(e) => setForm((f) => ({ ...f, mixedSkuAllowed: e.target.checked }))}
            />
            <Checkbox
              label="Mixed batches"
              checked={form.mixedBatchAllowed}
              onChange={(e) => setForm((f) => ({ ...f, mixedBatchAllowed: e.target.checked }))}
            />
          </div>
          <p className="wms-muted" aria-live="polite">
            This pattern makes <strong>{formatQty(count)}</strong> bins
            {zone ? (
              <>
                , starting at <code>{sampleCode(form, zone.code)}</code>
              </>
            ) : null}
            .
          </p>
          {errors.count && <p className="wms-field-error">{errors.count}</p>}
          <div className="wms-form-actions">
            <Link className="wms-btn" to="/warehouse/setup/bins">
              Cancel
            </Link>
            <button
              type="button"
              className="wms-btn primary"
              disabled={runState.isLoading}
              onClick={toPreview}
            >
              {runState.isLoading ? 'Checking…' : 'Preview'}
            </button>
          </div>
        </section>
      )}

      {step === 'preview' && preview && (
        <section className="wms-card">
          <div className="wms-grid">
            <KpiCard label="Requested" value={formatQty(preview.requested)} />
            <KpiCard
              label="Will create"
              value={formatQty(preview.requested - preview.skippedExisting.length)}
            />
            <KpiCard
              label="Already exist (skipped)"
              value={formatQty(preview.skippedExisting.length)}
            />
            <KpiCard label="Conflicts" value={formatQty(preview.conflicts.length)} />
          </div>
          <p>
            Codes <code>{preview.firstCode}</code> to <code>{preview.lastCode}</code>.
          </p>
          {preview.conflicts.length > 0 && (
            <div className="wms-error" role="alert">
              <div className="title">These codes are already used by bins in another zone</div>
              <div>
                {preview.conflicts.slice(0, 20).join(', ')}
                {preview.conflicts.length > 20 ? ' …' : ''}
              </div>
              <div>Change the prefix or ranges before creating.</div>
            </div>
          )}
          <h2>First {preview.preview.length} bins in walk order</h2>
          <table className="wms-table">
            <thead>
              <tr>
                <th>Code</th>
                <th className="num">Pick sequence</th>
              </tr>
            </thead>
            <tbody>
              {preview.preview.map((b) => (
                <tr key={b.code}>
                  <td>{b.code}</td>
                  <td className="num">{b.pickSequence}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="wms-form-actions">
            <button type="button" className="wms-btn" onClick={() => setStep('pattern')}>
              Back
            </button>
            <button
              type="button"
              className="wms-btn primary"
              disabled={runState.isLoading || preview.conflicts.length > 0}
              onClick={confirm}
            >
              {runState.isLoading
                ? 'Creating…'
                : `Create ${formatQty(preview.requested - preview.skippedExisting.length)} bins`}
            </button>
          </div>
        </section>
      )}

      {step === 'result' && result && (
        <section className="wms-card">
          <h2>Done</h2>
          <p>
            Created <strong>{formatQty(result.created)}</strong> bins ({result.firstCode} →{' '}
            {result.lastCode}).
            {result.skippedExisting.length > 0 &&
              ` Skipped ${result.skippedExisting.length} that already existed.`}
          </p>
          <div className="wms-form-actions">
            <button
              type="button"
              className="wms-btn"
              onClick={() => {
                setPreview(null);
                setResult(null);
                setStep('pattern');
              }}
            >
              Create more
            </button>
            <Link className="wms-btn primary" to={`/warehouse/setup/bins?zone_id=${form.zoneId}`}>
              View bins
            </Link>
          </div>
        </section>
      )}
    </>
  );
}
