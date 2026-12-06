/** Order lifecycle statuses (docs/order-management/01-entities-and-statuses.md). */
export enum OrderStatus {
  New = 'new',
  OnHold = 'on_hold',
  ReadyToShip = 'ready_to_ship',
  CourierAssigned = 'courier_assigned',
  PickupScheduled = 'pickup_scheduled',
  Shipped = 'shipped',
  PartiallyDelivered = 'partially_delivered',
  Delivered = 'delivered',
  Rto = 'rto',
  Cancelled = 'cancelled',
}

export enum PaymentMode {
  Prepaid = 'prepaid',
  Cod = 'cod',
}

export interface PostalAddress {
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
}
