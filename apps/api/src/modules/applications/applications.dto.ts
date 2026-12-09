import { connectorTypes } from './connectors/definitions/catalog';
import {
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  Max,
} from 'class-validator';
import type { CredentialReference } from '../../platform/security/credential-provider';
import { Application } from './application.entity';
import { AuthoritativeSourceConfig } from './authoritative-source.service';
import { ConnectorConfig, ConnectorType } from './connectors/config';
import { CorrelationConfig } from './correlation.service';

export class ApplicationBody {
  @IsOptional() @IsArray() accountSchema?: import('../../contracts/account-schema').AccountSchema;
  @IsOptional() @IsObject() credentialReference?: CredentialReference;
  @IsOptional() @IsObject() authoritativeSource?: AuthoritativeSourceConfig | null;
  @IsOptional() @IsObject() correlationConfig?: CorrelationConfig;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsUUID() ownerIdentityId?: string | null;
  @IsOptional() @IsUUID() ownerWorkgroupId?: string | null;
  @IsIn(['active', 'inactive', 'archived']) status!: Application['status'];
  @IsIn(connectorTypes)
  connectorType!: ConnectorType;
  @IsObject() connectorConfig!: ConnectorConfig;
  @IsOptional() @IsIn(['keep', 'disable', 'delete']) missingAccountAction?:
    | 'keep'
    | 'disable'
    | 'delete';
  @IsOptional() @IsInt() @Min(0) @Max(100) missingAccountThresholdPercent?: number | null;
  @IsOptional() @IsString() @Length(1, 65536) clientSecret?: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class EntitlementOwnerBody {
  @IsOptional() @IsString() @MaxLength(64) provisioningAccountType?: string | null;
  @IsOptional() @IsUUID() ownerIdentityId?: string | null;
  @IsOptional() @IsUUID() ownerWorkgroupId?: string | null;
  @IsInt() @Min(1) version!: number;
}

export class ImportBody {
  @IsOptional() @IsString() @MaxLength(5 * 1024 * 1024) csv?: string;
}
