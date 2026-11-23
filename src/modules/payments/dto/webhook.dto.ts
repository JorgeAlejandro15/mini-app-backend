import { IsIn, IsOptional, IsString } from 'class-validator';

export class WebhookDto {
  @IsString()
  transaction_uuid!: string;

  @IsOptional()
  @IsString()
  remote_id?: string;

  @IsIn(['paid', 'pending', 'cancelled', 'failed'])
  status!: string;

  @IsString()
  amount!: string;

  @IsString()
  updated_at!: string;
}
