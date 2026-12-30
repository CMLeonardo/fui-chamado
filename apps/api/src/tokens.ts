/**
 * Token: "<personId>.<versão>.<expiração unix ou 0>.<assinatura>". O propósito entra na assinatura,
 * então um link de um tipo não serve para outro. O de unsubscribe é separado porque aparece em logs de URL.
 */
export type Purpose = "confirm" | "manage" | "unsubscribe";
export interface TokenClaims {
  personId: string;
  version: number;
}

const encoder = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keys.set(secret, key);
  }
  return key;
}

export async function hmac(secret: string, data: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(signature))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** crypto.subtle.verify compara em tempo constante. */
async function verifyHmac(secret: string, data: string, signature: string): Promise<boolean> {
  if (!/^[\w-]{43}$/.test(signature)) return false;
  const bytes = Uint8Array.from(atob(signature.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  return crypto.subtle.verify("HMAC", await hmacKey(secret), bytes, encoder.encode(data));
}

export async function sameSecret(expected: string, received: string): Promise<boolean> {
  return verifyHmac(expected, received, await hmac(expected, expected));
}

export async function createToken(secret: string, purpose: Purpose, claims: TokenClaims, expiresAt = 0): Promise<string> {
  const payload = `${claims.personId}.${claims.version}.${expiresAt}`;
  return `${payload}.${await hmac(secret, `${purpose}:${payload}`)}`;
}

/** Confere assinatura e validade. A versão ainda precisa ser comparada com a da pessoa no banco. */
export async function verifyToken(secret: string, purpose: Purpose, token: string, now: Date): Promise<TokenClaims | null> {
  const match = /^([0-9a-f-]{36})\.(\d{1,9})\.(\d{1,12})\.([\w-]{43})$/.exec(token);
  if (!match) return null;
  const [, personId, version, expiresAt, signature] = match as unknown as [string, string, string, string, string];
  if (!(await verifyHmac(secret, `${purpose}:${personId}.${version}.${expiresAt}`, signature))) return null;
  if (expiresAt !== "0" && Number(expiresAt) * 1000 <= now.getTime()) return null;
  return { personId, version: Number(version) };
}
