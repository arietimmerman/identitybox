import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';

export class CampaignBody {
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsUUID() applicationId?: string;
  @IsOptional() @IsString() @Length(1, 64) identityType?: string;
  @IsOptional() @IsIn(['all', 'role', 'authorization']) membershipType?:
    | 'all'
    | 'role'
    | 'authorization';
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  identityIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  roleIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  authorizationIds?: string[];
  @IsIn(['manager', 'application-owner', 'identity-owner']) reviewerMode!:
    | 'manager'
    | 'application-owner'
    | 'identity-owner';
  @IsDateString() dueAt!: string;
}

export class CertificationDecisionBody {
  @IsIn(['keep', 'revoke']) decision!: 'keep' | 'revoke';
  @IsOptional() @IsString() @Length(0, 2000) comment?: string;
  @IsInt() @Min(1) version!: number;
}

export class ReviewerTargetBody {
  @IsOptional() @IsUUID() reviewerIdentityId?: string;
  @IsOptional() @IsUUID() reviewerWorkgroupId?: string;
}

export class ReassignBody extends ReviewerTargetBody {
  @IsString() @Length(1, 2000) comment!: string;
  @IsInt() @Min(1) version!: number;
}

export class CloseCampaignBody {
  @IsOptional() @IsString() @Length(0, 2000) comment?: string;
}
