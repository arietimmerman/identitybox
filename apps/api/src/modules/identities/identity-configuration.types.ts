import { AttributeMapping } from '../applications/connectors/config';

export type AttributeSource = Omit<AttributeMapping, 'target'> & { applicationId: string };
