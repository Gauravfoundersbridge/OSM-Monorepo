import { FormEvent, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type {
  GradeItemInput,
  ReturnGrade,
  ReturnItem,
  ReturnLineRef,
  ReturnReceiptDetail,
} from '../../api/types';
import { RETURN_GRADES } from '../../api/types';
import {
  openStoredFile,
  uploadFile,
  useAddReturnItemMutation,
  useCancelReturnMutation,
  useGradeReturnMutation,
  usePostReturnMutation,
  useReasonCodesQuery,
  useReceiveReturnMutation,
  useRemoveReturnItemMutation,
  useReturnReceiptQuery,
} from '../../api/warehouseApi';
import {
  DateInput,
  ErrorState,
  NumberInput,
  PageHeader,
  Select,
  Skeleton,
  TextInput,
  usePermission,
  useToast,
} from '../../components';
import { clientEventId } from '../inbound/inbound-utils';
import { BinPicker, SkuPicker } from '../inventory/InventoryKit';
import { resultError } from '../outbound/outbound-utils';
import { formatDateTime, formatQty } from '../page-utils';
import { ActionError, P9Status, ReasonDialog } from '../P9Kit';
import { plural } from '../p9-utils';
import { DISPOSITION_LABELS, GRADE_RULES, gradeProblem, suggestedBin } from './returns-utils';
import { DispositionBadge, GradeBadge, ReturnsNav, SourceBadge } from './ReturnsKit';

/**
 * Return receipt record (spec §7.6, task.md §7.8). Open: add what is in the parcel (or mark
 * expected items missing), then Receive (stock into `returned`). Received: grade every item A–E
 * with a photo for B–E and a to-bin (defaulting to the suggestion), then post the dispositions.
 * Graded and cancelled receipts are read-only.
 */
export function ReturnReceiptPage(): JSX.Element {
  const { id = '' } = useParams();
  const { data: r, error, refetch, isLoading } = useReturnReceiptQuery(id);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (isLoading || !r) return <Skeleton lines={6} />;

  return (
    <>
      <PageHeader
        title={`Return receipt ${r.receiptNo}`}
        subtitle={
          <>
            <SourceBadge kind={r.sourceKind} /> · {r.locationCode}
            {r.awb ? ` · AWB ${r.awb}` : ''}
            {r.orderId ? ` · order ${r.orderId}` : ''} · started {formatDateTime(r.createdAt)}{' '}
            <P9Status status={r.status} />
          </>
        }
        crumbs={[
          { label: 'Returns', to: '/warehouse/returns/expected' },
          {
            label: r.status === 'graded' ? 'Graded' : 'Grading queue',
            to: r.status === 'graded' ? '/warehouse/returns/graded' : '/warehouse/returns/grading',
          },
          { label: r.receiptNo },
        ]}
      />
      <ReturnsNav />
      {r.exception && (
        <div className="wms-banner warn" role="alert">
          <strong>Exception: unexpected return.</strong>
          {r.exceptionReason ?? 'No expected return matched this parcel.'} Everything on it goes to
          quarantine for the desk to resolve.
        </div>
      )}
      <div className="wms-card">
        <dl className="wms-dl">
          <dt>Items</dt>
          <dd>
            {plural(r.itemCount, 'item')} · {plural(r.unitCount, 'unit')} · {r.gradedCount} graded
          </dd>
          <dt>Received</dt>
          <dd>
            {r.receivedAt
              ? `${formatDateTime(r.receivedAt)}${r.receivedByName ? ` by ${r.receivedByName}` : ''}`
              : 'Not yet'}
          </dd>
          <dt>Graded</dt>
          <dd>{r.gradedAt ? formatDateTime(r.gradedAt) : 'Not yet'}</dd>
          {r.notes && (
            <>
              <dt>Notes</dt>
              <dd>{r.notes}</dd>
            </>
          )}
        </dl>
      </div>
      {r.status === 'open' && <OpenReceipt receipt={r} />}
      {r.status === 'received' && <Grading receipt={r} />}
      {(r.status === 'graded' || r.status === 'cancelled') && <GradedItems receipt={r} />}
    </>
  );
}

/** Units already on the receipt for an expected line. */
function scannedFor(receipt: ReturnReceiptDetail, line: ReturnLineRef): number {
  return receipt.items
    .filter((i) => (line.orderLineId ? i.orderLineId === line.orderLineId : i.skuId === line.skuId))
    .reduce((n, i) => n + i.qty, 0);
}

function OpenReceipt({ receipt }: { receipt: ReturnReceiptDetail }): JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const canReceive = usePermission('wms.returns.receive');
  const [addItem, { isLoading: adding }] = useAddReturnItemMutation();
  const [removeItem] = useRemoveReturnItemMutation();
  const [receive, { isLoading: receiving }] = useReceiveReturnMutation();
  const [cancel, { isLoading: cancelling }] = useCancelReturnMutation();
  const [failure, setFailure] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelFailure, setCancelFailure] = useState<string | null>(null);

  const markMissing = async (line: ReturnLineRef, qty: number): Promise<void> => {
    const result = await addItem({
      id: receipt.id,
      skuId: line.skuId,
      qty,
      orderLineId: line.orderLineId ?? undefined,
      batchId: line.batchId ?? undefined,
      missing: true,
    });
    setFailure(resultError(result));
  };

  const remove = async (item: ReturnItem): Promise<void> => {
    setFailure(resultError(await removeItem({ id: receipt.id, itemId: item.id })));
  };

  const doReceive = async (): Promise<void> => {
    const result = await receive({
      id: receipt.id,
      clientEventId: clientEventId('return-receive'),
    });
    const err = resultError(result);
    setFailure(err);
    if (!err) toast(`${receipt.receiptNo} received. Grade the items next.`, 'success');
  };

  const doCancel = async (reason: string): Promise<void> => {
    const result = await cancel({ id: receipt.id, reason });
    const err = resultError(result);
    setCancelFailure(err);
    if (!err) {
      setCancelOpen(false);
      toast(`${receipt.receiptNo} cancelled`, 'success');
      navigate('/warehouse/returns/receive');
    }
  };

  return (
    <>
      {failure && <ActionError message={failure} />}
      {receipt.expectedLines.length > 0 && (
        <div className="wms-card">
          <h2>Expected in this parcel</h2>
          <table className="wms-table" aria-label="Expected items">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Batch</th>
                <th className="num">Expected</th>
                <th className="num">On receipt</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {receipt.expectedLines.map((l, i) => {
                const scanned = scannedFor(receipt, l);
                const remaining = Math.max(0, l.qty - scanned);
                return (
                  <tr key={l.orderLineId ?? `${l.skuId}-${i}`}>
                    <td>
                      {l.skuCode} <span className="wms-muted">{l.skuName}</span>
                    </td>
                    <td>{l.batchNo ?? '—'}</td>
                    <td className="num">{formatQty(l.qty)}</td>
                    <td className="num">{formatQty(scanned)}</td>
                    <td>
                      {canReceive && remaining > 0 && (
                        <button
                          type="button"
                          className="wms-btn"
                          disabled={adding}
                          onClick={() => void markMissing(l, remaining)}
                        >
                          Mark {remaining} missing
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="wms-muted">
            Expected units not added when you receive become missing items (grade D, claim).
          </p>
        </div>
      )}
      {canReceive && <AddItemForm receipt={receipt} />}
      <div className="wms-card">
        <h2>On this receipt ({receipt.items.length})</h2>
        {receipt.items.length === 0 ? (
          <p className="wms-muted">Nothing added yet. Scan the items in the parcel.</p>
        ) : (
          <table className="wms-table" aria-label="Receipt items">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Batch</th>
                <th className="num">Qty</th>
                <th>Flags</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {receipt.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.skuCode} <span className="wms-muted">{item.skuName}</span>
                  </td>
                  <td>{item.batchNo ?? '—'}</td>
                  <td className="num">{formatQty(item.qty)}</td>
                  <td>
                    <ItemFlags item={item} />
                  </td>
                  <td>
                    {canReceive && (
                      <button type="button" className="wms-link" onClick={() => void remove(item)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {canReceive && (
          <div className="wms-form-actions">
            <button
              type="button"
              className="wms-btn danger"
              disabled={cancelling}
              onClick={() => setCancelOpen(true)}
            >
              Cancel receipt
            </button>
            <button
              type="button"
              className="wms-btn primary"
              disabled={receiving || (receipt.items.length === 0 && !receipt.expectedLines.length)}
              onClick={() => void doReceive()}
            >
              Receive
            </button>
          </div>
        )}
      </div>
      {cancelOpen && (
        <ReasonDialog
          title={`Cancel ${receipt.receiptNo}`}
          message="Nothing has been booked yet. The expected return stays open."
          confirmLabel="Cancel receipt"
          danger
          busy={cancelling}
          failure={cancelFailure}
          onConfirm={(reason) => void doCancel(reason)}
          onClose={() => setCancelOpen(false)}
        />
      )}
    </>
  );
}

function ItemFlags({ item }: { item: ReturnItem }): JSX.Element {
  return (
    <>
      {item.missing && <P9Status status="missing" label="Missing" />}
      {item.unexpected && <P9Status status="unexpected" label="Not on the order" />}
      {!item.missing && !item.unexpected && <span className="wms-muted">—</span>}
    </>
  );
}

function AddItemForm({ receipt }: { receipt: ReturnReceiptDetail }): JSX.Element {
  const [addItem, { isLoading }] = useAddReturnItemMutation();
  const [mode, setMode] = useState<'scan' | 'pick'>('scan');
  const [barcode, setBarcode] = useState('');
  const [skuId, setSkuId] = useState('');
  const [qty, setQty] = useState('1');
  const [batchNo, setBatchNo] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [lineId, setLineId] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const units = Number(qty);
  const valid =
    (mode === 'scan' ? barcode.trim().length > 0 : skuId.length > 0) &&
    Number.isInteger(units) &&
    units > 0;

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!valid) return;
    const result = await addItem({
      id: receipt.id,
      ...(mode === 'scan' ? { barcode: barcode.trim() } : { skuId }),
      qty: units,
      batchNo: batchNo.trim() || undefined,
      expiresOn: expiresOn || undefined,
      orderLineId: lineId || undefined,
    });
    const err = resultError(result);
    setFailure(err);
    if (!err) {
      setBarcode('');
      setQty('1');
      setBatchNo('');
      setExpiresOn('');
      document.getElementById('return-item-scan')?.focus();
    }
  };

  const lines = receipt.expectedLines.filter((l) => l.orderLineId);

  return (
    <form className="wms-card" onSubmit={submit} aria-label="Add item">
      <h2>Add item</h2>
      {failure && <ActionError message={failure} />}
      <div className="wms-toolbar">
        <label>
          <input type="radio" checked={mode === 'scan'} onChange={() => setMode('scan')} /> Scan
          barcode
        </label>
        <label>
          <input type="radio" checked={mode === 'pick'} onChange={() => setMode('pick')} /> Choose
          SKU
        </label>
      </div>
      <div className="wms-form-grid three">
        {mode === 'scan' ? (
          <TextInput
            id="return-item-scan"
            label="Barcode"
            autoComplete="off"
            value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
          />
        ) : (
          <SkuPicker value={skuId} onChange={(id) => setSkuId(id)} />
        )}
        <NumberInput
          label="Quantity"
          min={1}
          step={1}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
        {lines.length > 0 && (
          <Select
            label="Order line"
            value={lineId}
            placeholder="Match automatically"
            options={lines.map((l) => ({
              value: l.orderLineId!,
              label: `${l.skuCode} × ${l.qty}`,
            }))}
            onChange={(e) => setLineId(e.target.value)}
          />
        )}
        <TextInput
          label="Batch (optional)"
          value={batchNo}
          maxLength={60}
          onChange={(e) => setBatchNo(e.target.value)}
        />
        <DateInput
          label="Expiry (optional)"
          value={expiresOn}
          onChange={(e) => setExpiresOn(e.target.value)}
        />
      </div>
      <div className="wms-form-actions">
        <button type="submit" className="wms-btn primary" disabled={!valid || isLoading}>
          Add item
        </button>
      </div>
    </form>
  );
}

interface Draft {
  grade: ReturnGrade | '';
  reasonCode: string;
  photoFileIds: string[];
  toBinId: string;
  note: string;
}

function draftOf(item: ReturnItem): Draft {
  return {
    grade: item.grade ?? '',
    reasonCode: item.reasonCode ?? '',
    photoFileIds: item.photoFileIds,
    toBinId: item.toBinId ?? '',
    note: item.note ?? '',
  };
}

/** Grading: grade, reason, photos and to-bin per item; save, then post the dispositions. */
function Grading({ receipt }: { receipt: ReturnReceiptDetail }): JSX.Element {
  const toast = useToast();
  const canGrade = usePermission('wms.returns.grade');
  const [grade, { isLoading: saving }] = useGradeReturnMutation();
  const [post, { isLoading: posting }] = usePostReturnMutation();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [failure, setFailure] = useState<string | null>(null);

  const draft = (item: ReturnItem): Draft => drafts[item.id] ?? draftOf(item);
  const change = (item: ReturnItem, patch: Partial<Draft>): void =>
    setDrafts((d) => ({ ...d, [item.id]: { ...(d[item.id] ?? draftOf(item)), ...patch } }));

  const dirty = Object.keys(drafts).filter((id) => drafts[id].grade);
  const problems = receipt.items
    .map((item) => gradeProblem(draft(item).grade, draft(item).photoFileIds.length))
    .filter(Boolean);
  const ungraded = receipt.items.filter((i) => !i.grade).length;

  const save = async (): Promise<void> => {
    const items: GradeItemInput[] = receipt.items
      .filter((i) => dirty.includes(i.id))
      .map((item) => {
        const d = draft(item);
        const g = d.grade as ReturnGrade;
        const bin = d.toBinId || suggestedBin(receipt, item, g)?.binId || '';
        return {
          itemId: item.id,
          grade: g,
          ...(d.reasonCode ? { reasonCode: d.reasonCode } : {}),
          ...(d.photoFileIds.length ? { photoFileIds: d.photoFileIds } : {}),
          ...(GRADE_RULES[g].bin && bin ? { toBinId: bin } : {}),
          ...(d.note.trim() ? { note: d.note.trim() } : {}),
        };
      });
    const result = await grade({ id: receipt.id, items });
    const err = resultError(result);
    setFailure(err);
    if (!err) {
      setDrafts({});
      toast(`Saved ${plural(items.length, 'grade')}`, 'success');
    }
  };

  const doPost = async (): Promise<void> => {
    const result = await post({ id: receipt.id, clientEventId: clientEventId('return-post') });
    const err = resultError(result);
    setFailure(err);
    if (!err) toast(`${receipt.receiptNo} graded and dispositions posted`, 'success');
  };

  return (
    <div className="wms-card">
      <h2>Grade items</h2>
      <p className="wms-muted">
        A restock · B refurbish · C damaged · D missing (claim) · E wrong item (quarantine). Grades
        B to E need at least one photo.
      </p>
      {failure && <ActionError message={failure} />}
      <table className="wms-table" aria-label="Grading">
        <thead>
          <tr>
            <th>Item</th>
            <th>Grade</th>
            <th>Photos</th>
            <th>To bin</th>
          </tr>
        </thead>
        <tbody>
          {receipt.items.map((item) => (
            <GradeRow
              key={item.id}
              receipt={receipt}
              item={item}
              draft={draft(item)}
              editable={canGrade}
              onChange={(patch) => change(item, patch)}
            />
          ))}
        </tbody>
      </table>
      {canGrade && (
        <>
          {dirty.length === 0 && ungraded > 0 && (
            <p className="wms-muted">{plural(ungraded, 'item')} still to grade.</p>
          )}
          <div className="wms-form-actions">
            <button
              type="button"
              className="wms-btn"
              disabled={dirty.length === 0 || problems.length > 0 || saving}
              onClick={() => void save()}
            >
              Save grades
            </button>
            <button
              type="button"
              className="wms-btn primary"
              disabled={dirty.length > 0 || ungraded > 0 || posting}
              title={
                dirty.length > 0
                  ? 'Save the grades first'
                  : ungraded > 0
                    ? 'Grade every item first'
                    : undefined
              }
              onClick={() => void doPost()}
            >
              Post dispositions
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function GradeRow({
  receipt,
  item,
  draft,
  editable,
  onChange,
}: {
  receipt: ReturnReceiptDetail;
  item: ReturnItem;
  draft: Draft;
  editable: boolean;
  onChange: (patch: Partial<Draft>) => void;
}): JSX.Element {
  const reasons = useReasonCodesQuery('return_grade');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [changingBin, setChangingBin] = useState(false);
  const problem = gradeProblem(draft.grade, draft.photoFileIds.length);
  const suggestion = suggestedBin(receipt, item, draft.grade);
  const needsBin = draft.grade ? GRADE_RULES[draft.grade].bin !== null : false;
  const label = `${item.skuCode}${item.batchNo ? ` ${item.batchNo}` : ''}`;

  const upload = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return;
    setUploading(true);
    setUploadError(null);
    try {
      const ids: string[] = [];
      for (const file of Array.from(files)) {
        const stored = await uploadFile(file, {
          kind: 'photo',
          locationId: receipt.locationId,
          ownerKind: 'return_receipt',
          ownerId: receipt.id,
        });
        ids.push(stored.id);
      }
      onChange({ photoFileIds: [...draft.photoFileIds, ...ids] });
    } catch (e) {
      setUploadError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <tr>
      <td>
        <strong>{item.skuCode}</strong> <span className="wms-muted">{item.skuName}</span>
        <div className="wms-muted">
          Qty {formatQty(item.qty)}
          {item.batchNo ? ` · batch ${item.batchNo}` : ''}
        </div>
        <ItemFlags item={item} />
      </td>
      <td>
        {editable ? (
          <>
            <Select
              label={`Grade for ${label}`}
              value={draft.grade}
              placeholder="Choose grade"
              options={RETURN_GRADES.map((g) => ({ value: g, label: GRADE_RULES[g].label }))}
              onChange={(e) => onChange({ grade: e.target.value as ReturnGrade, toBinId: '' })}
            />
            <Select
              label="Reason"
              value={draft.reasonCode}
              placeholder="No reason"
              options={(reasons.data ?? [])
                .filter((r) => r.isActive)
                .map((r) => ({ value: r.code, label: r.label }))}
              onChange={(e) => onChange({ reasonCode: e.target.value })}
            />
          </>
        ) : (
          <GradeBadge grade={item.grade} />
        )}
        {draft.grade && (
          <div className="wms-muted">
            → {DISPOSITION_LABELS[GRADE_RULES[draft.grade].disposition]}
          </div>
        )}
        {problem && (
          <span className="error" role="alert">
            {problem}
          </span>
        )}
      </td>
      <td>
        {draft.photoFileIds.length > 0 && (
          <ul className="wms-trail">
            {draft.photoFileIds.map((fileId, i) => (
              <li key={fileId}>
                <button
                  type="button"
                  className="wms-link"
                  onClick={() => void openStoredFile(fileId)}
                >
                  Photo {i + 1}
                </button>
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <label className="wms-field">
            Photos for {label}
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={uploading}
              onChange={(e) => void upload(e.target.files)}
            />
          </label>
        )}
        {uploading && <span className="wms-muted">Uploading…</span>}
        {uploadError && <span className="error">{uploadError}</span>}
      </td>
      <td>
        {!needsBin ? (
          <span className="wms-muted">
            {draft.grade === 'D' ? 'No stock (claim)' : 'Choose a grade'}
          </span>
        ) : changingBin && editable ? (
          <BinPicker
            locationId={receipt.locationId}
            label={`To bin for ${label}`}
            value={draft.toBinId}
            onChange={(id) => onChange({ toBinId: id })}
          />
        ) : (
          <>
            {draft.toBinId && draft.toBinId === item.toBinId
              ? item.toBinCode
              : suggestion
                ? `${suggestion.binCode} (suggested)`
                : 'No suggestion'}
            {editable && (
              <div>
                <button type="button" className="wms-link" onClick={() => setChangingBin(true)}>
                  Change bin
                </button>
              </div>
            )}
          </>
        )}
      </td>
    </tr>
  );
}

function GradedItems({ receipt }: { receipt: ReturnReceiptDetail }): JSX.Element {
  return (
    <div className="wms-card">
      <h2>Items ({receipt.items.length})</h2>
      <table className="wms-table" aria-label="Graded items">
        <thead>
          <tr>
            <th>SKU</th>
            <th className="num">Qty</th>
            <th>Grade</th>
            <th>Disposition</th>
            <th>Bin</th>
            <th>Photos</th>
            <th>Graded by</th>
          </tr>
        </thead>
        <tbody>
          {receipt.items.map((item) => (
            <tr key={item.id}>
              <td>
                {item.skuCode} <span className="wms-muted">{item.skuName}</span>
                {item.batchNo && <div className="wms-muted">Batch {item.batchNo}</div>}
                <ItemFlags item={item} />
              </td>
              <td className="num">{formatQty(item.qty)}</td>
              <td>
                <GradeBadge grade={item.grade} />
                {item.reasonCode && <div className="wms-muted">{item.reasonCode}</div>}
              </td>
              <td>
                <DispositionBadge disposition={item.disposition} />
              </td>
              <td>{item.toBinCode ?? '—'}</td>
              <td>
                {item.photoFileIds.length === 0
                  ? '—'
                  : item.photoFileIds.map((fileId, i) => (
                      <button
                        key={fileId}
                        type="button"
                        className="wms-link"
                        onClick={() => void openStoredFile(fileId)}
                      >
                        Photo {i + 1}{' '}
                      </button>
                    ))}
              </td>
              <td>
                {item.gradedByName ?? '—'}
                <div className="wms-muted">{formatDateTime(item.gradedAt)}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
