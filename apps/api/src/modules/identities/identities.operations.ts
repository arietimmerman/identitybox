import { identityOperations as contract } from '../../contracts/identities';
import { operationHandler } from '../../platform/validation/operation-handler';
import { Identities } from './identities.service';
import { IdentityConfiguration } from './identity-configuration.service';

export const identityHandlers = [
  operationHandler(Identities, contract.list, (s, c, i) => s.list(c.tenant, c.actor, i.query)),
  operationHandler(Identities, contract.create, (s, c, i) => s.save(c.tenant, c.actor, i.body)),
  operationHandler(Identities, contract.update, (s, c, i) =>
    s.save(c.tenant, c.actor, i.body, i.params.id),
  ),
  operationHandler(Identities, contract.detail, (s, c, i) =>
    s.detail(c.tenant, c.actor, i.params.id),
  ),
  operationHandler(IdentityConfiguration, contract.refresh, (s, c, i) =>
    s.refreshIdentity(c.tenant, c.actor, i.params.id),
  ),
  operationHandler(Identities, contract.ownershipTasks, (s, c, i) =>
    s.ownershipTasks(c.tenant, c.actor, i.query),
  ),
  operationHandler(Identities, contract.options, (s, c) => s.options(c.tenant, c.actor)),
  operationHandler(Identities, contract.attributeValues, (s, c, i) =>
    s.attributeValues(c.tenant, c.actor, i.query),
  ),
  operationHandler(Identities, contract.access, (s, c, i) =>
    s.access(c.tenant, c.actor, i.params.id, i.query),
  ),
];
