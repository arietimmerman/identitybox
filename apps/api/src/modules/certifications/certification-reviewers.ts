// SQL fragments use fixed aliases supplied by this module's queries, never request text.
export const eligibleReviewerSql = (identity: string) => `(${identity}.status='active' AND EXISTS(
  SELECT 1 FROM users reviewer_login WHERE reviewer_login.tenant_id=${identity}.tenant_id
    AND reviewer_login.identity_id=${identity}.id
    AND platform_user_enabled(reviewer_login.tenant_id,reviewer_login.id)))`;

export const availableReviewerSql = `EXISTS(
  SELECT 1 FROM identities eligible_reviewer WHERE eligible_reviewer.tenant_id=i.tenant_id
    AND eligible_reviewer.id<>i.identity_id AND ${eligibleReviewerSql('eligible_reviewer')}
    AND (eligible_reviewer.id=i.reviewer_identity_id OR EXISTS(
      SELECT 1 FROM workgroup_members available_member WHERE available_member.tenant_id=i.tenant_id
        AND available_member.workgroup_id=i.reviewer_workgroup_id
        AND available_member.identity_id=eligible_reviewer.id)))`;

export const assignedReviewerSql = (parameter: number) => `(i.identity_id<>$${parameter}::uuid AND (
  i.reviewer_identity_id=$${parameter} OR EXISTS(
    SELECT 1 FROM workgroup_members review_member JOIN identities review_identity
      ON review_identity.tenant_id=review_member.tenant_id AND review_identity.id=review_member.identity_id
    WHERE review_member.tenant_id=i.tenant_id AND review_member.workgroup_id=i.reviewer_workgroup_id
      AND review_member.identity_id=$${parameter} AND ${eligibleReviewerSql('review_identity')})))`;

// A decision-maker can still read their own finalized evidence after leaving the workgroup.
export const visibleReviewerSql = (parameter: number) => `(${assignedReviewerSql(parameter)}
  OR (i.decision IS NOT NULL AND i.decision_reviewer_id=$${parameter}))`;
