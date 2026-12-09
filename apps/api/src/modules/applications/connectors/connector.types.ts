export type SourceAccount = {
  /** Transient source lookup keys, never published as account attributes. */
  aliases?: string[];
  accountType?: string;
  externalId: string;
  username: string;
  status: 'active' | 'disabled' | 'unknown';
  attributes: Record<string, unknown>;
};

export type SourceAuthorization = {
  externalId: string;
  name: string;
  kind: string;
  attributes: Record<string, unknown>;
};

/** One bounded emission; never a complete remote directory. */
export type InventoryBatch = {
  accounts: SourceAccount[];
  authorizations: SourceAuthorization[];
  memberships: {
    account: string;
    accountIsAlias?: boolean;
    /** Trusted provider collections may include unsupported principals outside the account scope. */
    skipUnknownAccount?: boolean;
    skipUnknownAuthorization?: boolean;
    inferAccountType?: boolean;
    inferEntitlementType?: boolean;
    accountType?: string;
    authorization: string;
    entitlementType?: string;
  }[];
};

/** Default protocol collections replaced by explicit per-type aggregation requests. */
export type AggregationSelection = {
  skipAccounts?: boolean;
  skipEntitlements?: boolean;
  accounts?: () => AsyncIterable<SourceAccount[]>;
};
