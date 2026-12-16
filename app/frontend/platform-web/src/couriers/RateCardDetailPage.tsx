import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { formatDate } from '../orders/format';
import { SampleBanner } from '../orders/shared';
import {
  activateRateCard,
  cloneRateCard,
  getRateCard,
  downloadRateCardTemplate,
  importRateCardCsv,
  saveSlabs,
  saveZoneRules,
  updateRateCard,
} from './api';
import { loadAccounts, paiseToRupees, rupeesToPaise } from './data';
import { RateStatusBadge } from './RateCardsPage';
import {
  sampleActivateRateCard,
  sampleCloneRateCard,
  sampleDataEnabled,
  sampleRateCard,
  sampleUpdateRateCard,
} from './sampleCouriers';
import { SlabGrid } from './SlabGrid';
import { CourierAccount, ImportResult, RateCard, RateSlab, ZoneRule } from './types';
import { ZoneRulesEditor } from './ZoneRulesEditor';

const STANDARD_ZONES = ['A', 'B', 'C', 'D', 'E'];

/** Rate card detail (§8.5): fee terms, slab grid, zone rules, CSV/Excel import, activate / clone. */
export function RateCardDetailPage(): JSX.Element {
  const { cardId = '' } = useParams();
  const navigate = useNavigate();
  const sample = cardId.startsWith('sample-');
  const [card, setCard] = useState<RateCard | null>(null);
  const [account, setAccount] = useState<CourierAccount | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [gridKey, setGridKey] = useState(0);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  useEffect(() => {
    let active = true;
    setErrors([]);
    const load = sample
      ? Promise.resolve(sampleRateCard(cardId)).then((c) => {
          if (!c) throw new Error('This sample rate card no longer exists.');
          return c;
        })
      : getRateCard(cardId);
    load
      .then((c) => {
        if (!active) return;
        setCard(c);
        return loadAccounts().then(
          (loaded) =>
            active && setAccount(loaded.items.find((a) => a.id === c.courierAccountId) ?? null),
        );
      })
      .catch(
        (error: unknown) =>
          active && setErrors(sample ? [(error as Error).message] : errorMessages(error)),
      );
    return () => {
      active = false;
    };
  }, [cardId, sample]);

  async function run(name: string, work: () => Promise<RateCard | void>, done?: string) {
    setBusy(name);
    setErrors([]);
    setMessage(null);
    try {
      const next = await work();
      if (next) {
        setCard(next);
        setGridKey((k) => k + 1);
      }
      if (done) setMessage(done);
    } catch (error) {
      setErrors(sample ? [(error as Error).message] : errorMessages(error));
    } finally {
      setBusy(null);
    }
  }

  if (!card) {
    return (
      <>
        <p className="crumbs">
          <Link to="/orders/couriers/rate-cards">Rate cards</Link>
        </p>
        {errors.length > 0 ? <ErrorList errors={errors} /> : <p className="faint">Loading…</p>}
      </>
    );
  }

  const draft = card.status === 'draft';
  const slabs = card.slabs ?? [];
  const rules = card.zoneRules ?? card.rules ?? [];
  const zones =
    card.zoneScheme === 'custom'
      ? [...new Set([...rules.map((r) => r.zone), 'D'])]
      : STANDARD_ZONES;
  const modes = account?.modes?.length ? account.modes : ['surface'];

  const onSaveSlabs = (next: RateSlab[]) =>
    void run(
      'slabs',
      async () =>
        sample
          ? sampleUpdateRateCard(card.id, { slabs: next })
          : { ...card, ...(await saveSlabs(card.id, next)) },
      'Rates saved.',
    );

  const onSaveRules = (next: ZoneRule[]) =>
    void run(
      'zones',
      async () =>
        sample
          ? sampleUpdateRateCard(card.id, { zoneRules: next })
          : { ...card, ...(await saveZoneRules(card.id, next)) },
      'Zone rules saved.',
    );

  return (
    <>
      <p className="crumbs">
        <Link to="/orders/couriers/rate-cards">Rate cards</Link> / {account?.label ?? 'Account'}
      </p>
      <div className="page-head">
        <div>
          <h1>
            {card.name} <span className="muted">v{card.version}</span>{' '}
            <RateStatusBadge status={card.status} />
          </h1>
          <p>
            {account?.label ?? 'Courier account'} · effective {formatDate(card.effectiveFrom)}
            {card.effectiveTo ? ` to ${formatDate(card.effectiveTo)}` : ' onwards'}
          </p>
        </div>
        <div className="actions">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              void run('clone', async () => {
                const clone = sample ? sampleCloneRateCard(card.id) : await cloneRateCard(card.id);
                navigate(`/orders/couriers/rate-cards/${clone.id}`);
              })
            }
          >
            Clone as new version
          </button>
          {draft && (
            <button
              type="button"
              className="primary"
              disabled={busy !== null}
              onClick={() =>
                void run(
                  'activate',
                  async () =>
                    sample ? sampleActivateRateCard(card.id) : activateRateCard(card.id),
                  'Activated. The previous active card now ends today.',
                )
              }
            >
              {busy === 'activate' ? 'Activating…' : 'Activate'}
            </button>
          )}
        </div>
      </div>
      {sample && sampleDataEnabled() && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {!draft && (
        <div className="notice">
          {card.status === 'active' ? 'Active' : 'Archived'} cards are read-only. Clone to make a
          new draft version.
        </div>
      )}
      <div className="stack">
        <section className="card">
          <div className="card-head">
            <h2>Fee terms</h2>
          </div>
          <TermsForm
            key={`${card.id}-${gridKey}`}
            card={card}
            readOnly={!draft}
            busy={busy === 'terms'}
            onSave={(changes) =>
              void run(
                'terms',
                async () =>
                  sample
                    ? sampleUpdateRateCard(card.id, changes)
                    : { ...card, ...(await updateRateCard(card.id, changes)) },
                'Fee terms saved.',
              )
            }
          />
        </section>
        <section className="card">
          <div className="card-head">
            <div>
              <h2>Weight slabs</h2>
              <span className="card-sub">
                Zones down, modes across. Amounts in rupees before GST.
              </span>
            </div>
          </div>
          <SlabGrid
            key={`${card.id}-${gridKey}`}
            slabs={slabs}
            zones={zones}
            modes={modes}
            readOnly={!draft}
            busy={busy === 'slabs'}
            onSave={onSaveSlabs}
          />
        </section>
        {card.zoneScheme === 'custom' && (
          <section className="card">
            <div className="card-head">
              <div>
                <h2>Zone rules</h2>
                <span className="card-sub">
                  Checked top to bottom; the first match sets the zone.
                </span>
              </div>
            </div>
            <ZoneRulesEditor
              key={`${card.id}-${gridKey}`}
              rules={rules}
              readOnly={!draft}
              busy={busy === 'zones'}
              onSave={onSaveRules}
            />
          </section>
        )}
        {draft && (
          <section className="card">
            <div className="card-head">
              <div>
                <h2>Import from Excel or CSV</h2>
                <span className="card-sub">
                  Upload this courier&apos;s rate card as .xlsx or .csv. Columns: mode, zone,
                  slab_from_g, slab_to_g, charge, additional_per_g, additional_charge, tat_days.
                  Amounts in rupees. Replaces the slabs above.
                </span>
              </div>
              <div className="actions">
                <button
                  type="button"
                  onClick={() =>
                    void downloadRateCardTemplate('xlsx').catch((e) => setErrors(errorMessages(e)))
                  }
                >
                  Download Excel template
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadRateCardTemplate('csv').catch((e) => setErrors(errorMessages(e)))
                  }
                >
                  CSV template
                </button>
              </div>
            </div>
            <input
              type="file"
              accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-label="Rate card file"
              disabled={busy !== null || sample}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                void run('import', async () => {
                  const result = await importRateCardCsv(card.id, file);
                  setImportResult(result);
                  return { ...card, ...(await getRateCard(card.id)) };
                });
              }}
            />
            {sample && <p className="faint small">File import needs the order service.</p>}
            {importResult && (
              <div className="row-gap">
                <p>
                  <strong>{importResult.imported}</strong> slab rows imported
                  {importResult.errors.length ? `, ${importResult.errors.length} with errors` : ''}.
                </p>
                {importResult.errors.length > 0 && (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Field</th>
                          <th>Problem</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importResult.errors.map((err, i) =>
                          typeof err === 'string' ? (
                            <tr key={i}>
                              <td>—</td>
                              <td>—</td>
                              <td>{err}</td>
                            </tr>
                          ) : (
                            <tr key={i}>
                              <td>{err.row ?? '—'}</td>
                              <td className="mono">{err.field ?? '—'}</td>
                              <td>{err.message}</td>
                            </tr>
                          ),
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}

type TermsChanges = Partial<RateCard>;

function TermsForm({
  card,
  readOnly,
  busy,
  onSave,
}: {
  card: RateCard;
  readOnly: boolean;
  busy: boolean;
  onSave: (changes: TermsChanges) => void;
}) {
  const [f, setF] = useState({
    name: card.name,
    effectiveFrom: card.effectiveFrom?.slice(0, 10) ?? '',
    effectiveTo: card.effectiveTo?.slice(0, 10) ?? '',
    zoneScheme: card.zoneScheme,
    volumetricDivisor: String(card.volumetricDivisor),
    minChargeableG: String(card.minChargeableG),
    fuelSurchargePct: String(card.fuelSurchargePct),
    codFeeRule: card.codFeeRule,
    codFeeFixed: paiseToRupees(card.codFeeFixedPaise),
    codFeePct: String(card.codFeePct),
    rtoRule: card.rtoRule,
    rtoFixed: paiseToRupees(card.rtoFixedPaise),
    reversePickup: paiseToRupees(card.reversePickupPaise),
    gstPct: String(card.gstPct),
  });
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((v) => ({ ...v, [key]: e.target.value }));

  function submit(e: FormEvent) {
    e.preventDefault();
    onSave({
      name: f.name.trim(),
      effectiveFrom: f.effectiveFrom,
      effectiveTo: f.effectiveTo || null,
      zoneScheme: f.zoneScheme,
      volumetricDivisor: Number(f.volumetricDivisor),
      minChargeableG: Number(f.minChargeableG),
      fuelSurchargePct: Number(f.fuelSurchargePct),
      codFeeRule: f.codFeeRule,
      codFeeFixedPaise: rupeesToPaise(f.codFeeFixed) ?? 0,
      codFeePct: Number(f.codFeePct),
      rtoRule: f.rtoRule,
      rtoFixedPaise: rupeesToPaise(f.rtoFixed) ?? 0,
      reversePickupPaise: rupeesToPaise(f.reversePickup) ?? 0,
      gstPct: Number(f.gstPct),
    });
  }

  return (
    <form onSubmit={submit}>
      <fieldset disabled={readOnly} className="plain">
        <div className="grid">
          <label>
            Name
            <input value={f.name} onChange={set('name')} />
          </label>
          <label>
            Effective from
            <input type="date" value={f.effectiveFrom} onChange={set('effectiveFrom')} />
          </label>
          <label>
            Effective to
            <input type="date" value={f.effectiveTo} onChange={set('effectiveTo')} />
          </label>
          <label>
            Zone scheme
            <select value={f.zoneScheme} onChange={set('zoneScheme')}>
              <option value="standard">Standard A–E</option>
              <option value="custom">Custom zone rules</option>
            </select>
          </label>
          <label>
            Volumetric divisor
            <input type="number" value={f.volumetricDivisor} onChange={set('volumetricDivisor')} />
          </label>
          <label>
            Minimum chargeable (g)
            <input type="number" value={f.minChargeableG} onChange={set('minChargeableG')} />
          </label>
          <label>
            Fuel surcharge (%)
            <input
              type="number"
              step="0.01"
              value={f.fuelSurchargePct}
              onChange={set('fuelSurchargePct')}
            />
          </label>
          <label>
            GST (%)
            <input type="number" step="0.01" value={f.gstPct} onChange={set('gstPct')} />
          </label>
          <label>
            COD fee rule
            <select value={f.codFeeRule} onChange={set('codFeeRule')}>
              <option value="higher">Fixed or %, whichever higher</option>
              <option value="fixed">Fixed</option>
              <option value="pct">Percentage</option>
            </select>
          </label>
          <label>
            COD fee fixed (₹)
            <input type="number" step="0.01" value={f.codFeeFixed} onChange={set('codFeeFixed')} />
          </label>
          <label>
            COD fee (%)
            <input type="number" step="0.01" value={f.codFeePct} onChange={set('codFeePct')} />
          </label>
          <label>
            RTO charge
            <select value={f.rtoRule} onChange={set('rtoRule')}>
              <option value="same">Same as forward</option>
              <option value="half">Half of forward</option>
              <option value="fixed">Fixed amount</option>
            </select>
          </label>
          {f.rtoRule === 'fixed' && (
            <label>
              RTO fixed (₹)
              <input type="number" step="0.01" value={f.rtoFixed} onChange={set('rtoFixed')} />
            </label>
          )}
          <label>
            Reverse pickup (₹)
            <input
              type="number"
              step="0.01"
              value={f.reversePickup}
              onChange={set('reversePickup')}
            />
          </label>
        </div>
        {!readOnly && (
          <div className="toolbar row-gap">
            <span className="faint">GST applies to freight, fuel and COD fee.</span>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save fee terms'}
            </button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
