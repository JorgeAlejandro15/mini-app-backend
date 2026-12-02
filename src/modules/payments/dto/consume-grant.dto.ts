import { IsIn, IsString, IsUUID, Length } from 'class-validator';

export class ConsumeGrantDto {
  @IsString()
  @Length(1, 8192)
  permission!: string;

  @IsIn(['quotes'])
  grantType!: 'quotes';

  @IsUUID()
  requestId!: string;
}
