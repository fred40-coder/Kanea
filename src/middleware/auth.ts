import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  createGuestUser,
  findUserById,
  getOrCreateUser,
  transferGuestWorkspace,
  type DbUser,
} from '../db/users.ts';

export const phoneRe = /^\+?[0-9]{9,15}$/;
export const normPhone = (p: unknown) => String(p || '').replace(/[\s-]/g, '');

export function publicUser(u: DbUser) {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    name: u.name,
    phone: u.phone,
    is_guest: Boolean(u.isGuest),
  };
}

export interface AuthRequest extends Request {
  userId?: number;
  user?: DbUser;
}

const GUEST_COOKIE = 'kanea_guest_sid';

function signGuest(id: number) {
  return jwt.sign({ id, typ: 'guest' }, process.env.JWT_SECRET as string, { expiresIn: '30d' });
}

function parseGuestCookie(req: Request): string | null {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === GUEST_COOKIE) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function setGuestCookie(req: Request, res: Response, token: string) {
  const isHttps = req.secure || String(req.get('x-forwarded-proto') || '').includes('https');
  const attrs = [`${GUEST_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'Max-Age=2592000', 'HttpOnly'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearGuestCookie(req: Request, res: Response) {
  const isHttps = req.secure || String(req.get('x-forwarded-proto') || '').includes('https');
  const attrs = [`${GUEST_COOKIE}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function verifyGuestJwt(token: string): number | null {
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET as string) as { id?: number; typ?: string };
    if (payload.typ !== 'guest' || typeof payload.id !== 'number') return null;
    return payload.id;
  } catch {
    return null;
  }
}

async function resolveUserFromRequest(req: Request): Promise<{ user: DbUser | null; viaCookie: boolean }> {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!token) return { user: null, viaCookie: false };

    // Try Firebase ID token first
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const user = await getOrCreateUser(
        decoded.uid,
        decoded.email || null,
        decoded.name || (decoded.email ? decoded.email.split('@')[0] : 'Kanea Household')
      );
      return { user, viaCookie: false };
    } catch {
      // Fallback: check if it is a server-signed guest JWT
      const guestId = verifyGuestJwt(token);
      if (guestId != null) {
        const u = await findUserById(guestId);
        if (u && u.isGuest) return { user: u, viaCookie: false };
      }
      return { user: null, viaCookie: false };
    }
  }

  const cookieToken = parseGuestCookie(req);
  if (cookieToken) {
    const guestId = verifyGuestJwt(cookieToken);
    if (guestId != null) {
      const u = await findUserById(guestId);
      if (u && u.isGuest) return { user: u, viaCookie: true };
    }
  }

  return { user: null, viaCookie: false };
}

export async function optionalUserId(req: Request): Promise<number | null> {
  const { user } = await resolveUserFromRequest(req);
  return user ? user.id : null;
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const hasCookie = Boolean(parseGuestCookie(req));

  if (!authHeader.startsWith('Bearer ') && !hasCookie) {
    return res.status(401).json({ error: 'Please sign in' });
  }

  try {
    const { user, viaCookie } = await resolveUserFromRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
    }

    if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.get('origin');
      const host = req.get('x-forwarded-host') || req.get('host');
      const hasCustomHeader = Boolean(req.get('x-requested-with'));
      let originOk = false;
      if (origin && host) {
        try {
          originOk = new URL(origin).host === host;
        } catch {
          originOk = false;
        }
      }
      if (!originOk && !hasCustomHeader) {
        return res.status(403).json({ error: 'Request origin check failed' });
      }
    }

    req.userId = user.id;
    req.user = user;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    return res.status(401).json({ error: 'Unauthorized: Could not verify session' });
  }
}

export const authRouter = express.Router();

authRouter.get('/session', async (req: Request, res: Response) => {
  try {
    const { user } = await resolveUserFromRequest(req);
    if (!user) return res.status(401).json({ error: 'No active session' });
    const guestToken = user.isGuest ? signGuest(user.id) : undefined;
    if (user.isGuest && guestToken) {
      setGuestCookie(req, res, guestToken);
    }
    res.json({ user: publicUser(user), ...(guestToken ? { token: guestToken } : {}) });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Session lookup failed';
    res.status(500).json({ error: message });
  }
});

authRouter.post('/guest', async (req: Request, res: Response) => {
  try {
    const guest = await createGuestUser();
    const token = signGuest(guest.id);
    setGuestCookie(req, res, token);
    res.status(201).json({ token, user: publicUser(guest) });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Could not start guest session';
    res.status(500).json({ error: message });
  }
});

authRouter.post('/claim-guest', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user || req.user.isGuest) {
      return res.status(400).json({ error: 'Sign in with Google first to claim guest data' });
    }
    const candidateToken =
      (req.body && typeof req.body.guest_token === 'string' && req.body.guest_token) ||
      parseGuestCookie(req);

    if (!candidateToken) {
      return res.json({ transferred: false });
    }

    const guestId = verifyGuestJwt(candidateToken);
    if (guestId == null) {
      return res.json({ transferred: false });
    }

    const guestUser = await findUserById(guestId);
    if (!guestUser || !guestUser.isGuest || guestUser.id === req.user.id) {
      return res.json({ transferred: false });
    }

    await transferGuestWorkspace(guestUser.id, req.user.id);
    clearGuestCookie(req, res);
    res.json({ transferred: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Could not transfer guest workspace';
    res.status(500).json({ error: message });
  }
});

authRouter.post('/logout', (req: Request, res: Response) => {
  clearGuestCookie(req, res);
  res.json({ ok: true });
});
