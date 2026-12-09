import { BadRequestException, ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

export function conflict(error: unknown): never {
  if (error instanceof QueryFailedError && error.driverError.code === '23505')
    throw new ConflictException(
      'A record with this name or key already exists, or aggregation is already running',
    );
  if (error instanceof QueryFailedError && error.driverError.code === '23503')
    throw new BadRequestException('Referenced record does not exist in this tenant');
  throw error;
}
