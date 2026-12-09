# AWS IAM Identity Center

Enable automatic provisioning in IAM Identity Center, copy its SCIM endpoint and access token, and save them in the application. Rotate the token before it expires. Users and groups must be managed in the configured Identity Center identity store. No AWS access key or IAM signing setup is required.

This connector governs Identity Center directory users and groups, not IAM users/roles, AWS account assignments, permission sets or policies. It uses AWS cursor pagination for both collections and reads each user's groups with a `members.value` filter because AWS intentionally returns empty group member arrays. This costs one paginated group lookup per user and can hit provider throttling; the whole snapshot fails and can be retried, never committed partially.

Create, update, enable, disable, delete and group assign/remove are supported. AWS patch payloads use explicit attribute paths and remove membership values; writes retain the inherited transport/credential boundary and before-send marker. Read-back occurs on the next successful aggregation. Unsupported AWS patch attributes are rejected locally.

[AWS cursor and membership contract](https://docs.aws.amazon.com/singlesignon/latest/developerguide/listgroups.html), [user patches](https://docs.aws.amazon.com/singlesignon/latest/developerguide/patchuser.html), [group patches](https://docs.aws.amazon.com/singlesignon/latest/developerguide/patchgroup.html).

Provider documentation: [AWS IAM Identity Center](https://docs.aws.amazon.com/singlesignon/latest/developerguide/what-is-scim.html).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
