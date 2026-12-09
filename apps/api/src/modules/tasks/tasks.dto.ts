import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ScheduledTask } from './scheduled-task.entity';

export class ScheduleBody {
  @IsOptional() @IsUUID() id?: string;
  @IsIn(['aggregation', 'identity_refresh', 'duty_scan']) kind!: ScheduledTask['kind'];
  @IsOptional() @IsUUID() applicationId?: string;
  @IsOptional() @IsIn(['human', 'workload', 'service', 'contingent-worker']) identityType?: string;
  @IsInt() @Min(5) @Max(525600) intervalMinutes!: number;
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsInt() @Min(0) version?: number;
}

export class RunNowBody {
  @IsOptional() @IsString() @MaxLength(5 * 1024 * 1024) csv?: string;
}
