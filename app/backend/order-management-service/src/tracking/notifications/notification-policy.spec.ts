import {
  isMarketplaceChannel,
  maskEmail,
  maskPhone,
  planNotifications,
  triggersForReached,
} from './notification-policy';

const all = { notifyWhatsapp: true, notifyEmail: true, notifySms: false };

describe('notification policy', () => {
  it('sends WhatsApp and email for own-channel orders with masked recipients', () => {
    const plans = planNotifications(all, {
      channel: 'shopify',
      customerPhone: '+91 98765 43210',
      customerEmail: 'asha@example.com',
    });
    expect(plans).toEqual([
      {
        channel: 'whatsapp',
        status: 'queued',
        recipient: '+91 98765 43210',
        recipientMasked: '******3210',
        skipReason: null,
      },
      {
        channel: 'email',
        status: 'queued',
        recipient: 'asha@example.com',
        recipientMasked: 'a***@example.com',
        skipReason: null,
      },
    ]);
  });

  it('skips marketplace customers (marketplace policy)', () => {
    const plans = planNotifications(all, {
      channel: 'amazon',
      customerPhone: '9876543210',
      customerEmail: null,
    });
    expect(plans.every((p) => p.status === 'skipped' && p.recipient === null)).toBe(true);
    expect(plans[0].skipReason).toMatch(/Marketplace/);
    expect(isMarketplaceChannel('flipkart')).toBe(true);
    expect(isMarketplaceChannel('manual')).toBe(false);
  });

  it('skips a channel with no contact and honours switched-off channels', () => {
    const plans = planNotifications(
      { notifyWhatsapp: false, notifyEmail: true, notifySms: true },
      { channel: 'manual', customerPhone: '9876543210', customerEmail: null },
    );
    expect(plans.map((p) => [p.channel, p.status])).toEqual([
      ['email', 'skipped'],
      ['sms', 'queued'],
    ]);
  });

  it('sends only "delivered" when one batch reaches delivery', () => {
    expect(
      triggersForReached(['picked_up', 'in_transit', 'out_for_delivery', 'delivered']),
    ).toEqual(['delivered']);
    expect(triggersForReached(['picked_up', 'in_transit'])).toEqual(['shipped']);
    expect(triggersForReached(['out_for_delivery', 'ndr', 'out_for_delivery'])).toEqual([
      'out_for_delivery',
      'ndr',
    ]);
    expect(triggersForReached(['rto_initiated'])).toEqual(['rto']);
  });

  it('masks safely', () => {
    expect(maskPhone('12')).toBeNull();
    expect(maskEmail('nope')).toBeNull();
  });
});
