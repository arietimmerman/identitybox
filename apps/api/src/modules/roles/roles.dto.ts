import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import { Role } from './role.entity';
import { Rule } from './roles.policy';

export class RoleBody {
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  eligibleIdentityTypes?: string[];
  @IsOptional() @IsObject() authorizationAccountTypes?: Record<string, string | null>;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsIn(['business', 'technical']) kind?: Role['kind'];
  @IsOptional() @IsIn(['active', 'inactive', 'archived']) status?: Role['status'];
  @IsOptional() @IsUUID() ownerIdentityId?: string | null;
  @IsOptional() @IsUUID() ownerWorkgroupId?: string | null;
  @IsOptional() @IsObject() assignmentRule?: Rule | null;
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  authorizationIds?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) includedRoleIds?: string[];
  @IsOptional() version?: number;
}
