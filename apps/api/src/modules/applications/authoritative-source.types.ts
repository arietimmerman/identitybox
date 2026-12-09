export type AuthoritativeSourceConfig = {
  identityType: string;
  accountType?: string;
  ownerIdentityId?: string;
  ownerWorkgroupId?: string;
  displayNamePath: string[];
  emailPath: string[];
  statusPath?: string[];
};
