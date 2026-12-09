import { BadRequestException } from '@nestjs/common';
import { isUuid } from '../access-requests/access-requests.policy';
import { DutyPolicyBody } from './segregation-of-duties.dto';
export function validateDutyPolicy(body: DutyPolicyBody) {
  if (
    typeof body.name !== 'string' ||
    !body.name.trim() ||
    body.name.length > 120 ||
    typeof body.description !== 'string' ||
    body.description.length > 2000 ||
    typeof body.active !== 'boolean'
  )
    throw new BadRequestException('Provide a policy name, description and active state');
  const keys = new Set<string>();
  for (const side of ['left', 'right'] as const) {
    if (!Array.isArray(body[side]) || !body[side].length || body[side].length > 100)
      throw new BadRequestException('Choose between 1 and 100 items on each side');
    for (const item of body[side]) {
      if (!item || !['role', 'authorization'].includes(item.targetType) || !isUuid(item.targetId))
        throw new BadRequestException('Invalid access item');
      const key = `${item.targetType}:${item.targetId}`;
      if (keys.has(key))
        throw new BadRequestException('Each access item can appear only once across both groups');
      keys.add(key);
    }
  }
}
// The same set-based query serves interactive checks and bounded background batches.
// UNION deduplicates recursive roles (including diamonds) and terminates cycles.
export const dutyEvaluationSql = `WITH RECURSIVE
subjects AS (SELECT unnest($2::uuid[]) AS identity_id),
proposals AS (SELECT * FROM jsonb_to_recordset($3::jsonb) AS x("targetType" text,"targetId" uuid)),
roots AS (
  SELECT a.identity_id,a.role_id,'intended'::text AS basis FROM role_assignments a JOIN subjects s USING(identity_id)
    WHERE a.tenant_id=$1 AND a.status='active' AND a.valid_from<=now() AND (a.valid_until IS NULL OR a.valid_until>now())
  UNION SELECT s.identity_id,p."targetId",'proposed' FROM subjects s CROSS JOIN proposals p WHERE p."targetType"='role'
  UNION SELECT a.identity_id,a.target_role_id,'pending' FROM access_request_items a JOIN subjects s USING(identity_id)
    WHERE a.tenant_id=$1 AND a.action='grant' AND a.status='pending' AND a.target_role_id IS NOT NULL AND $4::boolean
),
roles(identity_id,role_id,basis) AS (
  SELECT * FROM roots
  UNION SELECT r.identity_id,i.included_role_id,r.basis FROM roles r JOIN role_inclusions i ON i.tenant_id=$1 AND i.role_id=r.role_id
),
access AS (
  SELECT identity_id,'role'::text AS type,role_id AS id,basis FROM roles
  UNION SELECT a.identity_id,'authorization',a.authorization_id,'intended' FROM authorization_assignments a JOIN subjects s USING(identity_id)
    WHERE a.tenant_id=$1 AND a.status='active' AND a.valid_from<=now() AND (a.valid_until IS NULL OR a.valid_until>now())
  UNION SELECT r.identity_id,'authorization',a.authorization_id,r.basis FROM roles r JOIN role_authorizations a ON a.tenant_id=$1 AND a.role_id=r.role_id
  UNION SELECT a.identity_id,'authorization',aa.authorization_id,'observed' FROM accounts a JOIN subjects s USING(identity_id)
    JOIN account_authorizations aa ON aa.tenant_id=a.tenant_id AND aa.account_id=a.id WHERE a.tenant_id=$1 AND a.status<>'deleted'
  UNION SELECT s.identity_id,'authorization',p."targetId",'proposed' FROM subjects s CROSS JOIN proposals p WHERE p."targetType"='authorization'
  UNION SELECT a.identity_id,'authorization',a.target_authorization_id,'pending' FROM access_request_items a JOIN subjects s USING(identity_id)
    WHERE a.tenant_id=$1 AND a.action='grant' AND a.status='pending' AND a.target_authorization_id IS NOT NULL AND $4::boolean
), matches AS (
 SELECT a.identity_id,p.id AS policy_id,p.name AS policy_name,t.side,
   jsonb_build_object('side',t.side,'targetType',a.type,'targetId',a.id,'basis',a.basis,'name',COALESCE(r.name,au.name),'application',app.name) AS evidence
 FROM access a JOIN duty_policy_targets t ON t.tenant_id=$1 AND
   ((a.type='role' AND t.role_id=a.id) OR (a.type='authorization' AND t.authorization_id=a.id))
 LEFT JOIN public.roles r ON r.tenant_id=$1 AND a.type='role' AND r.id=a.id
 LEFT JOIN authorizations au ON au.tenant_id=$1 AND a.type='authorization' AND au.id=a.id
 LEFT JOIN applications app ON app.tenant_id=au.tenant_id AND app.id=au.application_id
 JOIN duty_policies p ON p.tenant_id=t.tenant_id AND p.id=t.policy_id AND p.active
)
SELECT identity_id,policy_id,policy_name,jsonb_agg(DISTINCT evidence) AS evidence FROM matches
GROUP BY identity_id,policy_id,policy_name HAVING count(DISTINCT side)=2 AND ($3::jsonb='[]'::jsonb OR bool_or(evidence->>'basis'='proposed'))`;
export type DutyConflict = {
  identity_id: string;
  policy_id: string;
  policy_name: string;
  evidence: unknown[];
};
