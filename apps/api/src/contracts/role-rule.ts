import type { Filter } from './query';
export type RoleRule = { type: 'javascript'; code: string } | { type: 'filter'; filter: Filter };
