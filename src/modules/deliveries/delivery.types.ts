export interface DeliveryReceipt {
  id: string;
  token: string;
  expiresAt: string;
}

export interface OpenedDelivery {
  body: Buffer;
}
