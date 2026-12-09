import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class AccountQuery {
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsUUID() identityId?: string;
  @IsOptional() @IsString() @MaxLength(64) accountType?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsUUID() applicationId?: string;
  @IsOptional() @IsIn(['linked', 'unlinked', 'manual']) correlation?: string;
  @IsOptional() @IsIn(['active', 'disabled', 'locked', 'deleted', 'unknown']) status?: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(10000000) offset = 0;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}

export class CorrelateAccount {
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  identityId!: string | null;
  @IsInt() @Min(1) version!: number;
}

export class AccountEntitlementsQuery {
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(10000000) offset = 0;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
