import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { adminAuth } from '../lib/firebase-admin.ts';
import { store, type AppUser, type UserId } from '../db/store.ts';

export const phoneRe = /^\+?[0-9]{9,15}$/;
export const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normPhone = (p: unknown) => String(p || '').replace(/[\s-]/g, '');

export function publicUser(u: AppUser) {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    name: u.name,
    phone: u.phone,
    is_guest: Boolean(u.isGuest),
    has_password: Boolean(u.hasPassword),
  };
}

export interface AuthRequest extends Request {
  userId?: UserId;
  user?: AppUser;
}

const GUEST_COOKIE = 'kanea_guest_sid';
const USER_COOKIE = 'kanea_user_sid';
const SB_REFRESH_COOKIE = 'kanea_sb_refresh';
const SESSION_DAYS = 90;
const SESSION_MAX_AGE = SESSION_DAYS * 24 * 60 * 60;

function signSessionJwt(id: UserId, typ: 'user' | 'guest'): string {
  return jwt.sign({ id, typ }, process.env.JWT_SECRET as string, { expiresIn: `${SESSION_DAYS}d` });
}

function verifySessionJwt(
  token: string,
  expectedTyp?: 'user' | 'guest'
): { id: UserId; typ: 'user' | 'guest' } | null {
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET as string) as {
      id?: UserId;
      typ?: string;
    };
    if (payload.typ !== 'user' && payload.typ !== 'guest') return null;
    if (expectedTyp && payload.typ !== expectedTyp) return null;
    if (typeof payload.id !== 'number' && (typeof payload.id !== 'string' || !payload.id)) {
      return null;
    }
    return { id: payload.id, typ: payload.typ };
  } catch {
    return null;
  }
}

function parseCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function appendCookie(req: Request, res: Response, name: string, value: string, maxAgeSeconds: number) {
  const isHttps = req.secure || String(req.get('x-forwarded-proto') || '').includes('https');
  const attrs = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${maxAgeSeconds}`, 'HttpOnly'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function setSessionCookie(req: Request, res: Response, name: string, token: string) {
  appendCookie(req, res, name, token, SESSION_MAX_AGE);
}

function clearSessionCookie(req: Request, res: Response, name: string) {
  appendCookie(req, res, name, '', 0);
}

async function resolveBearerToken(token: string): Promise<AppUser | null> {
  if (store.isSupabase()) {
    const sbUser = await store.users.verifySupabaseToken(token);
    if (sbUser) return sbUser;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return await store.users.getOrCreateByFirebase(
      decoded.uid,
      decoded.email || null,
      decoded.name || (decoded.email ? decoded.email.split('@')[0] : 'Kanea Household')
    );
  } catch {
    const parsed = verifySessionJwt(token);
    if (!parsed) return null;
    const u = await store.users.findById(parsed.id);
    if (!u) return null;
    if (parsed.typ === 'guest' && !u.isGuest) return null;
    if (parsed.typ === 'user' && u.isGuest) return null;
    return u;
  }
}

interface ResolvedSession {
  user: AppUser | null;
  viaCookie: boolean;
  token?: string;
  refreshedAccessToken?: string;
  refreshedRefreshToken?: string;
}

async function resolveUserFromRequest(req: Request): Promise<ResolvedSession> {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const user = await resolveBearerToken(token);
      if (user) {
        return { user, viaCookie: false, token };
      }
    }
  }

  const userCookie = parseCookie(req, USER_COOKIE);
  if (userCookie) {
    if (store.isSupabase()) {
      const sbUser = await store.users.verifySupabaseToken(userCookie);
      if (sbUser && !sbUser.isGuest) {
        return { user: sbUser, viaCookie: true, token: userCookie };
      }
    }
    const parsedUser = verifySessionJwt(userCookie, 'user');
    if (parsedUser) {
      const u = await store.users.findById(parsedUser.id);
      if (u && !u.isGuest) {
        return { user: u, viaCookie: true, token: userCookie };
      }
    }
  }

  if (store.isSupabase()) {
    const sbRefresh = parseCookie(req, SB_REFRESH_COOKIE);
    if (sbRefresh) {
      const refreshed = await store.users.refreshSupabaseSession(sbRefresh);
      if (refreshed) {
        return {
          user: refreshed.user,
          viaCookie: true,
          token: refreshed.token,
          refreshedAccessToken: refreshed.token,
          refreshedRefreshToken: refreshed.refreshToken,
        };
      }
    }
  }

  const guestCookie = parseCookie(req, GUEST_COOKIE);
  if (guestCookie) {
    const parsedGuest = verifySessionJwt(guestCookie, 'guest');
    if (parsedGuest) {
      const u = await store.users.findById(parsedGuest.id);
      if (u && u.isGuest) {
        return { user: u, viaCookie: true, token: guestCookie };
      }
    }
  }

  return { user: null, viaCookie: false };
}

function applyRefreshedCookies(req: Request, res: Response, resolved: ResolvedSession) {
  if (resolved.refreshedAccessToken) {
    setSessionCookie(req, res, USER_COOKIE, resolved.refreshedAccessToken);
  }
  if (resolved.refreshedRefreshToken) {
    setSessionCookie(req, res, SB_REFRESH_COOKIE, resolved.refreshedRefreshToken);
  }
}

export async function optionalUserId(req: Request): Promise<UserId | null> {
  const { user } = await resolveUserFromRequest(req);
  return user ? user.id : null;
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const hasCookie = Boolean(
    parseCookie(req, USER_COOKIE) || parseCookie(req, SB_REFRESH_COOKIE) || parseCookie(req, GUEST_COOKIE)
  );

  if (!authHeader.startsWith('Bearer ') && !hasCookie) {
    return res.status(401).json({ error: 'Please sign in' });
  }

  try {
    const resolved = await resolveUserFromRequest(req);
    if (!resolved.user) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
    }

    if (resolved.viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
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

    applyRefreshedCookies(req, res, resolved);
    req.userId = resolved.user.id;
    req.user = resolved.user;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    return res.status(401).json({ error: 'Unauthorized: Could not verify session' });
  }
}

async function tryClaimGuestFromRequest(req: Request, targetUserId: UserId): Promise<boolean> {
  const candidateToken =
    (req.body && typeof req.body.guest_token === 'string' && req.body.guest_token) ||
    parseCookie(req, GUEST_COOKIE);
  if (!candidateToken) return false;

  const parsedGuest = verifySessionJwt(candidateToken, 'guest');
  if (!parsedGuest) return false;

  const guestUser = await store.users.findById(parsedGuest.id);
  if (!guestUser || !guestUser.isGuest || guestUser.id === targetUserId) return false;

  await store.users.transferGuestWorkspace(guestUser.id, targetUserId);
  return true;
}

export const authRouter = express.Router();

authRouter.get('/session', async (req: Request, res: Response) => {
  try {
    const resolved = await resolveUserFromRequest(req);
    if (!resolved.user) {
      if (req.query.optional === '1') {
        return res.json({ user: null, token: null });
      }
      return res.status(401).json({ error: 'No active session' });
    }

    const { user, token } = resolved;
    const sessionToken =
      token || (user.isGuest ? signSessionJwt(user.id, 'guest') : signSessionJwt(user.id, 'user'));

    if (user.isGuest) {
      setSessionCookie(req, res, GUEST_COOKIE, sessionToken);
    } else {
      setSessionCookie(req, res, USER_COOKIE, sessionToken);
      applyRefreshedCookies(req, res, resolved);
      const sbRefresh = parseCookie(req, SB_REFRESH_COOKIE);
      if (sbRefresh && !resolved.refreshedRefreshToken) {
        setSessionCookie(req, res, SB_REFRESH_COOKIE, sbRefresh);
      }
    }

    res.json({ user: publicUser(user), token: sessionToken });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Session lookup failed';
    res.status(500).json({ error: message });
  }
});

authRouter.post('/register', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 80);
    const email = String(b.email || '').trim().toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    const rawPhone = String(b.phone || '').trim();

    if (!name) return res.status(400).json({ error: 'Enter your name or household name' });
    if (!emailRe.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    let phone: string | null = null;
    if (rawPhone) {
      const normalized = normPhone(rawPhone);
      if (!phoneRe.test(normalized)) {
        return res.status(400).json({ error: 'Enter a valid phone number' });
      }
      phone = normalized;
    }

    const result = await store.users.registerWithEmail({ name, email, phone, password });

    if (b.keep_guest_data !== false) {
      await tryClaimGuestFromRequest(req, result.user.id).catch((err) => {
        console.warn('Guest transfer skipped during registration:', err);
      });
    }

    const token = result.supabaseToken || signSessionJwt(result.user.id, 'user');
    setSessionCookie(req, res, USER_COOKIE, token);
    if (result.supabaseRefreshToken) {
      setSessionCookie(req, res, SB_REFRESH_COOKIE, result.supabaseRefreshToken);
    } else {
      clearSessionCookie(req, res, SB_REFRESH_COOKIE);
    }
    clearSessionCookie(req, res, GUEST_COOKIE);

    res.status(201).json({ token, user: publicUser(result.user) });
  } catch (error: unknown) {
    const statusCode = (error as { statusCode?: number }).statusCode || 500;
    const message = error instanceof Error ? error.message : 'Could not create account';
    res.status(statusCode).json({ error: message });
  }
});

authRouter.post('/login', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const email = String(b.email || '').trim().toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';

    if (!emailRe.test(email) || !password) {
      return res.status(400).json({ error: 'Enter your email and password' });
    }

    const result = await store.users.loginWithEmail({ email, password });

    if (b.keep_guest_data === true) {
      await tryClaimGuestFromRequest(req, result.user.id).catch((err) => {
        console.warn('Guest transfer skipped during login:', err);
      });
    }

    const token = result.supabaseToken || signSessionJwt(result.user.id, 'user');
    setSessionCookie(req, res, USER_COOKIE, token);
    if (result.supabaseRefreshToken) {
      setSessionCookie(req, res, SB_REFRESH_COOKIE, result.supabaseRefreshToken);
    } else {
      clearSessionCookie(req, res, SB_REFRESH_COOKIE);
    }
    clearSessionCookie(req, res, GUEST_COOKIE);

    res.json({ token, user: publicUser(result.user) });
  } catch (error: unknown) {
    const statusCode = (error as { statusCode?: number }).statusCode || 500;
    const message = error instanceof Error ? error.message : 'Could not sign in';
    res.status(statusCode).json({ error: message });
  }
});

authRouter.post('/guest', async (req: Request, res: Response) => {
  try {
    const guest = await store.users.createGuestUser();
    const token = signSessionJwt(guest.id, 'guest');
    clearSessionCookie(req, res, USER_COOKIE);
    clearSessionCookie(req, res, SB_REFRESH_COOKIE);
    setSessionCookie(req, res, GUEST_COOKIE, token);
    res.status(201).json({ token, user: publicUser(guest) });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Could not start guest session';
    res.status(500).json({ error: message });
  }
});

authRouter.post('/claim-guest', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user || req.user.isGuest) {
      return res.status(400).json({ error: 'Sign in first to claim guest data' });
    }

    const transferred = await tryClaimGuestFromRequest(req, req.user.id);
    if (transferred) {
      clearSessionCookie(req, res, GUEST_COOKIE);
    }
    res.json({ transferred });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Could not transfer guest workspace';
    res.status(500).json({ error: message });
  }
});

authRouter.post('/logout', (req: Request, res: Response) => {
  clearSessionCookie(req, res, USER_COOKIE);
  clearSessionCookie(req, res, SB_REFRESH_COOKIE);
  clearSessionCookie(req, res, GUEST_COOKIE);
  res.json({ ok: true });
});
