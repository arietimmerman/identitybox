export interface Provider {
  id: string;
  tenant_id: string;
  name: string;
  issuer: string;
  client_id: string;
  secret_ciphertext: string | null;
  auth_method: 'client_secret_basic' | 'client_secret_post' | 'none';
  scopes: string;
  enabled: boolean;
  allow_signup: boolean;
  version: number;
}
