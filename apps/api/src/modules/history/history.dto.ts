import { Type } from 'class-transformer';
import {
  IsBooleanString,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class HistoryQuery {
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{0,100}$/) type?: string;
  @IsOptional() @IsUUID() objectId?: string;
  @IsOptional() @Matches(/^[1-9][0-9]{0,17}$/) before?: string;
  @IsOptional() @IsBooleanString() related?: string;
  @IsOptional() @IsISO8601({ strict: true }) at?: string;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsUUID() after?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
}
