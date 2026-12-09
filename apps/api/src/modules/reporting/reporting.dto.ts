import { IsString, MaxLength, IsOptional } from 'class-validator';
export class ValueOptionsQuery {
  @IsString() @MaxLength(64) dataset!: string;
  @IsString() @MaxLength(1024) field!: string;
  @IsOptional() @IsString() @MaxLength(200) search = '';
}
