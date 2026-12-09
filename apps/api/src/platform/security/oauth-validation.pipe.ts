import { ArgumentMetadata, ValidationPipe } from '@nestjs/common';
import { OAuthAuthorizeBody, OAuthTokenBody } from '../../modules/authentication/oauth.dto';

/** OAuth extension parameters must be ignored; management API DTOs remain strict. */
export class ApplicationValidationPipe extends ValidationPipe {
  private readonly oauth = new ValidationPipe({ transform: true, whitelist: true });
  override transform(value: unknown, metadata: ArgumentMetadata) {
    if (metadata.metatype === OAuthAuthorizeBody || metadata.metatype === OAuthTokenBody)
      return this.oauth.transform(value, metadata);
    return super.transform(value, metadata);
  }
}
