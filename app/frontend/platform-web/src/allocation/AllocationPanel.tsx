import { useEffect, useMemo, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { errorMessages } from '../orders/api';
import { isSampleId } from '../orders/sampleOrders';
import { SampleBanner } from '../orders/shared';
import { formatPaise } from '../orders/totals';
import { OrderDetail } from '../orders/types';
import { Dialog } from '../shipments/ui';
import { allocateOrder, getAllocationOptions } from './api';
import { orSample, sampleAllocationOptions, sampleRecordAllocation } from './sampleAllocation';
import { AllocateInput, AllocationOptions, AllocationRecord, DISTANCE_LABELS } from './types';

const courierKey = (id: string | null, mode: string | null) => `${id ?? ''}|${mode ?? ''}`;
const pct = (rate: number) =>
  `${(rate * 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

function countdown(minutes: number | null): string {
  if (minutes == null) return 'Passed for today';
  if (minutes < 60) return `${minutes} min left`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

/**
 * Allocation panel (§6.1): ship-from locations with stock per line and couriers with cost, TAT
 * and lane performance. The recommendation is pre-selected with its reasons; choosing anything
 * else is an override and needs a reason (logged with the alternatives).
 */
export function AllocationPanel({
  order,
  onClose,
  onAllocated,
}: {
  order: OrderDetail;
  onClose: () => void;
  onAllocated: (record: AllocationRecord, sample: boolean) => void;
}): JSX.Element {
  const [options, setOptions] = useState<AllocationOptions | null>(null);
  const [sample, setSample] = useState(false);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [courier, setCourier] = useState<string>('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const load = isSampleId(order.id)
      ? Promise.resolve({ value: sampleAllocationOptions(order), sample: true })
      : orSample(
          () => getAllocationOptions(order.id),
          () => sampleAllocationOptions(order),
        );
    load
      .then(({ value, sample: isSample }) => {
        if (!active) return;
        setOptions(value);
        setSample(isSample);
        setLocationId(value.decision.locationId);
        setCourier(courierKey(value.decision.courierAccountId, value.decision.mode));
      })
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [order]);

  const recommendedCourier = options
    ? courierKey(options.decision.courierAccountId, options.decision.mode)
    : '';
  const locationChanged = !!options && locationId !== options.decision.locationId;
  const courierChanged = !!options && courier !== recommendedCourier;
  const isOverride = locationChanged || courierChanged;
  const pickedCourier = useMemo(
    () => options?.couriers.find((c) => courierKey(c.courierAccountId, c.mode) === courier),
    [options, courier],
  );

  async function submit() {
    if (!options) return;
    const body: AllocateInput = {};
    if (locationChanged && locationId) body.locationId = locationId;
    if (courierChanged && pickedCourier) {
      body.courierAccountId = pickedCourier.courierAccountId;
      body.mode = pickedCourier.mode;
    }
    if (isOverride) body.reason = reason.trim();
    setBusy(true);
    setErrors([]);
    try {
      const record = sample
        ? sampleRecordAllocation(options, body)
        : await allocateOrder(order.id, body);
      onAllocated(record, sample);
    } catch (error) {
      setErrors(sample ? [(error as Error).message] : errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Allocate order ${order.orderNo}`} onClose={onClose} wide>
      {sample && options && (
        <SampleBanner>
          The allocation service returned nothing, so these candidates are made up. Nothing is
          reserved.
        </SampleBanner>
      )}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!options && errors.length === 0 && <p className="muted">Loading candidates…</p>}
      {options && (
        <div className="alloc-panel">
          <div className="alloc-facts muted">
            Chargeable weight {(options.chargeableWeightG / 1000).toFixed(2)} kg ·{' '}
            {options.paymentMode === 'cod' ? 'COD' : 'Prepaid'} · to{' '}
            <span className="mono">{options.destinationPincode}</span>
            {options.courierChosenAt === 'pack' &&
              ' · courier is fixed at pack unless you change it'}
          </div>

          <section className="alloc-reco" aria-label="Recommendation">
            <strong>Recommended</strong>
            {options.decision.ruleName && (
              <span className="flag info">
                Rule: {options.decision.ruleName}
                {options.decision.ruleVersion ? ` v${options.decision.ruleVersion}` : ''}
              </span>
            )}
            <span className="flag info">
              Strategy: {options.decision.strategy.replace(/_/g, ' ')}
            </span>
            <ul>
              {options.decision.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </section>

          {options.partialStock && (
            <div className="notice warn-text" role="status">
              No single location has every line in stock. Allocating follows the partial-stock
              setting (hold or split), or split the order yourself.
            </div>
          )}

          <h3>Ship-from location</h3>
          <div className="table-wrap">
            <table aria-label="Locations">
              <thead>
                <tr>
                  <th />
                  <th>Location</th>
                  <th>Stock per line</th>
                  <th>Distance</th>
                  <th>Cut-off</th>
                  <th>Channel</th>
                  <th className="num">Rank</th>
                </tr>
              </thead>
              <tbody>
                {options.locations.map((l) => (
                  <tr
                    key={l.locationId}
                    className={locationId === l.locationId ? 'selected' : undefined}
                  >
                    <td className="check">
                      <input
                        type="radio"
                        name="alloc-location"
                        aria-label={`Ship from ${l.name}`}
                        checked={locationId === l.locationId}
                        onChange={() => setLocationId(l.locationId)}
                      />
                    </td>
                    <td>
                      <div className="cell-main">
                        {l.name} {l.recommended && <span className="badge ok">Recommended</span>}
                      </div>
                      <div className="cell-sub">
                        {l.city}, {l.state} · {l.pincode}
                      </div>
                    </td>
                    <td>
                      {l.lines.map((line) => (
                        <div
                          key={line.orderLineId}
                          className={line.available < line.qty ? 'danger' : undefined}
                        >
                          <span className="mono">{line.skuCode}</span> {line.available}/{line.qty}
                        </div>
                      ))}
                      {!l.fullStock && <span className="flag warn">Short</span>}
                    </td>
                    <td>{DISTANCE_LABELS[l.distanceClass] ?? l.distanceClass}</td>
                    <td className="nowrap">
                      {l.cutoffAt
                        ? new Date(l.cutoffAt).toLocaleTimeString('en-IN', {
                            hour: 'numeric',
                            minute: '2-digit',
                          })
                        : '—'}
                      <div className="cell-sub">
                        {l.cutoffAt ? countdown(l.cutoffMinutesLeft) : ''}
                      </div>
                    </td>
                    <td>
                      {l.channelAllowed ? 'Allowed' : <span className="danger">Not allowed</span>}
                    </td>
                    <td className="num">{l.rank}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3>Courier</h3>
          <div className="table-wrap">
            <table aria-label="Couriers">
              <thead>
                <tr>
                  <th />
                  <th>Courier · mode</th>
                  <th>Serviceable</th>
                  <th className="num">Cost</th>
                  <th className="num">TAT</th>
                  <th className="num">Lane delivered</th>
                  <th className="num">Lane RTO</th>
                  <th>COD</th>
                  <th>Limits</th>
                  <th className="num">Score</th>
                </tr>
              </thead>
              <tbody>
                {options.couriers.map((c) => {
                  const key = courierKey(c.courierAccountId, c.mode);
                  const usable = c.serviceable && c.withinLimits && !c.blockedByRule;
                  return (
                    <tr
                      key={key}
                      className={courier === key ? 'selected' : usable ? undefined : 'faint'}
                    >
                      <td className="check">
                        <input
                          type="radio"
                          name="alloc-courier"
                          aria-label={`Use ${c.courierName} ${c.mode}`}
                          checked={courier === key}
                          disabled={!usable}
                          onChange={() => setCourier(key)}
                        />
                      </td>
                      <td>
                        <div className="cell-main">
                          {c.courierName} · {c.mode}{' '}
                          {c.recommended && <span className="badge ok">Recommended</span>}
                          {c.blockedByRule && (
                            <span className="flag critical">Blocked by rule</span>
                          )}
                        </div>
                      </td>
                      <td>
                        {c.serviceable ? 'Yes' : <span className="danger">{c.reason ?? 'No'}</span>}
                      </td>
                      <td className="num">
                        {c.costPaise == null ? '—' : formatPaise(c.costPaise)}
                      </td>
                      <td className="num">{c.tatDays == null ? '—' : `${c.tatDays} d`}</td>
                      <td className="num" title={`${c.lane.shipments} shipments on this lane`}>
                        {pct(c.lane.deliveredRate)}
                        {c.lane.usedPrior && <span className="faint"> *</span>}
                      </td>
                      <td className="num">{pct(c.lane.rtoRate)}</td>
                      <td>{c.codSupported ? 'Yes' : 'No'}</td>
                      <td>{c.withinLimits ? 'OK' : <span className="danger">Over limit</span>}</td>
                      <td className="num">{c.score == null ? '—' : c.score.toFixed(3)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="faint">
            * Fewer than 30 shipments on this lane: blended with the platform average. Score is
            lower-is-better.
          </p>

          {isOverride && (
            <label>
              Reason for changing the recommendation
              <textarea
                rows={2}
                maxLength={500}
                value={reason}
                placeholder="e.g. customer asked for faster delivery"
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="primary"
          disabled={!options || !locationId || busy || (isOverride && !reason.trim())}
          title={isOverride && !reason.trim() ? 'Give a reason for the override' : undefined}
          onClick={() => void submit()}
        >
          {busy ? 'Allocating…' : isOverride ? 'Allocate with override' : 'Allocate'}
        </button>
      </div>
    </Dialog>
  );
}
