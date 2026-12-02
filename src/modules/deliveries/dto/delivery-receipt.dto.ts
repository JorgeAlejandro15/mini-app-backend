import { ApiProperty } from '@nestjs/swagger';
import type { DeliveryReceipt } from '../delivery.types';

export class DeliveryReceiptDto implements DeliveryReceipt {
  @ApiProperty({ description: 'Identificador efímero de la entrega' })
  id!: string;

  @ApiProperty({
    description: 'Token de un solo uso para recuperar la entrega',
  })
  token!: string;

  @ApiProperty({ description: 'Fecha de caducidad (ISO 8601)' })
  expiresAt!: string;
}
