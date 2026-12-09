import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, IsUUID, Length } from 'class-validator';

export class EmailBody {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @Length(3, 254)
  email!: string;
}

export class TokenBody {
  @IsString() @Length(43, 43) token!: string;
}

export class MagicLinkBody extends EmailBody {
  @IsOptional()
  @IsString()
  @Length(1, 12000)
  oauth?: string;
}

export class ImpersonationBody {
  @IsUUID() identityId!: string;
}
