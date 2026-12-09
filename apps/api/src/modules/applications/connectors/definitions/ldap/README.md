# LDAP / Active Directory

The operator must add the exact server endpoint to `LDAP_ALLOWED_ENDPOINTS`, for example `ldaps://directory.example.com:636`. Enter the same LDAPS endpoint in the application, a bind DN, user/group search bases and filters, and save its password through the credential control. Configure private CA trust using Node's `NODE_EXTRA_CA_CERTS` on both API and worker. TLS certificate verification cannot be disabled by tenant settings. Plain LDAP, StartTLS and referral chasing are not implemented.

OpenLDAP defaults: `(objectClass=inetOrgPerson)`, `(objectClass=groupOfNames)`, ID `entryUUID`, username `uid`, membership `member`. For Active Directory choose a person/user filter that excludes computer accounts, a group filter, ID `objectGUID`, username `sAMAccountName` and membership `member`. Binary IDs are represented as base64url. The configured ID attribute must also be available on groups. AD `userAccountControl` supplies disabled status; other directories have unknown status. Only selected safe attributes are requested; password attributes are never imported.

Searches page 500 entries at a time. Direct user DN memberships are imported; nested-group expansion and `memberUid` groups are not supported. Member DNs must match the returned user DN representation (case is ignored). Referrals and AD ranged/truncated memberships abort the snapshot rather than clearing access. Scope very large AD groups separately until ranged retrieval is implemented. All sessions unbind on success and failure. This initial LDAP adapter imports inventory only.

Provider documentation: [LDAP / Active Directory](https://github.com/ldapts/ldapts).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
