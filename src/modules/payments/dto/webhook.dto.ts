import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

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
  @IsNotEmpty()
  @MaxLength(64)
  updated_at!: string;
}
