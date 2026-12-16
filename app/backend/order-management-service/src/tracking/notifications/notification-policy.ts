import type { ShipmentStatus } from '@oms/oms-domain';
import type {
  NotificationChannel,
  NotificationTrigger,
  TrackingPageSettings,
} from '../../shipments/entities/tracking.entity';

/**
 * Customer notification policy (Build Spec 1 §6.5). Messages go by WhatsApp and email for
 * website orders; marketplace policy forbids contacting marketplace customers.
 */

/** Channels where we own the customer relationship (website, manual, imports, API). */
const OWN_CHANNELS = new Set([
  'shopify',
  'website',
  'woocommerce',
  'manual',
  'csv',
  'import',
  'api',
  'b2b',
]);

export function isMarketplaceChannel(channel: string | null | undefined): boolean {
  return !OWN_CHANNELS.has((channel ?? 'manual').toLowerCase());
}

/** The trigger a shipment status sends, if any. */
export function triggerForStatus(status: ShipmentStatus): NotificationTrigger | null {
  switch (status) {
    case 'picked_up':
      return 'shipped';
    case 'out_for_delivery':
      return 'out_for_delivery';
    case 'delivered':
      return 'delivered';
    case 'ndr':
      return 'ndr';
    case 'rto_initiated':
      return 'rto';
    default:
      return null;
  }
}

/**
 * Triggers for the statuses one ingest moved through. When a single batch carries a shipment all
 * the way to delivered, only "delivered" goes out (no burst of stale messages).
 */
export function triggersForReached(reached: ShipmentStatus[]): NotificationTrigger[] {
  const triggers = reached
    .map(triggerForStatus)
    .filter((t): t is NotificationTrigger => t !== null);
  if (triggers.includes('delivered')) return ['delivered'];
  return [...new Set(triggers)];
}

export const TEMPLATES: Record<NotificationTrigger, string> = {
  shipped: 'order_shipped_v1',
  out_for_delivery: 'out_for_delivery_v1',
  delivered: 'order_delivered_v1',
  ndr: 'delivery_failed_action_v1',
  rto: 'order_returning_v1',
  delayed: 'shipment_delayed_v1',
};

export interface PlannedNotification {
  channel: NotificationChannel;
  status: 'queued' | 'skipped';
  recipient: string | null;
  recipientMasked: string | null;
  skipReason: string | null;
}

export function maskPhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `******${digits.slice(-4)}`;
}

export function maskEmail(email: string | null | undefined): string | null {
  if (!email || !email.includes('@')) return null;
  const [user, domain] = email.split('@');
  return `${user.slice(0, 1)}***@${domain}`;
}

/** One planned row per channel the brand uses; skipped rows record why. */
export function planNotifications(
  settings: Pick<TrackingPageSettings, 'notifyWhatsapp' | 'notifyEmail' | 'notifySms'>,
  order: { channel: string; customerPhone: string | null; customerEmail: string | null },
): PlannedNotification[] {
  const marketplace = isMarketplaceChannel(order.channel);
  const out: PlannedNotification[] = [];
  const add = (
    channel: NotificationChannel,
    enabled: boolean,
    recipient: string | null,
    masked: string | null,
  ) => {
    if (!enabled) return;
    let skipReason: string | null = null;
    if (marketplace) skipReason = 'Marketplace policy: no direct customer contact';
    else if (!recipient)
      skipReason = channel === 'email' ? 'No email on the order' : 'No phone on the order';
    out.push({
      channel,
      status: skipReason ? 'skipped' : 'queued',
      recipient: skipReason ? null : recipient,
      recipientMasked: masked,
      skipReason,
    });
  };
  add('whatsapp', settings.notifyWhatsapp, order.customerPhone, maskPhone(order.customerPhone));
  add('email', settings.notifyEmail, order.customerEmail, maskEmail(order.customerEmail));
  add('sms', settings.notifySms, order.customerPhone, maskPhone(order.customerPhone));
  return out;
}
