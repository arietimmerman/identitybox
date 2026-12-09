import { Controller, Get, Header } from '@nestjs/common';
import { workloadDiscovery, workloadJwks } from '../../platform/security/workload-issuer';

/** Entra reads these public documents; assertions and private keys are never served. */
@Controller('auth/workload')
export class WorkloadIdentityController {
  @Get('.well-known/openid-configuration')
  @Header('Cache-Control', 'public, max-age=300')
  discovery() {
    return workloadDiscovery();
  }

  @Get('jwks')
  @Header('Cache-Control', 'public, max-age=300')
  jwks() {
    return workloadJwks();
  }
}
