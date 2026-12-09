import { Controller, Get } from '@nestjs/common';
import { DomainInvoker } from './domain-invoker.service';
import { createOpenApiDocument } from './openapi';

/** Public metadata only; domain routes retain their existing authentication guards. */
@Controller('api')
export class OpenApiController {
  private readonly document;
  constructor(invoker: DomainInvoker) {
    this.document = createOpenApiDocument(invoker);
  }
  @Get('openapi.json') specification() {
    return this.document;
  }
}
