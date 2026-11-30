import type { Store } from "../store/store.ts";
import type { Role } from "../shared/types.ts";
import { ValidationError } from "../shared/errors.ts";

/** Hub comments @-mention on GitHub, so a person's hub name (or a machine token's owner) must be a GitHub login with repo access. */
export function checkIdentity(name: string, owner: string | undefined, assignable: string[]) {
  const login = owner ?? name;
  if (!assignable.length) throw new ValidationError("the hub has no GitHub user list yet: run `herdr-gh-sync init` first", { field: owner ? "owner" : "name" });
  if (!assignable.includes(login))
    throw new ValidationError(`${login} is not a GitHub login with access to the repo`, { field: owner ? "owner" : "name", allowed: assignable });
}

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

  /** Makes `name` hold exactly this token (stores its SHA-256) with `role`; returns whether anything changed. The registry token's user. */
  ensure(name: string, token: string, role: Role): boolean {
    const cur = this.verify(token);
    if (cur && cur.name === name && cur.role === role && cur.owner === name) return false;
    const hash = sha256(token);
    // users.hash is UNIQUE: a row of another name (live or revoked) holding this token gives it up first.
    this.store.db.transaction(() => {
      this.store.db.query("DELETE FROM users WHERE hash = ? AND name <> ?").run(hash, name);
      this.store.putUser({ name, hash, role, owner: name });
    })();
    return true;
  }

  verify(token: string | null | undefined): Identity | null {
    if (!token) return null;
    return this.store.userByHash(sha256(token));
  }

  revoke(name: string): boolean { return this.store.revokeUser(name); }
}

export const ROLE_RANK: Record<Role, number> = { read: 0, write: 1, admin: 2 };
