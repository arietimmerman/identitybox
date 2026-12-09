import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { AttributeMapping, RefreshRule } from '../applications/connectors/config';
import { IdentityAttributeDefinition } from './identity-configuration.entities';
import { AttributeSource } from './identity-configuration.types';

export class TypeBody {
  @IsOptional() @IsIn(['person', 'workload', 'device', 'other']) category?:
    | 'person'
    | 'workload'
    | 'device'
    | 'other';
  @IsOptional() @IsBoolean() requireOwner?: boolean;
  @Matches(/^[a-z][a-z0-9_-]{0,63}$/) key!: string;
  @IsString() @Length(1, 120) displayName!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsArray() statuses?: string[];
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class DefinitionBody {
  @Matches(/^[A-Za-z][A-Za-z0-9_]{0,119}$/) key!: string;
  @IsString() @Length(1, 120) displayName!: string;
  @IsIn(['string', 'number', 'boolean', 'object'])
  dataType!: IdentityAttributeDefinition['dataType'];
  @IsOptional() @IsBoolean() multiValued?: boolean;
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional() @IsBoolean() hidden?: boolean;
  @IsOptional() @IsString() @MaxLength(120) section?: string | null;
}

export class UpdateDefinitionBody extends DefinitionBody {
  @IsInt() @Min(1) version!: number;
}

export class VersionBody {
  @IsInt() @Min(1) version!: number;
}

export class SourcesBody {
  @IsArray() sources!: AttributeSource[];
  @IsString() revision!: string;
}

export class RulesBody {
  @IsArray() rules!: AttributeMapping[];
  @IsInt() @Min(0) version!: number;
}

export class TestSourceBody {
  @IsUUID() accountId!: string;
  @IsObject() source!: AttributeSource;
}

export class ApplyBody {
  @IsUUID() identityId!: string;
}

export class RefreshPlanBody {
  @IsArray() rules!: RefreshRule[];
  @IsInt() @Min(0) version!: number;
}

export class AttributeSyncBody extends RulesBody {
  @Matches(/^[a-z][a-z0-9_-]{0,63}$/) accountType!: string;
  @IsArray() requiredAttributes!: string[];
}

export class AttributeSyncPreviewBody {
  @IsUUID() identityId!: string;
  @Matches(/^[a-z][a-z0-9_-]{0,63}$/) accountType!: string;
  @IsArray() rules!: AttributeMapping[];
}
