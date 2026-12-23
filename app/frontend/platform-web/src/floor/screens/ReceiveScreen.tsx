import { useRef, useState } from 'react';
import { QtyInput, Screen } from '../components/Shell';
import { ScanInput } from '../components/ScanInput';
import { useFloor } from '../floor-state';
import { findSku, type SkuHit } from '../lib/barcode';
import { isExpectation, useCurrentTask } from '../lib/use-current-task';
import { useFeedback } from '../lib/use-feedback';
import { useTaskActions } from '../lib/use-task';

interface Line {
  hit: SkuHit;
  qty: number;
  batchNo: string;
  expiresOn: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Receive (task.md §11): scan item → qty (scan each / type) → batch + expiry → Done line →
 * Finish. Works offline: the receipt is opened with `receive.start` and its lines refer to it by
 * that event's id until the server has applied it (P6-BE-04). An open GRN continues by its id.
 */
export function ReceiveScreen({ blind = false }: { blind?: boolean }) {
  const f = useFloor();
  const { task } = useCurrentTask('receive');
  const { leave } = useTaskActions();
  const fb = useFeedback();
  const [line, setLine] = useState<Line | null>(null);
  const [done, setDone] = useState<{ sku: string; qty: number }[]>([]);
  const [busy, setBusy] = useState(false);
  /** How the receipt is referred to in events: its id, or the id of the start event. */
  const grnRef = useRef<{ grnId: string } | { grnClientEventId: string } | null>(
    task && !isExpectation(task) ? { grnId: task.id } : null,
  );
  const skus = f.boot?.masters.skus ?? [];
  const taskFields = task ? { taskKind: 'receive' as const, taskId: task.id } : {};
  const title = blind ? 'Blind receipt' : task ? `Receive ${task.ref}` : 'Receive';

  if (!blind && !task)
    return (
      <Screen title="Receive" onBack={() => void leave(undefined, 'paused')}>
        <p className="fl-empty">This receipt is no longer open. Go back and pick another.</p>
      </Screen>
    );

  const onScan = (code: string) => {
    const hit = findSku(skus, code);
    if (!hit) {
      fb.give('error', `Unknown item ${code}. Check the label or receive it on the web.`);
      return;
    }
    if (line && line.hit.sku.id !== hit.sku.id) {
      fb.give('warning', `Finish ${line.hit.sku.code} first (Done line), then scan the next item.`);
      return;
    }
    if (hit.sku.status && hit.sku.status !== 'active')
      fb.give('warning', `${hit.sku.code} is ${hit.sku.status}`);
    else fb.give('success');
    setLine((cur) =>
      cur
        ? { ...cur, qty: +(cur.qty + hit.qtyPer).toFixed(3) }
        : {
            hit,
            qty: hit.qtyPer,
            batchNo: hit.scan.gs1?.batch ?? '',
            expiresOn: hit.scan.gs1?.expiry ?? '',
          },
    );
  };

  const ensureStarted = async () => {
    if (grnRef.current) return grnRef.current;
    const start = await f.record({
      kind: 'receive.start',
      ...taskFields,
      payload: task && isExpectation(task) ? { expectationId: task.id } : {},
      summary: blind ? 'Start blind receipt' : `Start receipt ${task?.ref}`,
    });
    grnRef.current = { grnClientEventId: start.clientEventId };
    return grnRef.current;
  };

  const lineProblem = (l: Line): string | null => {
    if (!(l.qty > 0)) return 'Quantity must be more than 0';
    if (l.hit.sku.isBatchTracked && !l.batchNo.trim())
      return `${l.hit.sku.code} needs a batch number`;
    if (l.batchNo && !/^[A-Za-z0-9._/-]{1,40}$/.test(l.batchNo.trim()))
      return 'Batch may use letters, digits and . _ / - only';
    if (l.hit.sku.isExpiryTracked && !DATE.test(l.expiresOn))
      return `${l.hit.sku.code} needs an expiry date`;
    if (l.expiresOn && !DATE.test(l.expiresOn)) return 'Expiry must be a date';
    return null;
  };

  const doneLine = async () => {
    if (!line) return;
    const problem = lineProblem(line);
    if (problem) {
      fb.give('error', problem);
      return;
    }
    setBusy(true);
    try {
      const ref = await ensureStarted();
      await f.record({
        kind: 'receive.line',
        ...taskFields,
        payload: {
          ...ref,
          skuId: line.hit.sku.id,
          qty: line.qty,
          ...(line.batchNo.trim() ? { batchNo: line.batchNo.trim() } : {}),
          ...(line.expiresOn ? { expiresOn: line.expiresOn } : {}),
        },
        summary: `Received ${line.qty} × ${line.hit.sku.code}${line.batchNo ? ` (batch ${line.batchNo})` : ''}`,
      });
      setDone((d) => [...d, { sku: line.hit.sku.code, qty: line.qty }]);
      setLine(null);
      fb.give('success', 'Line saved');
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    try {
      const ref = await ensureStarted();
      await f.record({
        kind: 'receive.finish',
        ...taskFields,
        payload: { ...ref },
        summary: `Finish counting ${task?.ref ?? 'blind receipt'}`,
      });
      fb.give('success');
      f.setNotice({
        kind: 'info',
        text: 'Receipt counted. A supervisor posts it on the web; put-away labels print from there.',
      });
      await leave(task, 'done');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={title}
      onBack={() => void leave(task, 'paused')}
      backLabel="Pause"
      flash={fb.flash}
      footer={
        <button
          className="fl-btn primary"
          type="button"
          disabled={busy || !!line || done.length === 0}
          onClick={() => void finish()}
        >
          Finish ({done.length} line{done.length === 1 ? '' : 's'})
        </button>
      }
    >
      {task && (
        <p className="fl-lead">
          {task.title} · {task.detail}
        </p>
      )}
      <ScanInput
        prompt={line ? `Scan more ${line.hit.sku.code}, or Done line` : 'Scan item'}
        onScan={onScan}
      />
      {fb.message && <p className={`fl-msg ${fb.message.kind}`}>{fb.message.text}</p>}

      {line && (
        <div className="fl-card">
          <h2>
            {line.hit.sku.code} <small>{line.hit.sku.name}</small>
          </h2>
          {line.hit.qtyPer > 1 && (
            <p className="fl-hint">
              {line.hit.barcodeKind} barcode: each scan = {line.hit.qtyPer} units
            </p>
          )}
          <QtyInput value={line.qty} onChange={(qty) => setLine({ ...line, qty })} label="Units" />
          {(line.hit.sku.isBatchTracked || line.batchNo) && (
            <label className="fl-field">
              <span>Batch{line.hit.sku.isBatchTracked ? ' (required)' : ''}</span>
              <input
                className="fl-input"
                value={line.batchNo}
                onChange={(e) => setLine({ ...line, batchNo: e.target.value })}
              />
            </label>
          )}
          {(line.hit.sku.isExpiryTracked || line.expiresOn) && (
            <label className="fl-field">
              <span>Expiry{line.hit.sku.isExpiryTracked ? ' (required)' : ''}</span>
              <input
                className="fl-input"
                type="date"
                value={line.expiresOn}
                onChange={(e) => setLine({ ...line, expiresOn: e.target.value })}
              />
            </label>
          )}
          <div className="fl-row">
            <button
              className="fl-btn primary"
              type="button"
              disabled={busy}
              onClick={() => void doneLine()}
            >
              Done line
            </button>
            <button className="fl-btn" type="button" onClick={() => setLine(null)}>
              Discard
            </button>
          </div>
        </div>
      )}

      {done.length > 0 && (
        <section>
          <h2>Lines on this device</h2>
          <ul className="fl-lines">
            {done.map((d, i) => (
              <li key={i}>
                {d.sku} × {d.qty}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Screen>
  );
}
