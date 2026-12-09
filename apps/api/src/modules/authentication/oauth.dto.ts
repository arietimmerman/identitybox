import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';
export class OAuthClientBody {
  @IsString() @Length(1, 120) name!: string;
  @IsBoolean() enabled!: boolean;
  @IsBoolean() clientCredentials!: boolean;
  @IsBoolean() authorizationCode!: boolean;
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 2000, { each: true })
  redirectUris!: string[];
}
export class OAuthAuthorizeBody {
  @IsOptional() @IsString() @Length(1, 2000) resource?: string;
  @IsOptional() @IsIn(['identitybox']) scope?: string;
  @IsUUID() client_id!: string;
  @IsIn(['code']) response_type!: string;
  @IsString() @Length(1, 2000) redirect_uri!: string;
  @IsOptional() @IsString() @Length(1, 500) state?: string;
  @IsIn(['S256']) code_challenge_method!: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) code_challenge!: string;
}
export class OAuthTokenBody {
  @IsOptional() @IsString() @Length(1, 2000) resource?: string;
  @IsOptional() @IsIn(['identitybox']) scope?: string;
  @IsOptional() @IsUUID() client_id!: string;
  @IsOptional() @IsString() @Length(1, 200) client_secret!: string;
  @IsIn(['client_credentials', 'authorization_code', 'refresh_token']) grant_type!: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) refresh_token?: string;
  @IsOptional() @IsString() @Length(1, 200) code?: string;
  @IsOptional() @IsString() @Length(1, 2000) redirect_uri?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9._~-]{43,128}$/) code_verifier?: string;
}

export class OAuthRegistrationBody {
  @IsOptional() @IsString() @Length(1, 120) client_name?: string;
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 2000, { each: true })
  redirect_uris!: string[];
  @IsOptional()
  @IsIn(['none', 'client_secret_post', 'client_secret_basic'])
  token_endpoint_auth_method?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsIn(['authorization_code', 'refresh_token'], { each: true })
  grant_types?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1)
  @IsIn(['code'], { each: true })
  response_types?: string[];
  @IsOptional() @IsIn(['identitybox']) scope?: string;
}
