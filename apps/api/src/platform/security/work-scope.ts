import { BadRequestException } from '@nestjs/common';

/** A personal view can narrow administrator visibility; it never grants access. */
export function personalWorkScope(scope?: string): boolean {
  if (scope !== undefined && scope !== 'mine' && scope !== 'all') {
    throw new BadRequestException('Scope must be mine or all');
  }
  return scope === 'mine';
}
