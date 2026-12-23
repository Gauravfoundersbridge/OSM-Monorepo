import { KeyboardEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AllocationLogTab } from '../allocation/AllocationLogTab';
import { AllocationPanel } from '../allocation/AllocationPanel';
import {
  AssignCourierDialog,
  DeallocateDialog,
  SplitDialog,
} from '../allocation/OrderAllocationDialogs';
import { SplitResult } from '../allocation/types';
import { ErrorList } from '../components/ErrorList';
import { SlaStrip } from '../sla/SlaStrip';
import { CreateReturnDialog } from '../returns/CreateReturnDialog';
import { IssueRefundDialog } from '../returns/IssueRefundDialog';
import { OrderRefundsTab, OrderReturnsTab } from '../returns/OrderReturnsTabs';
import { CourierOptionsCard } from '../couriers/CourierOptionsCard';
import { OrderInvoicesTab } from '../invoicing/OrderInvoicesTab';
import { ExpectedValuesCard } from '../risk/ExpectedValuesCard';
import { bandPill } from '../risk/helpers';
import { OrderRiskTab } from '../risk/OrderRiskTab';
import { CONFIRMATION_LABELS, ConfirmationStatus } from '../risk/types';
import { OrderShipments } from '../shipments/OrderShipments';
import { StatusBadge } from '../components/StatusBadge';
import {
  addNote,
  addTags,
  errorMessages,
  getOrder,
  getTimeline,
  listLocations,
  listNotes,
  removeTags,
  runOrderAction,
} from './api';
import { ago, formatDate, formatDateTime, maskPhone, slaText } from './format';
import { EditAddressForm, EditHeaderForm, EditLinesForm } from './OrderEditForms';
import { useReasons } from './reasons';
import {
  SAMPLE_LOCATIONS,
  isSampleId,
  sampleAddNote,
  sampleDataEnabled,
  sampleNotes,
  sampleOrder,
  sampleOrderAction,
  sampleSetAllocation,
  sampleTimeline,
  sampleUpdateOrder,
} from './sampleOrders';
import { ReasonDialog, SampleBanner } from './shared';
import { formatPaise } from './totals';
import {
  EXCEPTION_LABELS,
  Location,
  OrderAction,
  OrderDetail,
  OrderNote,
  OrderStatus,
  PAYMENT_LABELS,
  TimelineItem,
} from './types';

/** The record tabs of §5.2 (Refunds added with Phase 7, Risk with Phase 9). */
const TABS = [
  'Overview',
  'Customer',
  'Payments',
  'Risk',
  'Allocation',
  'Shipments',
  'Invoices',
  'Returns',
  'Refunds',
  'Timeline',
  'Notes',
  'Audit',
] as const;
type Tab = (typeof TABS)[number];

/** Status actions the API runs today (contract: POST /v1/orders/:id/{action}). */
const USER_ACTIONS = ['confirm', 'hold', 'release', 'cancel', 'complete'];

/** §5.2 action bar entries whose backend arrives in a later phase. */
const LATER_ACTIONS: [string, number][] = [
  ['Duplicate', 10],
  ['Push to channel', 10],
];

const EDITABLE_UNTIL_SHIPPED: OrderStatus[] = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
  'allocated',
  'packed',
];
const LINES_EDITABLE: OrderStatus[] = ['received', 'pending_confirmation', 'confirmed', 'on_hold'];

type Editing = 'header' | 'lines' | 'address' | null;
type AllocDialog = 'allocate' | 'deallocate' | 'assign' | 'split' | null;

/** Orders a return can be created for: delivered (partly returned still counts). */
const RETURNABLE: OrderStatus[] = ['delivered', 'completed', 'returned'];

/** Units still open across lines (split needs at least two). */
const openUnits = (order: OrderDetail) =>
  (order.lines ?? []).reduce(
    (a, l) => a + Math.max(0, l.qtyOrdered - l.qtyCancelled - l.qtyShipped),
    0,
  );

export function OrderDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? '')
    ? (tabParam as Tab)
    : 'Overview';
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'hold' | 'cancel' | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [notes, setNotes] = useState<OrderNote[] | null>(null);
  const [allocDialog, setAllocDialog] = useState<AllocDialog>(null);
  const [allocNotice, setAllocNotice] = useState<string | null>(null);
  const [splitResult, setSplitResult] = useState<SplitResult | null>(null);
  const [returnDialog, setReturnDialog] = useState<'return' | 'refund' | null>(null);
  const [refundNotice, setRefundNotice] = useState<string | null>(null);
  const navigate = useNavigate();
  const reasons = useReasons();
  const sample = isSampleId(id);

  useEffect(() => {
    let active = true;
    setErrors([]);
    if (sample) {
      const found = sampleOrder(id);
      if (found) setOrder(found);
      else setErrors(['This sample order no longer exists. Open one from the orders list.']);
      return;
    }
    getOrder(id)
      .then((value) => active && setOrder(value))
      .catch((error: unknown) => active && setErrors(errorMessages(error)));
    return () => {
      active = false;
    };
  }, [id, sample, reloadKey]);

  useEffect(() => {
    let active = true;
    listLocations()
      .then((items) => (items.length || !sampleDataEnabled() ? items : SAMPLE_LOCATIONS))
      .catch(() => (sampleDataEnabled() ? SAMPLE_LOCATIONS : []))
      .then((items) => active && setLocations(items));
    return () => {
      active = false;
    };
  }, []);

  const loadNotes = useCallback(() => {
    if (sample) {
      setNotes([...sampleNotes(id)]);
      return;
    }
    listNotes(id)
      .then(setNotes)
      .catch(() => setNotes(sampleDataEnabled() ? [] : null));
  }, [id, sample]);
  useEffect(loadNotes, [loadNotes]);

  const reload = () => {
    setEditing(null);
    setReloadKey((k) => k + 1);
  };

  async function run(action: string, reasonCode?: string, note?: string) {
    if (!order) return;
    setBusy(true);
    setErrors([]);
    try {
      const updated = sample
        ? sampleOrderAction(id, action, reasonCode, note)
        : await runOrderAction(id, action, { reasonCode, note, version: order.version });
      setOrder((current) => ({ ...updated, lines: updated.lines ?? current?.lines }));
      setDialog(null);
    } catch (error) {
      setErrors(sample ? [(error as Error).message] : errorMessages(error));
      setDialog(null);
    } finally {
      setBusy(false);
    }
  }

  function onAction(action: OrderAction) {
    if (action.action === 'hold' || action.action === 'cancel') setDialog(action.action);
    else void run(action.action);
  }

  const onSaved = (updated: OrderDetail) => {
    setOrder((current) => ({ ...updated, lines: updated.lines ?? current?.lines }));
    setEditing(null);
  };

  const locationName = (lid: string | null | undefined) =>
    lid ? (locations.find((l) => l.id === lid)?.name ?? 'Unknown location') : 'Default location';

  /** After an allocation change: refresh the order (status, ship-from, SLA) and the log. */
  function afterAllocation(message: string, sampleLocationId?: string | null) {
    setAllocDialog(null);
    setAllocNotice(message);
    if (sample && sampleLocationId !== undefined) {
      try {
        const updated = sampleSetAllocation(id, sampleLocationId);
        setOrder((current) => ({ ...updated, lines: updated.lines ?? current?.lines }));
      } catch (error) {
        setErrors([(error as Error).message]);
      }
      setReloadKey((k) => k + 1);
      return;
    }
    reload();
  }

  const pinned = notes?.find((n) => n.pinned);
  const actions = order ? buildActions(order) : [];
  const editable = order ? EDITABLE_UNTIL_SHIPPED.includes(order.status) : false;
  const sla = order && EDITABLE_UNTIL_SHIPPED.includes(order.status) ? slaText(order.shipBy) : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{order ? `Order ${order.orderNo}` : 'Order'}</h1>
          {order && (
            <p>
              <span className="channel-mark" aria-hidden="true">
                {order.channel.slice(0, 2).toUpperCase()}
              </span>{' '}
              {order.channel.toUpperCase()}
              {order.channelOrderId ? ` · ${order.channelOrderId}` : ''} · placed{' '}
              {formatDateTime(order.orderDate)}
            </p>
          )}
        </div>
        <Link className="button" to="/orders/all">
          Back to orders
        </Link>
      </div>
      {sample && order && (
        <SampleBanner>This is a made-up order. Changes stay in this browser tab.</SampleBanner>
      )}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {allocNotice && (
        <div className="notice" role="status">
          {allocNotice}{' '}
          <button
            type="button"
            className="ghost"
            onClick={() => setParams({ tab: 'Allocation' }, { replace: true })}
          >
            View decision log
          </button>
        </div>
      )}
      {refundNotice && (
        <div className="notice" role="status">
          {refundNotice}{' '}
          <button
            type="button"
            className="ghost"
            onClick={() => setParams({ tab: 'Refunds' }, { replace: true })}
          >
            View refunds
          </button>
        </div>
      )}
      {splitResult && (
        <div className="notice" role="status">
          Split into{' '}
          {splitResult.children.map((c, i) => (
            <span key={`${c.id}-${i}`}>
              {i > 0 && ', '}
              <Link to={`/orders/${c.id}`}>{c.orderNo}</Link>
            </span>
          ))}
          . This order is kept for the record and can no longer be allocated or shipped.
        </div>
      )}
      {!order && errors.length === 0 && <p className="muted">Loading…</p>}
      {order && (
        <>
          <section className="card record-head" aria-label="Order summary">
            <div className="record-facts">
              <div>
                <span className="fact-label">Status</span>
                <span>
                  <StatusBadge status={order.status} />{' '}
                  <span className="faint">
                    {ago(order.activeHold?.placedAt ?? order.updatedAt ?? order.orderDate)}
                  </span>
                </span>
              </div>
              <div>
                <span className="fact-label">Payment</span>
                <span>
                  {order.paymentMode === 'cod'
                    ? 'Cash on delivery'
                    : PAYMENT_LABELS[order.paymentMode]}{' '}
                  · <span className="muted">{order.paymentStatus.replace(/_/g, ' ')}</span>
                </span>
              </div>
              <div>
                <span className="fact-label">Total</span>
                <strong>{formatPaise(order.totalPaise)}</strong>
              </div>
              <div>
                <span className="fact-label">Customer</span>
                <span>
                  {order.customerName} · <span className="muted">{order.shippingAddress.city}</span>
                </span>
              </div>
              <div>
                <span className="fact-label">Ship-from</span>
                <span>{locationName(order.shipFromLocationId)}</span>
              </div>
              <div>
                <span className="fact-label">Promise · SLA</span>
                <span>
                  {formatDate(order.promiseDate)}
                  {sla && <span className={sla.late ? 'danger' : 'muted'}> · {sla.text}</span>}
                </span>
              </div>
            </div>
            <div className="flags">
              {order.priority && <span className="flag warn">Priority</span>}
              {order.isB2b && (
                <span className="flag info">
                  B2B{order.poNumber ? ` · PO ${order.poNumber}` : ''}
                </span>
              )}
              {order.isGift && <span className="flag info">Gift</span>}
              {order.activeHold && (
                <span className="flag warn">
                  On hold: {reasonLabel(reasons?.hold, order.activeHold.reasonCode)}
                  {order.activeHold.note ? ` (${order.activeHold.note})` : ''}
                </span>
              )}
              {order.exceptions.map((e) => (
                <span key={e} className="flag critical">
                  {EXCEPTION_LABELS[e] ?? e}
                </span>
              ))}
            </div>
            <SlaStrip order={order} />
            {order.isSplitParent && (
              <p className="muted">
                This order was split into child orders. It is kept for the record only.
              </p>
            )}
            {order.status === 'cancelled' && (
              <p className="muted">
                Cancelled
                {order.cancelledAt
                  ? ` on ${new Date(order.cancelledAt).toLocaleString('en-IN')}`
                  : ''}
                {order.cancelReasonCode
                  ? ` — ${reasonLabel(reasons?.cancel, order.cancelReasonCode)}`
                  : ''}
                {order.cancelNote ? ` (${order.cancelNote})` : ''}
              </p>
            )}
            {pinned && (
              <div className="pinned-note">
                <strong>Pinned note:</strong> {pinned.body}
              </div>
            )}
            <TagsEditor
              order={order}
              onChange={(tags) => setOrder({ ...order, tags })}
              onError={setErrors}
            />
            <div className="action-bar" aria-label="Order actions">
              {actions.map((a) => (
                <button
                  key={a.action}
                  type="button"
                  className={
                    a.action === 'cancel'
                      ? 'danger'
                      : a.action === 'confirm'
                        ? 'primary'
                        : undefined
                  }
                  disabled={!a.enabled || busy}
                  title={a.enabled ? undefined : a.reason}
                  onClick={() => onAction(a)}
                >
                  {a.action === 'cancel' ? 'Cancel order' : a.label}
                </button>
              ))}
              <button
                type="button"
                disabled={!editable}
                title={editable ? undefined : 'Orders cannot be edited after they are shipped'}
                onClick={() => setEditing('header')}
              >
                Edit
              </button>
              {['confirmed', 'allocated', 'packed'].includes(order.status) && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setParams({}, { replace: true });
                    setTimeout(
                      () =>
                        document
                          .querySelector('.courier-options')
                          ?.scrollIntoView?.({ behavior: 'smooth' }),
                      50,
                    );
                  }}
                >
                  Ship now
                </button>
              )}
              <button
                type="button"
                onClick={() => setParams({ tab: 'Shipments' }, { replace: true })}
              >
                Shipments
              </button>
              <button
                type="button"
                className={order.status === 'confirmed' ? 'primary' : undefined}
                disabled={order.status !== 'confirmed' || order.isSplitParent || busy}
                title={
                  order.status === 'confirmed'
                    ? 'Choose the ship-from location and courier'
                    : 'Only confirmed orders can be allocated'
                }
                onClick={() => setAllocDialog('allocate')}
              >
                Allocate
              </button>
              {order.status === 'allocated' && (
                <button type="button" onClick={() => setAllocDialog('deallocate')}>
                  Deallocate
                </button>
              )}
              {['allocated', 'packed'].includes(order.status) && (
                <button type="button" onClick={() => setAllocDialog('assign')}>
                  Assign courier
                </button>
              )}
              {['confirmed', 'on_hold'].includes(order.status) && !order.isSplitParent && (
                <button
                  type="button"
                  disabled={openUnits(order) < 2}
                  title={openUnits(order) < 2 ? 'A single unit cannot be split' : undefined}
                  onClick={() => setAllocDialog('split')}
                >
                  Split
                </button>
              )}
              <button
                type="button"
                disabled={!RETURNABLE.includes(order.status) || sample}
                title={
                  RETURNABLE.includes(order.status)
                    ? 'Pick the lines to return; the return policy is checked as you go'
                    : 'Returns can be created once the order is delivered'
                }
                onClick={() => setReturnDialog('return')}
              >
                Create return
              </button>
              <button
                type="button"
                disabled={
                  order.status === 'received' || order.status === 'pending_confirmation' || sample
                }
                title="Refund an amount on this order (goodwill, partial, cancellation)"
                onClick={() => setReturnDialog('refund')}
              >
                Issue refund
              </button>
              {LATER_ACTIONS.map(([label, phase]) => (
                <button key={label} type="button" disabled title={`Available in Phase ${phase}`}>
                  {label}
                </button>
              ))}
            </div>
          </section>

          {editing === 'header' && (
            <EditHeaderForm
              order={order}
              locations={locations}
              onSaved={onSaved}
              onCancel={() => setEditing(null)}
              onReload={reload}
            />
          )}
          {editing === 'lines' && (
            <EditLinesForm
              order={order}
              onSaved={onSaved}
              onCancel={() => setEditing(null)}
              onReload={reload}
            />
          )}
          {editing === 'address' && (
            <EditAddressForm
              order={order}
              onSaved={onSaved}
              onCancel={() => setEditing(null)}
              onReload={reload}
            />
          )}

          <section className="card">
            <div className="status-tabs" role="tablist" aria-label="Order record">
              {TABS.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={tab === name}
                  className={tab === name ? 'active' : undefined}
                  onClick={() =>
                    setParams(name === 'Overview' ? {} : { tab: name }, { replace: true })
                  }
                >
                  {name}
                  {name === 'Notes' && notes?.length ? (
                    <span className="count">{notes.length}</span>
                  ) : null}
                </button>
              ))}
            </div>
            {tab === 'Overview' && (
              <OverviewTab
                order={order}
                canEditLines={LINES_EDITABLE.includes(order.status)}
                onEditLines={() => setEditing('lines')}
                onOpenRisk={() => setParams({ tab: 'Risk' }, { replace: true })}
                reloadKey={reloadKey}
                live={!sample}
              />
            )}
            {tab === 'Customer' && (
              <CustomerTab
                order={order}
                canEdit={editable}
                onEditAddress={() => setEditing('address')}
              />
            )}
            {tab === 'Payments' && <PaymentsTab order={order} />}
            {tab === 'Allocation' && <AllocationLogTab orderId={order.id} reloadKey={reloadKey} />}
            {tab === 'Shipments' && <OrderShipments order={order} />}
            {tab === 'Risk' && (
              <OrderRiskTab order={order} reloadKey={reloadKey} onChanged={reload} />
            )}
            {tab === 'Invoices' && (
              <OrderInvoicesTab
                orderId={order.id}
                status={order.status}
                reloadKey={reloadKey}
                onChanged={reload}
              />
            )}
            {tab === 'Returns' && <OrderReturnsTab orderId={order.id} reloadKey={reloadKey} />}
            {tab === 'Refunds' && <OrderRefundsTab orderId={order.id} reloadKey={reloadKey} />}
            {tab === 'Timeline' && <TimelineTab order={order} reloadKey={reloadKey} />}
            {tab === 'Notes' && (
              <NotesTab
                orderId={order.id}
                notes={notes}
                onAdded={(note) => setNotes((current) => [note, ...(current ?? [])])}
              />
            )}
            {tab === 'Audit' && (
              <PhaseEmpty phase={10} title="Audit trail not connected yet">
                This order&apos;s slice of the audit trail (who saw or changed what) arrives with
                the security work. Status changes and edits are already on the Timeline tab.
              </PhaseEmpty>
            )}
          </section>
        </>
      )}

      {allocDialog === 'allocate' && order && (
        <AllocationPanel
          order={order}
          onClose={() => setAllocDialog(null)}
          onAllocated={(record) =>
            afterAllocation(
              `Allocated to ${record.locationName}${record.courierName ? ` · ${record.courierName}` : ''}${record.isOverride ? ' (override logged)' : ''}.`,
              record.locationId,
            )
          }
        />
      )}
      {allocDialog === 'deallocate' && order && (
        <DeallocateDialog
          order={order}
          onClose={() => setAllocDialog(null)}
          onDone={() => afterAllocation('Deallocated. Reserved stock was released.', null)}
        />
      )}
      {allocDialog === 'assign' && order && (
        <AssignCourierDialog
          order={order}
          onClose={() => setAllocDialog(null)}
          onDone={() => afterAllocation('Courier assigned.')}
        />
      )}
      {allocDialog === 'split' && order && (
        <SplitDialog
          order={order}
          onClose={() => setAllocDialog(null)}
          onDone={(result) => {
            setAllocDialog(null);
            setSplitResult(result);
            if (!sample) reload();
          }}
        />
      )}

      {returnDialog === 'return' && order && (
        <CreateReturnDialog
          order={order}
          onClose={() => setReturnDialog(null)}
          onCreated={(created) => navigate(`/orders/returns/${created.id}`)}
        />
      )}
      {returnDialog === 'refund' && order && (
        <IssueRefundDialog
          orderId={order.id}
          orderNo={order.orderNo}
          defaultSource={order.paymentMode === 'cod' ? 'bank_transfer' : 'gateway'}
          onClose={() => setReturnDialog(null)}
          onCreated={(refund) => {
            setReturnDialog(null);
            setRefundNotice(
              `Refund ${refund.refundNo} for ${formatPaise(refund.amountPaise)} created (${refund.status.replace(/_/g, ' ')}).`,
            );
            setReloadKey((k) => k + 1);
          }}
        />
      )}
      {dialog && order && reasons && (
        <ReasonDialog
          title={
            dialog === 'hold' ? `Hold order ${order.orderNo}` : `Cancel order ${order.orderNo}`
          }
          intro={
            dialog === 'hold'
              ? 'The order stops moving until it is released.'
              : 'Cancelling cannot be undone.'
          }
          reasons={dialog === 'hold' ? reasons.hold : reasons.cancel}
          confirmLabel={dialog === 'hold' ? 'Hold order' : 'Confirm cancel'}
          danger={dialog === 'cancel'}
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={(code, note) => void run(dialog, code, note)}
        />
      )}
    </>
  );
}

const reasonLabel = (list: { code: string; label: string }[] | undefined, code: string) =>
  list?.find((r) => r.code === code)?.label ?? code.replace(/_/g, ' ');

/** Action bar from the API's `actions`; older payloads without it still get the status actions. */
function buildActions(order: OrderDetail): OrderAction[] {
  const fromApi = order.actions?.filter((a) => USER_ACTIONS.includes(a.action));
  if (fromApi?.length) return fromApi;
  return USER_ACTIONS.map((action) => ({
    action,
    label: action[0].toUpperCase() + action.slice(1),
    enabled: true,
  }));
}

function PhaseEmpty({
  phase,
  title,
  children,
}: {
  phase: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children} <span className="phase-pill">Phase {phase}</span>
    </div>
  );
}

function TagsEditor({
  order,
  onChange,
  onError,
}: {
  order: OrderDetail;
  onChange: (tags: string[]) => void;
  onError: (errors: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const sample = isSampleId(order.id);

  async function add() {
    const tags = draft
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t && !order.tags.includes(t));
    if (!tags.length) return;
    try {
      onChange(
        sample
          ? sampleUpdateOrder(order.id, { tags: [...order.tags, ...tags] }).tags
          : await addTags(order.id, tags),
      );
      setDraft('');
    } catch (error) {
      onError(errorMessages(error));
    }
  }

  async function remove(tag: string) {
    try {
      onChange(
        sample
          ? sampleUpdateOrder(order.id, { tags: order.tags.filter((t) => t !== tag) }).tags
          : await removeTags(order.id, [tag]),
      );
    } catch (error) {
      onError(errorMessages(error));
    }
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void add();
    }
  };

  return (
    <div className="tags-editor" aria-label="Tags">
      <span className="fact-label">Tags</span>
      {order.tags.map((tag) => (
        <span key={tag} className="tag-chip">
          {tag}
          <button
            type="button"
            className="ghost"
            aria-label={`Remove tag ${tag}`}
            onClick={() => void remove(tag)}
          >
            ×
          </button>
        </span>
      ))}
      <input
        aria-label="Add tag"
        placeholder="Add tag"
        value={draft}
        maxLength={40}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
      />
      {draft.trim() && (
        <button type="button" onClick={() => void add()}>
          Add
        </button>
      )}
    </div>
  );
}

function OverviewTab({
  order,
  canEditLines,
  onEditLines,
  onOpenRisk,
  reloadKey,
  live,
}: {
  order: OrderDetail;
  canEditLines: boolean;
  onEditLines: () => void;
  onOpenRisk: () => void;
  reloadKey: number;
  live: boolean;
}) {
  const balance = order.totalPaise - order.paidPaise;
  return (
    <>
      <div className="card-head">
        <h2>Items</h2>
        <button
          type="button"
          disabled={!canEditLines}
          title={canEditLines ? undefined : 'Items can be changed only before allocation'}
          onClick={onEditLines}
        >
          Edit items
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>SKU</th>
              <th>Name</th>
              <th className="num">Ordered</th>
              <th className="num">Cancelled</th>
              <th className="num">Shipped</th>
              <th className="num">Returned</th>
              <th className="num">Unit price</th>
              <th className="num">Discount</th>
              <th className="num">Tax</th>
              <th className="num">Total</th>
              <th>Line status</th>
            </tr>
          </thead>
          <tbody>
            {order.lines?.map((line) => (
              <tr key={line.id}>
                <td>{line.lineNo}</td>
                <td className="mono">{line.sku}</td>
                <td>{line.titleSnapshot}</td>
                <td className="num">{line.qtyOrdered}</td>
                <td className="num">{line.qtyCancelled}</td>
                <td className="num">{line.qtyShipped}</td>
                <td className="num">{line.qtyReturned}</td>
                <td className="num">{formatPaise(line.unitPricePaise)}</td>
                <td className="num">{formatPaise(line.discountPaise)}</td>
                <td className="num">
                  {formatPaise(line.taxPaise)}{' '}
                  <span className="muted">({Number(line.taxRate)}%)</span>
                </td>
                <td className="num">{formatPaise(line.lineTotalPaise)}</td>
                <td>
                  <span className="badge">{line.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="overview-grid">
        <div className="totals">
          <div>
            <span>Subtotal</span>
            <span>{formatPaise(order.subtotalPaise)}</span>
          </div>
          <div>
            <span>Discount</span>
            <span>−{formatPaise(order.discountPaise)}</span>
          </div>
          <div>
            <span>Shipping</span>
            <span>{formatPaise(order.shippingChargedPaise)}</span>
          </div>
          {order.codChargePaise > 0 && (
            <div>
              <span>COD charge</span>
              <span>{formatPaise(order.codChargePaise)}</span>
            </div>
          )}
          {order.giftwrapPaise > 0 && (
            <div>
              <span>Gift wrap</span>
              <span>{formatPaise(order.giftwrapPaise)}</span>
            </div>
          )}
          <div>
            <span>Tax</span>
            <span>{formatPaise(order.taxPaise)}</span>
          </div>
          <div className="grand">
            <span>Total</span>
            <span>{formatPaise(order.totalPaise)}</span>
          </div>
          <div className="muted">
            <span>Amount paid</span>
            <span>{formatPaise(order.paidPaise)}</span>
          </div>
          {order.codToCollectPaise > 0 ? (
            <div className="muted">
              <span>Collect on delivery</span>
              <span>{formatPaise(order.codToCollectPaise)}</span>
            </div>
          ) : (
            <div className="muted">
              <span>Balance</span>
              <span>{formatPaise(Math.max(0, balance))}</span>
            </div>
          )}
        </div>
        <div className="side-blocks">
          <div className="mini-block">
            <h3>Expected values</h3>
            {order.expectedMarginPaise != null ? (
              <p>Expected margin {formatPaise(order.expectedMarginPaise)}</p>
            ) : (
              <p className="faint">Not computed yet. See the breakdown below.</p>
            )}
          </div>
          <div className="mini-block">
            <h3>Risk</h3>
            {order.riskBand ? (
              <>
                <p>
                  Score {order.riskScore ?? '—'}{' '}
                  <span className={`spill ${bandPill(order.riskBand)}`}>{order.riskBand}</span>
                </p>
                {order.riskReasons?.length ? (
                  <p className="faint">{order.riskReasons.join(' · ')}</p>
                ) : null}
                {order.confirmationStatus && (
                  <p className="muted">
                    {CONFIRMATION_LABELS[order.confirmationStatus as ConfirmationStatus] ??
                      order.confirmationStatus}
                  </p>
                )}
                <button type="button" className="link" onClick={onOpenRisk}>
                  Details
                </button>
              </>
            ) : (
              <p className="faint">Not scored yet.</p>
            )}
          </div>
          {order.customerNote && (
            <div className="mini-block">
              <h3>Customer note</h3>
              <p>{order.customerNote}</p>
            </div>
          )}
          {order.notes && (
            <div className="mini-block">
              <h3>Internal note</h3>
              <p>{order.notes}</p>
            </div>
          )}
        </div>
      </div>
      {/* Phase 9: expected fees, shipping, packaging, return cost, COGS and margin (§10). */}
      {live && <ExpectedValuesCard orderId={order.id} reloadKey={reloadKey} />}
      {/* Phase 2: expected courier cost for this lane (§8.5); read-only until allocation (P5). */}
      <CourierOptionsCard order={order} />
    </>
  );
}

function AddressBlock({
  title,
  address,
}: {
  title: string;
  address: OrderDetail['shippingAddress'] | null | undefined;
}) {
  return (
    <div>
      <h3>{title}</h3>
      {address ? (
        <>
          <div>{address.line1}</div>
          {address.line2 && <div>{address.line2}</div>}
          {address.landmark && <div className="muted">Near {address.landmark}</div>}
          <div>
            {address.city}, {address.state} {address.pincode}
          </div>
        </>
      ) : (
        <div className="faint">Same as shipping</div>
      )}
    </div>
  );
}

function CustomerTab({
  order,
  canEdit,
  onEditAddress,
}: {
  order: OrderDetail;
  canEdit: boolean;
  onEditAddress: () => void;
}) {
  return (
    <>
      <div className="detail-grid row-gap">
        <div>
          <h3>Customer</h3>
          <div>{order.customerName}</div>
          <div className="muted">{maskPhone(order.customerPhone)}</div>
          {order.customerEmail && <div className="muted">{order.customerEmail}</div>}
          <div className="faint">Reveal (audited) arrives in Phase 10.</div>
        </div>
        <AddressBlock title="Shipping address" address={order.shippingAddress} />
        <AddressBlock title="Billing address" address={order.billingAddress} />
      </div>
      <div className="toolbar row-gap">
        <span className="faint">
          Customer history (orders, returns, RTO, lifetime value) and blocklist arrive in Phase 7.
        </span>
        <button
          type="button"
          disabled={!canEdit}
          title={canEdit ? undefined : 'The address cannot change after the order is shipped'}
          onClick={onEditAddress}
        >
          Edit shipping address
        </button>
      </div>
    </>
  );
}

function PaymentsTab({ order }: { order: OrderDetail }) {
  return (
    <>
      <div className="detail-grid row-gap">
        <div>
          <h3>Payment mode</h3>
          <div>
            {order.paymentMode === 'cod' ? 'Cash on delivery' : PAYMENT_LABELS[order.paymentMode]}
          </div>
          <div className="muted">Status: {order.paymentStatus.replace(/_/g, ' ')}</div>
        </div>
        <div>
          <h3>Amounts</h3>
          <div>Paid {formatPaise(order.paidPaise)}</div>
          <div className="muted">COD to collect {formatPaise(order.codToCollectPaise)}</div>
        </div>
        {order.isB2b && (
          <div>
            <h3>B2B terms</h3>
            <div>PO {order.poNumber ?? '—'}</div>
            <div className="muted">
              {order.poDate ? `PO date ${formatDate(order.poDate)} · ` : ''}
              {order.paymentTermsDays != null
                ? `${order.paymentTermsDays} days credit`
                : 'No terms'}
            </div>
          </div>
        )}
      </div>
      <p className="faint row-gap">
        Refunds issued arrive in Phase 7; reconciliation matches are read from the Reconciliation
        module later.
      </p>
    </>
  );
}

function TimelineTab({ order, reloadKey }: { order: OrderDetail; reloadKey: number }) {
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  const [sample, setSample] = useState(false);
  const [source, setSource] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    if (isSampleId(order.id)) {
      setItems(sampleTimeline(order));
      setSample(true);
      return;
    }
    getTimeline(order.id)
      .then((value) => {
        if (!active) return;
        setItems(value);
        setSample(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (sampleDataEnabled()) {
          setItems(sampleTimeline(order));
          setSample(true);
        } else setErrors(errorMessages(error));
      });
    return () => {
      active = false;
    };
    // Reload when the order changes status or version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, order.status, order.version, reloadKey]);

  const sources = [...new Set((items ?? []).map((i) => i.source).filter(Boolean))] as string[];
  const shown = (items ?? []).filter((i) => !source || i.source === source);

  return (
    <>
      {sample && (
        <SampleBanner>
          The timeline service did not answer, so these entries are made up.
        </SampleBanner>
      )}
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="toolbar">
        <span className="faint">Newest first</span>
        <select
          aria-label="Filter by source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="">All sources</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      {items === null && errors.length === 0 && <p className="muted">Loading…</p>}
      {items && shown.length === 0 && (
        <div className="empty">
          <strong>Nothing on the timeline yet</strong>
        </div>
      )}
      <ol className="timeline">
        {shown.map((item, i) => (
          <li key={`${item.at}-${i}`} className={`tl-${item.kind}`}>
            <span className="tl-dot" aria-hidden="true" />
            <div>
              <div className="cell-main">{item.title}</div>
              {item.detail && <div className="cell-sub">{item.detail}</div>}
              <div className="faint">
                {formatDateTime(item.at)}
                {item.by ? ` · ${item.by}` : ''}
                {item.source ? ` · ${item.source}` : ''}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

function NotesTab({
  orderId,
  notes,
  onAdded,
}: {
  orderId: string;
  notes: OrderNote[] | null;
  onAdded: (note: OrderNote) => void;
}) {
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  async function submit() {
    const text = body.trim();
    if (!text) return;
    setSaving(true);
    setErrors([]);
    try {
      onAdded(
        isSampleId(orderId)
          ? sampleAddNote(orderId, text, pinned)
          : await addNote(orderId, text, pinned),
      );
      setBody('');
      setPinned(false);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {errors.length > 0 && <ErrorList errors={errors} />}
      <div className="note-form">
        <label>
          Add a note
          <textarea
            rows={3}
            maxLength={2000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Visible to your team only"
          />
        </label>
        <div className="toolbar">
          <label className="check-label">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            Pin to the order header
          </label>
          <button
            type="button"
            className="primary"
            disabled={!body.trim() || saving}
            onClick={() => void submit()}
          >
            {saving ? 'Saving…' : 'Add note'}
          </button>
        </div>
        <p className="faint">@mentions and attachments arrive in Phase 10.</p>
      </div>
      {notes === null && <p className="muted">Notes could not be loaded.</p>}
      {notes?.length === 0 && (
        <div className="empty">
          <strong>No notes yet</strong>
        </div>
      )}
      <ul className="notes">
        {notes?.map((note) => (
          <li key={note.id}>
            <div className="cell-main">
              {note.pinned && <span className="flag warn">Pinned</span>} {note.body}
            </div>
            <div className="faint">
              {note.createdBy ?? 'Someone'} · {formatDateTime(note.createdAt)}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
