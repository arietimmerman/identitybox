import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';
export type DutyTarget = { targetType: 'role' | 'authorization'; targetId: string };
export class DutyPolicyBody {
  @IsString() @Length(1, 120) name!: string;
  @IsString() @Length(0, 2000) description!: string;
  @IsBoolean() active!: boolean;
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsObject({ each: true }) left!: DutyTarget[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsObject({ each: true }) right!: DutyTarget[];
}
