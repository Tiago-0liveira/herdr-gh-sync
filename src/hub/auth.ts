import type { Store } from "../store/store.ts";
import type { Role } from "../shared/types.ts";

export interface Identity { name: string; role: Role; owner: string }

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");

/** Hub tokens: one per person or agent machine; only the SHA-256 is stored. */
export class Auth {
  constructor(private store: Store) {}

  /** Returns the plaintext token once. Issuing again for a name replaces its token. */
  issue(name: string, role: Role, owner?: string): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = "hgs_" + Buffer.from(bytes).toString("base64url");
    this.store.putUser({ name, hash: sha256(token), role, owner: owner ?? name });
    return token;
  }

  verify(token: string | null | undefined): Identity | null {
    if (!token) return null;
    return this.store.userByHash(sha256(token));
  }

  revoke(name: string): boolean { return this.store.revokeUser(name); }
}

export const ROLE_RANK: Record<Role, number> = { read: 0, write: 1, admin: 2 };
