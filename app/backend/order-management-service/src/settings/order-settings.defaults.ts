/**
 * Default OMS order settings (Build Spec 1 §8.8), returned until a brand saves its own
 * (persistence and `PUT` arrive with the settings phase). Money is integer paise; durations
 * are hours unless the name says otherwise. Values are conservative starting points: nothing
 * automatic is switched on that could ship, cancel or refund without a person deciding.
 */
export const DEFAULT_ORDER_SETTINGS = {
  confirmationAndRisk: {
    autoConfirmPrepaid: true,
    autoConfirmCodBelowPaise: 0,
    codLimitPerOrderPaise: 5_000_000,
    confirmationTimeoutHours: 24,
    confirmationTimeoutAction: 'hold',
    riskBands: { low: 0, medium: 40, high: 70 },
  },
  holds: {
    autoHoldOnStockShort: true,
    autoHoldOnInvalidAddress: true,
    autoHoldOnPaymentPending: true,
    autoHoldOnFraudFlag: true,
  },
  allocation: {
    autoAllocateOnConfirm: false,
    courierChosenAt: 'pack',
    onPartialStock: 'hold',
  },
  cancellation: {
    customerSelfCancelWindowHours: 2,
    autoCancelUnconfirmedCodAfterHours: null,
  },
  sla: {
    confirmWithinHours: 24,
    shipWithinHours: 48,
    ndrResponseHours: 24,
  },
  invoicing: {
    invoiceAt: 'dispatch',
  },
  packaging: {
    boxPresets: [],
  },
  returns: {
    returnWindowDays: 7,
    autoApprove: false,
    refundMethodDefault: 'original_payment',
  },
  notifications: {
    shipped: { whatsapp: false, email: true, sms: false },
    outForDelivery: { whatsapp: false, email: true, sms: false },
    delivered: { whatsapp: false, email: true, sms: false },
    ndr: { whatsapp: false, email: true, sms: false },
    rto: { whatsapp: false, email: true, sms: false },
  },
} as const;

export type OrderSettings = typeof DEFAULT_ORDER_SETTINGS;
