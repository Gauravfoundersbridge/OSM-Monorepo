import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, monthOf, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { CancelModal } from '../components/CancelModal';
import { validityText, within24h } from '../gstForm';
import {
  cancelEway,
  ewayCandidates,
  ewayJson,
  extendEway,
  generateEway,
  gspStatus,
  partB,
  recordEway,
} from '../gstApi';
import { EwayBill, EwayCandidate, EwayInput, TransportMode } from '../gstTypes';
import { saveFile } from '../useGstinPeriod';

const MODES: Record<TransportMode, string> = {
  road: 'Road',
  rail: 'Rail',
  air: 'Air',
  ship: 'Ship',
};

/** Spec 3 §8.1 "E-way bills": goods above ₹50,000 on the move need one, with the vehicle. */
export function EwayBillsPage(): JSX.Element {
  const { entity } = useEntity();
  const month = monthOf(todayIso());
  const [from, setFrom] = useState(month.from);
  const [to, setTo] = useState(month.to);
  const status = useAsync(() => gspStatus(), 'gsp-status');
  const data = useAsync(
    () => ewayCandidates(entity.id, from, to),
    `${entity.id}|ewb|${from}|${to}`,
  );
  const [creating, setCreating] = useState<EwayCandidate | null>(null);
  const [moving, setMoving] = useState<EwayBill | null>(null);
  const [extending, setExtending] = useState<EwayBill | null>(null);
  const [cancelling, setCancelling] = useState<EwayBill | null>(null);
  const direct = !!status.data?.direct;
  const rows = data.data ?? [];
  const now = new Date();
  const done = () => {
    setCreating(null);
    setMoving(null);
    setExtending(null);
    setCancelling(null);
    data.reload();
  };

  return (
    <>
      <PageHeader
        title="E-Way Bills"
        subtitle="Moving goods worth more than ₹50,000 (invoices and delivery challans) needs an e-way bill: Part A from the document, Part B the vehicle or transporter. Valid one day per 200 km."
      />
      {status.data && (
        <p className={status.data.mode === 'mock' ? 'notice warning' : 'notice'}>
          {status.data.note}
        </p>
      )}
      <div className="filters">
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !data.data ? (
        <Loading />
      ) : !rows.length ? (
        <EmptyState title="No goods above ₹50,000 moved in these dates" />
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th className="num">Value</th>
                  <th>E-way bill</th>
                  <th>Vehicle</th>
                  <th>Validity</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const e = r.ewayBill;
                  const active = e?.status === 'active';
                  return (
                    <tr key={r.documentId}>
                      <td>
                        <Link
                          to={
                            r.documentKind === 'invoice'
                              ? `/accounting/invoices/${r.documentId}`
                              : `/accounting/delivery-challans/${r.documentId}`
                          }
                        >
                          {r.documentNo}
                        </Link>
                        <div className="small muted">
                          {r.documentKind === 'invoice' ? 'Invoice' : 'Delivery challan'}
                        </div>
                      </td>
                      <td className="nowrap">{formatDate(r.date)}</td>
                      <td className="clip">{r.customer}</td>
                      <td className="num">{formatInr(r.valuePaise)}</td>
                      <td>
                        {!e ? (
                          <Badge tone={r.required ? 'warning' : 'neutral'}>
                            {r.required ? 'Needed' : 'Optional'}
                          </Badge>
                        ) : (
                          <>
                            <Badge
                              tone={
                                active ? 'success' : e.status === 'failed' ? 'danger' : 'neutral'
                              }
                            >
                              {active
                                ? e.ewbNo
                                : e.status === 'failed'
                                  ? 'Failed'
                                  : `Cancelled ${e.ewbNo ?? ''}`}
                            </Badge>
                            {e.source === 'test' && (
                              <>
                                {' '}
                                <Badge tone="danger">TEST</Badge>
                              </>
                            )}
                            {e.errorMessage && <div className="small off">{e.errorMessage}</div>}
                            {e.guidance && <div className="small muted">{e.guidance}</div>}
                          </>
                        )}
                      </td>
                      <td className="small">
                        {active &&
                          (e.vehicleNo ??
                            (e.transporterId ? `Transporter ${e.transporterId}` : ''))}
                        {active && (
                          <div className="muted">
                            {e.distanceKm} km · {MODES[e.transportMode]}
                          </div>
                        )}
                      </td>
                      <td className="small nowrap">{active && validityText(e.validUntil, now)}</td>
                      <td className="row-actions stack">
                        {!active && (
                          <button
                            type="button"
                            className={r.required ? 'primary' : ''}
                            onClick={() => setCreating(r)}
                          >
                            {direct ? 'Generate' : 'Prepare'}
                          </button>
                        )}
                        {active && (
                          <>
                            <button type="button" onClick={() => setMoving(e)}>
                              Update vehicle
                            </button>
                            {e.validUntil && (
                              <button type="button" onClick={() => setExtending(e)}>
                                Extend
                              </button>
                            )}
                            {within24h(e.ewbDate, now) && (
                              <button
                                type="button"
                                className="danger"
                                onClick={() => setCancelling(e)}
                              >
                                Cancel
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {creating && (
        <CreateModal
          row={creating}
          direct={direct}
          onClose={() => setCreating(null)}
          onDone={done}
        />
      )}
      {moving && <PartBModal bill={moving} onClose={() => setMoving(null)} onDone={done} />}
      {extending && (
        <ExtendModal bill={extending} onClose={() => setExtending(null)} onDone={done} />
      )}
      {cancelling && (
        <CancelModal
          title={`Cancel e-way bill ${cancelling.ewbNo}`}
          note="Allowed within 24 hours of generating it, if the goods have not moved."
          action={(code, remarks) => cancelEway(cancelling.id, code, remarks)}
          onClose={() => setCancelling(null)}
          onDone={done}
        />
      )}
    </>
  );
}

function CreateModal({
  row,
  direct,
  onClose,
  onDone,
}: {
  row: EwayCandidate;
  direct: boolean;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [mode, setMode] = useState<TransportMode>('road');
  const [distance, setDistance] = useState('');
  const [vehicleType, setVehicleType] = useState<'regular' | 'odc'>('regular');
  const [vehicleNo, setVehicleNo] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [transporterName, setTransporterName] = useState('');
  const [docNo, setDocNo] = useState('');
  const [docDate, setDocDate] = useState('');
  const [manual, setManual] = useState({ ewbNo: '', ewbDate: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const input = (): EwayInput | null => {
    const km = Number(distance);
    const problems: string[] = [];
    if (!Number.isInteger(km) || km < 0 || km > 4000)
      problems.push('Distance is 0 to 4,000 km (road distance between the PIN codes)');
    if (mode === 'road' && !vehicleNo.trim() && !transporterId.trim())
      problems.push('Give the vehicle number, or the transporter ID if they will add the vehicle');
    if (mode !== 'road' && !docNo.trim())
      problems.push('Rail, air and ship need the transport document number');
    if (problems.length) {
      setErrors(problems);
      return null;
    }
    return {
      documentKind: row.documentKind,
      documentId: row.documentId,
      distanceKm: km,
      transportMode: mode,
      vehicleType,
      ...(vehicleNo.trim() ? { vehicleNo: vehicleNo.trim() } : {}),
      ...(transporterId.trim() ? { transporterId: transporterId.trim().toUpperCase() } : {}),
      ...(transporterName.trim() ? { transporterName: transporterName.trim() } : {}),
      ...(docNo.trim() ? { transportDocNo: docNo.trim() } : {}),
      ...(docDate ? { transportDocDate: docDate } : {}),
    };
  };

  async function go(kind: 'generate' | 'json' | 'record', e?: FormEvent) {
    e?.preventDefault();
    const body = input();
    if (!body) return;
    setBusy(true);
    setErrors([]);
    try {
      if (kind === 'json') {
        const j = await ewayJson(body);
        if (j.issues.length) setErrors(j.issues.map((i) => `${i.message} — ${i.guidance}`));
        saveFile(j.fileName, JSON.stringify(j.payload, null, 2));
        return;
      }
      if (kind === 'record') {
        if (!/^\d{12}$/.test(manual.ewbNo) || !manual.ewbDate) {
          setErrors(['Enter the 12-digit e-way bill number and its date and time']);
          return;
        }
        await recordEway({
          ...body,
          ewbNo: manual.ewbNo,
          ewbDate: new Date(manual.ewbDate).toISOString(),
        });
        return onDone();
      }
      const bill = await generateEway(body);
      if (bill.status === 'failed') setErrors([`${bill.errorMessage} — ${bill.guidance}`]);
      else onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`E-way bill for ${row.documentNo}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button type="button" disabled={busy} onClick={() => go('json')}>
            Download JSON
          </button>
          {direct ? (
            <button type="submit" form="ewb" className="primary" disabled={busy}>
              Generate
            </button>
          ) : (
            <button type="button" className="primary" disabled={busy} onClick={() => go('record')}>
              Record number
            </button>
          )}
        </>
      }
    >
      <form id="ewb" onSubmit={(e) => go('generate', e)} className="stack">
        <ErrorList errors={errors} />
        <div className="grid">
          <label>
            Transport mode
            <select value={mode} onChange={(e) => setMode(e.target.value as TransportMode)}>
              {Object.entries(MODES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Distance (km)
            <input
              className="num"
              inputMode="numeric"
              value={distance}
              onChange={(e) => setDistance(e.target.value)}
            />
          </label>
          <label>
            Vehicle type
            <select
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value as 'regular' | 'odc')}
            >
              <option value="regular">Regular</option>
              <option value="odc">Over-dimensional cargo</option>
            </select>
          </label>
        </div>
        <div className="grid">
          <label>
            Vehicle number (Part B)
            <input
              value={vehicleNo}
              onChange={(e) => setVehicleNo(e.target.value)}
              placeholder="MH12AB1234"
            />
          </label>
          <label>
            Transporter ID
            <input
              value={transporterId}
              onChange={(e) => setTransporterId(e.target.value)}
              placeholder="GSTIN or TRANSIN"
            />
          </label>
          <label>
            Transporter name
            <input value={transporterName} onChange={(e) => setTransporterName(e.target.value)} />
          </label>
        </div>
        {mode !== 'road' && (
          <div className="grid">
            <label>
              Transport document number
              <input
                value={docNo}
                onChange={(e) => setDocNo(e.target.value)}
                placeholder="RR / airway bill / bill of lading"
              />
            </label>
            <label>
              Its date
              <input type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
            </label>
          </div>
        )}
        {!direct && (
          <>
            <p className="small muted">
              No GSP connected: download the JSON and upload it on ewaybillgst.gov.in (bulk
              generation), then enter the number it gives.
            </p>
            <div className="grid">
              <label>
                E-way bill number
                <input
                  value={manual.ewbNo}
                  onChange={(e) => setManual({ ...manual, ewbNo: e.target.value.trim() })}
                  placeholder="12 digits"
                />
              </label>
              <label>
                Generated on
                <input
                  type="datetime-local"
                  value={manual.ewbDate}
                  onChange={(e) => setManual({ ...manual, ewbDate: e.target.value })}
                />
              </label>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

function PartBModal({
  bill,
  onClose,
  onDone,
}: {
  bill: EwayBill;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [vehicleNo, setVehicleNo] = useState('');
  const [fromPlace, setFromPlace] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!vehicleNo.trim() || fromPlace.trim().length < 2 || reason.trim().length < 3)
      return setErrors(['Give the vehicle number, where it starts from and why']);
    try {
      await partB(bill.id, {
        vehicleNo: vehicleNo.trim(),
        fromPlace: fromPlace.trim(),
        reason: reason.trim(),
      });
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }
  return (
    <Modal
      title={`Update vehicle on ${bill.ewbNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="part-b" className="primary">
            Save
          </button>
        </>
      }
    >
      <form id="part-b" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        {!bill.validUntil && (
          <p className="small muted">The validity starts now, with the first vehicle.</p>
        )}
        <label>
          New vehicle number
          <input
            value={vehicleNo}
            onChange={(e) => setVehicleNo(e.target.value)}
            placeholder="KA01CD5678"
            autoFocus
          />
        </label>
        <label>
          From (place)
          <input value={fromPlace} onChange={(e) => setFromPlace(e.target.value)} />
        </label>
        <label>
          Reason
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Transhipment, breakdown, first vehicle…"
          />
        </label>
      </form>
    </Modal>
  );
}

function ExtendModal({
  bill,
  onClose,
  onDone,
}: {
  bill: EwayBill;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [km, setKm] = useState('');
  const [fromPlace, setFromPlace] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const remainingKm = Number(km);
    if (
      !Number.isInteger(remainingKm) ||
      remainingKm < 1 ||
      fromPlace.trim().length < 2 ||
      reason.trim().length < 3
    )
      return setErrors(['Give the distance still to go, where the goods are now, and why']);
    try {
      await extendEway(bill.id, {
        remainingKm,
        fromPlace: fromPlace.trim(),
        reason: reason.trim(),
      });
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }
  return (
    <Modal
      title={`Extend ${bill.ewbNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="extend" className="primary">
            Extend
          </button>
        </>
      }
    >
      <form id="extend" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="small muted">
          Allowed in the 8 hours before or after it expires (
          {bill.validUntil ? formatDate(bill.validUntil.slice(0, 10)) : '—'}).
        </p>
        <label>
          Distance still to go (km)
          <input
            className="num"
            inputMode="numeric"
            value={km}
            onChange={(e) => setKm(e.target.value)}
          />
        </label>
        <label>
          Goods are now at
          <input value={fromPlace} onChange={(e) => setFromPlace(e.target.value)} />
        </label>
        <label>
          Reason
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Breakdown, accident, transhipment…"
          />
        </label>
      </form>
    </Modal>
  );
}
