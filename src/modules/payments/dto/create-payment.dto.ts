import { Length, IsString } from 'class-validator';

export class CreatePaymentDto {
  @IsString()
  @Length(1, 64)
  productId!: string;
}
