import { Transform } from 'class-transformer';
import { IsString, IsUUID, Length, IsIn, Equals, IsOptional } from 'class-validator';
export class CreateForkBody {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name!: string;
  @IsUUID() idempotencyKey!: string;
}

export class TenantModeBody {
  @IsIn(['production', 'sandbox', 'demo']) mode!: string;
  @Equals(true) confirmed!: boolean;
}

export class DeleteForkBody {
  @IsString() @Length(1, 120) name!: string;
}

export class OpenForkBody {
  @IsOptional() @IsUUID() sourceTenantId?: string;
  @IsOptional() @IsString() @Length(0, 2000) returnHash?: string;
}

export class ForkAccessBody {
  @IsUUID() identityId!: string;
}
