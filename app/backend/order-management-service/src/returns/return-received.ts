import { orderMachine, transition } from '@oms/oms-domain';
import { EntityManager } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { transitionOrder } from '../orders/status/order-status';
import { ReturnActor } from './return-status';
import { ReturnItem, ReturnRecord } from './returns.entities';

/**
 * Side effects of a return reaching `received` (§4, §7.2): order lines count the returned units;
 * when every delivered unit has come back the order moves to `returned`, a partial return keeps it
 * `delivered`. Runs inside the caller's transaction.
 */
export async function applyReturnReceived(
  manager: EntityManager,
  ret: Pick<ReturnRecord, 'id' | 'organisationId' | 'orderId' | 'returnNo'>,
  actor: ReturnActor,
): Promise<void> {
  const items = await manager.findBy(ReturnItem, { returnId: ret.id });
  for (const item of items)
    await manager.query(
      `UPDATE order_lines SET qty_returned = LEAST(qty_returned + $2, qty_ordered - qty_cancelled),
              qty_delivered = GREATEST(qty_delivered - $2, 0),
              status = CASE WHEN qty_returned + $2 >= qty_ordered - qty_cancelled THEN 'returned' ELSE status END
        WHERE id = $1`,
      [item.orderLineId, item.qty],
    );

  const [{ open }] = await manager.query(
    `SELECT count(*)::int AS open FROM order_lines
      WHERE order_id = $1 AND qty_ordered - qty_cancelled > qty_returned`,
    [ret.orderId],
  );
  if (open > 0) return;
  const order = await manager.findOneBy(Order, {
    id: ret.orderId,
    organisationId: ret.organisationId,
  });
  if (!order || !transition(orderMachine, order.status, 'returned', {}).ok) return;
  await transitionOrder(manager, order, 'returned', {
    actor: {
      source: actor.source === 'user' ? 'user' : 'system',
      by: actor.by ?? null,
      requestId: actor.requestId ?? null,
    },
    note: `Every unit came back (return ${ret.returnNo})`,
  });
}
