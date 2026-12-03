import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from './index.ts';
import {
  alertSettings,
  meters,
  notifications,
  purchases,
  readings,
  tariffs,
  users,
} from './schema.ts';

export type DbMeter = typeof meters.$inferSelect;
export type DbReading = typeof readings.$inferSelect;
export type DbPurchase = typeof purchases.$inferSelect;
export type DbNotification = typeof notifications.$inferSelect;

export interface TariffBandView {
  band_from: number;
  band_to: number | null;
  rate_ghs: number;
  note: string | null;
  is_custom: boolean;
}

export interface PurchaseWithMeter {
  id: number;
  meter_id: number;
  amount_ghs: number;
  units: number;
  note: string | null;
  created_at: string;
  meter_name: string;
  meter_type: string;
  meter_no: string | null;
}

function wrapErr(context: string, error: unknown): never {
  console.error(`Database query failed (${context}):`, error);
  throw new Error('Database query failed. Please try again later.', { cause: error });
}

export const repo = {
  meters: {
    async listByUser(userId: number): Promise<DbMeter[]> {
      try {
        return await db
          .select()
          .from(meters)
          .where(eq(meters.userId, userId))
          .orderBy(asc(meters.id));
      } catch (error) {
        wrapErr('meters.listByUser', error);
      }
    },

    async countByUser(userId: number): Promise<number> {
      try {
        const rows = await db
          .select({ id: meters.id })
          .from(meters)
          .where(eq(meters.userId, userId));
        return rows.length;
      } catch (error) {
        wrapErr('meters.countByUser', error);
      }
    },

    async findOwned(id: number, userId: number): Promise<DbMeter | null> {
      try {
        const rows = await db
          .select()
          .from(meters)
          .where(and(eq(meters.id, id), eq(meters.userId, userId)))
          .limit(1);
        return rows[0] ?? null;
      } catch (error) {
        wrapErr('meters.findOwned', error);
      }
    },

    async create(data: {
      userId: number;
      type: string;
      name: string;
      meterNo: string | null;
      balance: number;
      balanceAt: Date;
      dailyUse: number;
      monthlyUse: number;
      usedThisMonth: number;
      dueDay: number;
    }): Promise<DbMeter> {
      try {
        const rows = await db.insert(meters).values(data).returning();
        return rows[0];
      } catch (error) {
        wrapErr('meters.create', error);
      }
    },

    async update(id: number, patch: Partial<typeof meters.$inferInsert>): Promise<DbMeter | null> {
      try {
        const rows = await db
          .update(meters)
          .set(patch)
          .where(eq(meters.id, id))
          .returning();
        return rows[0] ?? null;
      } catch (error) {
        wrapErr('meters.update', error);
      }
    },

    async deleteOwned(id: number, userId: number): Promise<boolean> {
      try {
        const rows = await db
          .delete(meters)
          .where(and(eq(meters.id, id), eq(meters.userId, userId)))
          .returning({ id: meters.id });
        return rows.length > 0;
      } catch (error) {
        wrapErr('meters.deleteOwned', error);
      }
    },

    async listForSmsAlerts() {
      try {
        return await db
          .select({
            meter: meters,
            phone: users.phone,
            lowDays: alertSettings.lowDays,
            dueDays: alertSettings.dueDays,
          })
          .from(meters)
          .innerJoin(users, eq(meters.userId, users.id))
          .innerJoin(alertSettings, eq(meters.userId, alertSettings.userId))
          .where(
            and(
              eq(users.isGuest, false),
              eq(alertSettings.enabled, 1),
              eq(alertSettings.channel, 'sms')
            )
          );
      } catch (error) {
        wrapErr('meters.listForSmsAlerts', error);
      }
    },
  },

  readings: {
    async listByMeter(meterId: number, limit = 30) {
      try {
        const rows = await db
          .select()
          .from(readings)
          .where(eq(readings.meterId, meterId))
          .orderBy(desc(readings.createdAt), desc(readings.id))
          .limit(limit);
        return rows.map((r) => ({
          id: r.id,
          meter_id: r.meterId,
          value: r.value,
          note: r.note,
          created_at: r.createdAt.toISOString(),
        }));
      } catch (error) {
        wrapErr('readings.listByMeter', error);
      }
    },

    async create(data: { meterId: number; value: number; note: string | null; createdAt?: Date }) {
      try {
        const rows = await db
          .insert(readings)
          .values({
            meterId: data.meterId,
            value: data.value,
            note: data.note,
            ...(data.createdAt ? { createdAt: data.createdAt } : {}),
          })
          .returning();
        const r = rows[0];
        return {
          id: r.id,
          meter_id: r.meterId,
          value: r.value,
          note: r.note,
          created_at: r.createdAt.toISOString(),
        };
      } catch (error) {
        wrapErr('readings.create', error);
      }
    },
  },

  purchases: {
    async findOwned(purchaseId: number, userId: number): Promise<DbPurchase | null> {
      try {
        const rows = await db
          .select({ purchase: purchases })
          .from(purchases)
          .innerJoin(meters, eq(purchases.meterId, meters.id))
          .where(and(eq(purchases.id, purchaseId), eq(meters.userId, userId)))
          .limit(1);
        return rows[0]?.purchase ?? null;
      } catch (error) {
        wrapErr('purchases.findOwned', error);
      }
    },

    async listByMeter(meterId: number, limit = 100) {
      try {
        const rows = await db
          .select()
          .from(purchases)
          .where(eq(purchases.meterId, meterId))
          .orderBy(desc(purchases.createdAt), desc(purchases.id))
          .limit(limit);
        return rows.map((p) => ({
          id: p.id,
          meter_id: p.meterId,
          amount_ghs: p.amountGhs,
          units: p.units,
          note: p.note,
          created_at: p.createdAt.toISOString(),
        }));
      } catch (error) {
        wrapErr('purchases.listByMeter', error);
      }
    },

    async listByUser(userId: number): Promise<PurchaseWithMeter[]> {
      try {
        const rows = await db
          .select({
            purchase: purchases,
            meterName: meters.name,
            meterType: meters.type,
            meterNo: meters.meterNo,
          })
          .from(purchases)
          .innerJoin(meters, eq(purchases.meterId, meters.id))
          .where(eq(meters.userId, userId))
          .orderBy(desc(purchases.createdAt), desc(purchases.id));

        return rows.map((r) => ({
          id: r.purchase.id,
          meter_id: r.purchase.meterId,
          amount_ghs: r.purchase.amountGhs,
          units: r.purchase.units,
          note: r.purchase.note,
          created_at: r.purchase.createdAt.toISOString(),
          meter_name: r.meterName,
          meter_type: r.meterType,
          meter_no: r.meterNo,
        }));
      } catch (error) {
        wrapErr('purchases.listByUser', error);
      }
    },

    async create(data: {
      meterId: number;
      amountGhs: number;
      units: number;
      note: string | null;
      createdAt?: Date;
    }) {
      try {
        const rows = await db
          .insert(purchases)
          .values({
            meterId: data.meterId,
            amountGhs: data.amountGhs,
            units: data.units,
            note: data.note ? data.note.trim().slice(0, 100) : null,
            ...(data.createdAt ? { createdAt: data.createdAt } : {}),
          })
          .returning();
        const p = rows[0];
        return {
          id: p.id,
          meter_id: p.meterId,
          amount_ghs: p.amountGhs,
          units: p.units,
          note: p.note,
          created_at: p.createdAt.toISOString(),
        };
      } catch (error) {
        wrapErr('purchases.create', error);
      }
    },

    async update(id: number, patch: Partial<typeof purchases.$inferInsert>) {
      try {
        const rows = await db
          .update(purchases)
          .set(patch)
          .where(eq(purchases.id, id))
          .returning();
        const p = rows[0];
        if (!p) return null;
        return {
          id: p.id,
          meter_id: p.meterId,
          amount_ghs: p.amountGhs,
          units: p.units,
          note: p.note,
          created_at: p.createdAt.toISOString(),
        };
      } catch (error) {
        wrapErr('purchases.update', error);
      }
    },

    async deleteOwned(purchaseId: number, userId: number): Promise<boolean> {
      try {
        const ownedMeters = await db
          .select({ id: meters.id })
          .from(meters)
          .where(eq(meters.userId, userId));
        const meterIds = ownedMeters.map((m) => m.id);
        if (!meterIds.length) return false;
        const rows = await db
          .delete(purchases)
          .where(and(eq(purchases.id, purchaseId), inArray(purchases.meterId, meterIds)))
          .returning({ id: purchases.id });
        return rows.length > 0;
      } catch (error) {
        wrapErr('purchases.deleteOwned', error);
      }
    },
  },

  tariffs: {
    async listByType(type: string, userId: number | null = null): Promise<TariffBandView[]> {
      try {
        if (userId != null) {
          const custom = await db
            .select()
            .from(tariffs)
            .where(and(eq(tariffs.userId, userId), eq(tariffs.type, type)))
            .orderBy(asc(tariffs.bandFrom));
          if (custom.length > 0) {
            return custom.map((t) => ({
              band_from: t.bandFrom,
              band_to: t.bandTo,
              rate_ghs: t.rateGhs,
              note: t.note,
              is_custom: true,
            }));
          }
        }
        const defaults = await db
          .select()
          .from(tariffs)
          .where(and(isNull(tariffs.userId), eq(tariffs.type, type)))
          .orderBy(asc(tariffs.bandFrom));
        return defaults.map((t) => ({
          band_from: t.bandFrom,
          band_to: t.bandTo,
          rate_ghs: t.rateGhs,
          note: t.note,
          is_custom: false,
        }));
      } catch (error) {
        wrapErr('tariffs.listByType', error);
      }
    },

    async replaceType(
      type: string,
      list: Array<{ band_from: number; band_to: number | null; rate_ghs: number; note: string | null }>,
      userId: number | null = null
    ): Promise<void> {
      try {
        await db.transaction(async (tx) => {
          if (userId == null) {
            await tx.delete(tariffs).where(and(eq(tariffs.type, type), isNull(tariffs.userId)));
          } else {
            await tx.delete(tariffs).where(and(eq(tariffs.type, type), eq(tariffs.userId, userId)));
          }
          if (list.length > 0) {
            await tx.insert(tariffs).values(
              list.map((b) => ({
                userId,
                type,
                bandFrom: Number(b.band_from),
                bandTo: b.band_to == null ? null : Number(b.band_to),
                rateGhs: Number(b.rate_ghs),
                note: b.note || null,
              }))
            );
          }
        });
      } catch (error) {
        wrapErr('tariffs.replaceType', error);
      }
    },

    async resetUserTariffs(userId: number): Promise<void> {
      try {
        await db.delete(tariffs).where(eq(tariffs.userId, userId));
      } catch (error) {
        wrapErr('tariffs.resetUserTariffs', error);
      }
    },
  },

  alerts: {
    async getByUser(userId: number) {
      try {
        const rows = await db
          .select()
          .from(alertSettings)
          .where(eq(alertSettings.userId, userId))
          .limit(1);
        const a = rows[0];
        return a
          ? { low_days: a.lowDays, due_days: a.dueDays, channel: a.channel, enabled: a.enabled }
          : { low_days: 3, due_days: 4, channel: 'app', enabled: 1 };
      } catch (error) {
        wrapErr('alerts.getByUser', error);
      }
    },

    async updateByUser(
      userId: number,
      data: { low_days: number; due_days: number; channel: string; enabled: number }
    ) {
      try {
        const rows = await db
          .insert(alertSettings)
          .values({
            userId,
            lowDays: data.low_days,
            dueDays: data.due_days,
            channel: data.channel,
            enabled: data.enabled,
          })
          .onConflictDoUpdate({
            target: alertSettings.userId,
            set: {
              lowDays: data.low_days,
              dueDays: data.due_days,
              channel: data.channel,
              enabled: data.enabled,
            },
          })
          .returning();
        const a = rows[0];
        return { low_days: a.lowDays, due_days: a.dueDays, channel: a.channel, enabled: a.enabled };
      } catch (error) {
        wrapErr('alerts.updateByUser', error);
      }
    },
  },

  notifications: {
    async listByUser(userId: number, limit = 25) {
      try {
        const rows = await db
          .select()
          .from(notifications)
          .where(eq(notifications.userId, userId))
          .orderBy(desc(notifications.createdAt), desc(notifications.id))
          .limit(limit);
        return rows.map((n) => ({
          id: n.id,
          user_id: n.userId,
          channel: n.channel,
          message: n.message,
          status: n.status,
          read: n.read,
          created_at: n.createdAt.toISOString(),
        }));
      } catch (error) {
        wrapErr('notifications.listByUser', error);
      }
    },

    async create(data: { user_id: number; channel: string; message: string; status?: string }) {
      try {
        const rows = await db
          .insert(notifications)
          .values({
            userId: data.user_id,
            channel: data.channel,
            message: data.message,
            status: data.status || 'logged',
            read: false,
          })
          .returning();
        const n = rows[0];
        return {
          id: n.id,
          user_id: n.userId,
          channel: n.channel,
          message: n.message,
          status: n.status,
          read: n.read,
          created_at: n.createdAt.toISOString(),
        };
      } catch (error) {
        wrapErr('notifications.create', error);
      }
    },

    async markAllRead(userId: number): Promise<void> {
      try {
        await db.update(notifications).set({ read: true }).where(eq(notifications.userId, userId));
      } catch (error) {
        wrapErr('notifications.markAllRead', error);
      }
    },
  },
};
