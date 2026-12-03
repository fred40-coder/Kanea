import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { alertSettings, meters, tariffs, users } from './schema.ts';

export type DbUser = typeof users.$inferSelect;

export async function getOrCreateUser(uid: string, email: string | null, name: string): Promise<DbUser> {
  try {
    const cleanName = (name || email?.split('@')[0] || 'Kanea Household').trim().slice(0, 80);
    const result = await db
      .insert(users)
      .values({
        uid,
        email: email || null,
        name: cleanName,
        isGuest: false,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          ...(email ? { email } : {}),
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

    return user;
  } catch (error) {
    console.error('Database query failed (getOrCreateUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createGuestUser(): Promise<DbUser> {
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

    return user;
  } catch (error) {
    console.error('Database query failed (createGuestUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserById(id: number): Promise<DbUser | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed (findUserById):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByPhone(phone: string): Promise<DbUser | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed (findUserByPhone):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserProfile(
  id: number,
  patch: { name?: string; phone?: string | null }
): Promise<DbUser | null> {
  try {
    const rows = await db
      .update(users)
      .set(patch)
      .where(eq(users.id, id))
      .returning();
    return rows[0] ?? null;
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
