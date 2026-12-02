import { IsString, Length } from 'class-validator';

export class PermissionVerificationDto {
  @IsString()
  @Length(1, 8192)
  permission!: string;
}
