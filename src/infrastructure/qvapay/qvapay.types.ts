export interface CreateInvoiceInput {
  amount: string;
  description: string;
  remoteId: string;
  expireAt: string;
  webhook?: string;
}

export interface CreatedInvoice {
  transactionUuid: string;
  payUrl: string;
  status?: 'paid' | 'pending';
}

export interface QvaPayTransaction {
  uuid: string;
  remoteId: string;
  amount: string;
  status: 'paid' | 'pending' | 'cancelled' | 'failed';
}
