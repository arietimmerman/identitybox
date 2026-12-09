import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';
import { Resource, resources } from './internal-access.policy';

export class NameBody {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 120)
  name!: string;
}

export class TagAssignmentBody {
  @IsIn(resources) resource!: Resource;
  @IsUUID() objectId!: string;
  @IsUUID() tagId!: string;
}

export class PlatformPermissionBody extends NameBody {
  @IsIn(resources) resource!: Resource;
  @IsIn(['tenant', 'object', 'tag']) scope!: 'tenant' | 'object' | 'tag';
  @IsOptional() @IsUUID() objectId?: string;
  @IsOptional() @IsUUID() tagId?: string;
}

export class BulkTagsBody {
  @IsIn(resources) resource!: Resource;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  objectIds!: string[];
  @IsUUID() tagId!: string;
  @IsIn(['add', 'remove']) operation!: 'add' | 'remove';
}
