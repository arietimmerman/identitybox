import { IsIn, IsInt, IsObject, IsOptional, IsUUID, Min } from 'class-validator';
import { ProvisioningOperation } from './provisioning-operation.entity';
import { PolicyConfiguration } from './provisioning.policy';

export class ProvisioningPolicyBody {
  @IsObject() policy!: PolicyConfiguration;
  @IsInt() @Min(1) version!: number;
}

export class ProvisioningPreviewBody {
  @IsUUID() identityId!: string;
  @IsObject() policy!: import('./provisioning.policy').AccountPolicy;
  @IsIn(['create', 'update', 'enable', 'disable', 'delete'])
  action!: import('./provisioning.policy').Action;
}

export class ProvisionIdentityBody {
  @IsOptional()
  @IsIn(['reconcile', 'create', 'update', 'enable', 'disable', 'delete'])
  action?: ProvisioningOperation['action'];
}
