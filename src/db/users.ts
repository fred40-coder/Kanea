import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { alertSettings, meters, tariffs, users } from './schema.ts';
import { httpError, type AppUser } from './types.ts';

export type DbUser = typeof users.$inferSelect;

export function toAppUser(u: DbUser): AppUser {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    name: u.name,
    phone: u.phone,
    isGuest: Boolean(u.isGuest),
    hasPassword: Boolean(u.passwordHash),
    createdAt: u.createdAt,
  };
}

export async function getOrCreateUser(uid: string, email: string | null, name: string): Promise<AppUser> {
  try {
    const cleanEmail = email ? email.trim().toLowerCase() : null;
    const cleanName = (name || cleanEmail?.split('@')[0] || 'Kanea Household').trim().slice(0, 80);
    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        name: cleanName,
        isGuest: false,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          ...(cleanEmail ? { email: cleanEmail } : {}),
          isGuest: false,
        },
      })
      .returning();

    const user = result[0];
    await db
      .insert(alertSettings)
      .values({
        userId: user.id,
        lowDays: 3,
        dueDays: 4,
        channel: 'app',
        enabled: 1,
      })
      .onConflictDoNothing({ target: alertSettings.userId });

    return toAppUser(user);
  } catch (error) {
    console.error('Database query failed (getOrCreateUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createGuestUser(): Promise<AppUser> {
  try {
    const guestUid = `guest_${crypto.randomUUID()}`;
    const result = await db
      .insert(users)
      .values({
        uid: guestUid,
        email: null,
        name: 'Guest Household',
        phone: null,
        isGuest: true,
      })
      .returning();

    const user = result[0];
    await db
      .insert(alertSettings)
      .values({
        userId: user.id,
        lowDays: 3,
        dueDays: 4,
        channel: 'app',
        enabled: 1,
      })
      .onConflictDoNothing({ target: alertSettings.userId });

    return toAppUser(user);
  } catch (error) {
    console.error('Database query failed (createGuestUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserById(id: number): Promise<AppUser | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ? toAppUser(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (findUserById):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByEmail(email: string): Promise<DbUser | null> {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const rows = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${cleanEmail}`)
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed (findUserByEmail):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByPhone(phone: string): Promise<AppUser | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
    return rows[0] ? toAppUser(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (findUserByPhone):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createEmailPasswordUser(input: {
  name: string;
  email: string;
  phone: string | null;
  password: string;
}): Promise<AppUser> {
  const cleanEmail = input.email.trim().toLowerCase();
  const existingEmail = await findUserByEmail(cleanEmail);
  if (existingEmail) {
    throw httpError(409, 'An account with this email already exists');
  }
  if (input.phone) {
    const existingPhone = await findUserByPhone(input.phone);
    if (existingPhone) {
      throw httpError(409, 'That phone number is already registered');
    }
  }

  try {
    const passwordHash = bcrypt.hashSync(input.password, 10);
    const localUid = `local_${crypto.randomUUID()}`;
    const result = await db
      .insert(users)
      .values({
        uid: localUid,
        email: cleanEmail,
        name: input.name,
        phone: input.phone,
        passwordHash,
        isGuest: false,
      })
      .returning();

    const user = result[0];
    await db
      .insert(alertSettings)
      .values({
        userId: user.id,
        lowDays: 3,
        dueDays: 4,
        channel: 'app',
        enabled: 1,
      })
      .onConflictDoNothing({ target: alertSettings.userId });

    return toAppUser(user);
  } catch (error) {
    console.error('Database query failed (createEmailPasswordUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function verifyEmailPasswordUser(input: { email: string; password: string }): Promise<AppUser> {
  const row = await findUserByEmail(input.email);
  if (!row || !row.passwordHash || row.isGuest) {
    throw httpError(401, 'Invalid email or password');
  }
  const ok = bcrypt.compareSync(input.password, row.passwordHash);
  if (!ok) {
    throw httpError(401, 'Invalid email or password');
  }
  return toAppUser(row);
}

export async function updateUserPassword(
  id: number,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  const row = rows[0];
  if (!row || !row.passwordHash || row.isGuest) {
    throw httpError(400, 'Password changes are only available for email/password accounts');
  }
  if (!bcrypt.compareSync(currentPassword, row.passwordHash)) {
    throw httpError(400, 'Current password is incorrect');
  }

  try {
    const nextHash = bcrypt.hashSync(newPassword, 10);
    await db.update(users).set({ passwordHash: nextHash }).where(eq(users.id, id));
  } catch (error) {
    console.error('Database query failed (updateUserPassword):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserProfile(
  id: number,
  patch: { name?: string; phone?: string | null }
): Promise<AppUser | null> {
  try {
    const rows = await db
      .update(users)
      .set(patch)
      .where(eq(users.id, id))
      .returning();
    return rows[0] ? toAppUser(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (updateUserProfile):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function transferGuestWorkspace(fromGuestId: number, toUserId: number): Promise<void> {
  if (fromGuestId === toUserId) return;
  try {
    await db.transaction(async (tx) => {
      await tx.update(meters).set({ userId: toUserId }).where(eq(meters.userId, fromGuestId));

      const guestTariffs = await tx.select().from(tariffs).where(eq(tariffs.userId, fromGuestId));
      if (guestTariffs.length > 0) {
        await tx.delete(tariffs).where(eq(tariffs.userId, toUserId));
        await tx.update(tariffs).set({ userId: toUserId }).where(eq(tariffs.userId, fromGuestId));
      }

      const srcAlerts = await tx
        .select()
        .from(alertSettings)
        .where(eq(alertSettings.userId, fromGuestId))
        .limit(1);
      if (srcAlerts[0]) {
        await tx
          .insert(alertSettings)
          .values({
            userId: toUserId,
            lowDays: srcAlerts[0].lowDays,
            dueDays: srcAlerts[0].dueDays,
            channel: srcAlerts[0].channel,
            enabled: srcAlerts[0].enabled,
          })
          .onConflictDoUpdate({
            target: alertSettings.userId,
            set: {
              lowDays: srcAlerts[0].lowDays,
              dueDays: srcAlerts[0].dueDays,
              channel: srcAlerts[0].channel,
              enabled: srcAlerts[0].enabled,
            },
          });
      }
    });
  } catch (error) {
    console.error('Database query failed (transferGuestWorkspace):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
