import { workflowTestGuidance, workflowTestExample } from '../../contracts/workflow-guidance';
import { ApiSchema } from '../../platform/validation/api-schema';
import { workflowStepsSchema, formAnswersSchema } from '../../contracts/workflow-schema';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
} from 'class-validator';
import { AccessTarget, Delegation, Step } from './access-requests.policy';

export class PolicyBody {
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsBoolean() allowSelf!: boolean;
  @IsArray() @ArrayMaxSize(10) @IsObject({ each: true }) delegation!: Delegation[];
}

@ApiSchema({ steps: workflowStepsSchema })
export class WorkflowBody {
  @IsString() @Length(1, 120) name!: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(30) @IsObject({ each: true }) steps!: Step[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class BindingsBody {
  @IsOptional() @IsIn(['grant', 'remove']) action?: 'grant' | 'remove';
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  bindings!: (AccessTarget & { workflowId: string | null })[];
}

export class SubmitRequestBody {
  @IsOptional() @IsIn(['grant', 'remove']) action?: 'grant' | 'remove';
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  identityIds!: string[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsObject({ each: true }) targets!: AccessTarget[];
  @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

export class DecisionBody {
  @IsIn(['approve', 'reject']) decision!: 'approve' | 'reject';
  @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

@ApiSchema({
  answers: formAnswersSchema,
  stepIndex: {
    type: 'integer',
    minimum: 0,
    description:
      'Zero-based currentStep from the pending form task; not a workflow version or form key.',
    examples: [0],
  },
})
export class FormSubmissionBody {
  @IsInt() @Min(0) stepIndex!: number;
  @IsObject() answers!: import('../../contracts/workflow').FormAnswers;
}
@ApiSchema({
  forms: {
    type: 'object',
    description: workflowTestGuidance,
    additionalProperties: formAnswersSchema,
    examples: [workflowTestExample.forms],
  },
})
export class WorkflowTestBody extends WorkflowBody {
  @IsOptional() @IsObject() forms?: Record<string, import('../../contracts/workflow').FormAnswers>;
}
