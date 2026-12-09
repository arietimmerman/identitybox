import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { Provider } from './identity-providers.types';

export class ProviderBody {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name!: string;
  @IsString() @Length(1, 2000) issuer!: string;
  @IsString() @Length(1, 500) clientId!: string;
  @IsOptional() @IsString() @Length(0, 4096) clientSecret?: string;
  @IsIn(['client_secret_basic', 'client_secret_post', 'none']) authMethod!: Provider['auth_method'];
  @IsString() @Length(6, 500) @Matches(/^[\x21\x23-\x5B\x5D-\x7E ]+$/) scopes!: string;
  @IsBoolean() enabled!: boolean;
  @IsBoolean() allowSignup!: boolean;
}
