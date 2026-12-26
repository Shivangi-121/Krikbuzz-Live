import { createHmac, timingSafeEqual } from 'crypto';

export type JwtRole = 'USER' | 'ADMIN';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: JwtRole;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

function computeSignature(data: string, secret: string): string {
  return base64UrlEncode(createHmac('sha256', secret).update(data).digest());
}

/**
 * Minimal, dependency-free HS256 JWT signer using Node's built-in crypto.
 */
export function signJwt(
  payload: Omit<AuthTokenPayload, 'iat' | 'exp'>,
  secret: string,
  expiresInSeconds = 60 * 60 * 24
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + expiresInSeconds,
    })
  );
  const signature = computeSignature(`${header}.${body}`, secret);
  return `${header}.${body}.${signature}`;
}

/**
 * Constant-time HS256 JWT verifier. Throws if malformed, tampered, or expired.
 */
export function verifyJwt(token: string, secret: string): AuthTokenPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid JWT format');
  }
  const [header, body, sig] = parts;
  const expected = computeSignature(`${header}.${body}`, secret);

  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error('Invalid JWT signature');
  }

  const parsed = JSON.parse(base64UrlDecode(body)) as AuthTokenPayload;
  const now = Math.floor(Date.now() / 1000);
  if (!parsed.exp || parsed.exp < now) {
    throw new Error('JWT token expired');
  }
  if (!parsed.sub || !parsed.role) {
    throw new Error('Invalid JWT claims');
  }
  return parsed;
}
