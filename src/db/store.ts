import { isSupabaseConfigured } from '../lib/supabase.ts';
import { repo } from './repository.ts';
import { supabaseRepo } from './supabase-repo.ts';
import type {
  AppAlertSettings,
  AppMeter,
  AppNotification,
  AppPurchase,
  AppReading,
  AppUser,
  AuthResult,
  DbPurchaseRecord,
  PurchaseWithMeter,
  SmsAlertRow,
  TariffBandView,
  UserId,
} from './types.ts';
import {
  createEmailPasswordUser,
  createGuestUser,
  findUserById,
  findUserByPhone,
  getOrCreateUser,
  transferGuestWorkspace,
  updateUserPassword,
  updateUserProfile,
  verifyEmailPasswordUser,
} from './users.ts';

export type {
  AppAlertSettings,
  AppMeter,
  AppNotification,
  AppPurchase,
  AppReading,
  AppUser,
  AuthResult,
  DbPurchaseRecord,
  PurchaseWithMeter,
  SmsAlertRow,
  TariffBandView,
  UserId,
} from './types.ts';

export const store = {
  isSupabase: () => isSupabaseConfigured(),

  users: {
    async findById(id: UserId): Promise<AppUser | null> {
      return isSupabaseConfigured()
        ? supabaseRepo.users.findById(id)
        : findUserById(Number(id));
    },

    async findByPhone(phone: string): Promise<AppUser | null> {
      return isSupabaseConfigured()
        ? supabaseRepo.users.findByPhone(phone)
        : findUserByPhone(phone);
    },

    async verifySupabaseToken(token: string): Promise<AppUser | null> {
      if (!isSupabaseConfigured()) return null;
      return supabaseRepo.users.verifyAccessToken(token);
    },

    async refreshSupabaseSession(
      refreshToken: string
    ): Promise<{ user: AppUser; token: string; refreshToken: string } | null> {
      if (!isSupabaseConfigured()) return null;
      return supabaseRepo.users.refreshSession(refreshToken);
    },

    async getOrCreateByFirebase(uid: string, email: string | null, name: string): Promise<AppUser> {
      return isSupabaseConfigured()
        ? supabaseRepo.users.getOrCreateByFirebase(uid, email, name)
        : getOrCreateUser(uid, email, name);
    },

    async createGuestUser(): Promise<AppUser> {
      return isSupabaseConfigured()
        ? supabaseRepo.users.createGuestUser()
        : createGuestUser();
    },

    async registerWithEmail(input: {
      name: string;
      email: string;
      phone: string | null;
      password: string;
    }): Promise<AuthResult> {
      if (isSupabaseConfigured()) {
        return supabaseRepo.users.registerWithEmail(input);
      }
      const user = await createEmailPasswordUser(input);
      return { user };
    },

    async loginWithEmail(input: { email: string; password: string }): Promise<AuthResult> {
      if (isSupabaseConfigured()) {
        return supabaseRepo.users.loginWithEmail(input);
      }
      const user = await verifyEmailPasswordUser(input);
      return { user };
    },

    async updateProfile(id: UserId, patch: { name?: string; phone?: string | null }): Promise<AppUser | null> {
      return isSupabaseConfigured()
        ? supabaseRepo.users.updateProfile(id, patch)
        : updateUserProfile(Number(id), patch);
    },

    async updatePassword(id: UserId, currentPassword: string, newPassword: string): Promise<void> {
      return isSupabaseConfigured()
        ? supabaseRepo.users.updatePassword(id, currentPassword, newPassword)
        : updateUserPassword(Number(id), currentPassword, newPassword);
    },

    async transferGuestWorkspace(fromGuestId: UserId, toUserId: UserId): Promise<void> {
      return isSupabaseConfigured()
        ? supabaseRepo.users.transferGuestWorkspace(fromGuestId, toUserId)
        : transferGuestWorkspace(Number(fromGuestId), Number(toUserId));
    },
  },

  meters: {
    async listByUser(userId: UserId): Promise<AppMeter[]> {
      return isSupabaseConfigured()
        ? supabaseRepo.meters.listByUser(userId)
        : repo.meters.listByUser(Number(userId));
    },

    async countByUser(userId: UserId): Promise<number> {
      return isSupabaseConfigured()
        ? supabaseRepo.meters.countByUser(userId)
        : repo.meters.countByUser(Number(userId));
    },

    async findOwned(id: number, userId: UserId): Promise<AppMeter | null> {
      return isSupabaseConfigured()
        ? supabaseRepo.meters.findOwned(id, userId)
        : repo.meters.findOwned(id, Number(userId));
    },

    async create(data: {
      userId: UserId;
      type: string;
      name: string;
      meterNo: string | null;
      balance: number;
      balanceAt: Date;
      dailyUse: number;
      monthlyUse: number;
      usedThisMonth: number;
      dueDay: number;
    }): Promise<AppMeter> {
      if (isSupabaseConfigured()) {
        return supabaseRepo.meters.create(data);
      }
      return repo.meters.create({
        ...data,
        userId: Number(data.userId),
      });
    },

    async update(
      id: number,
      patch: {
        name?: string;
        meterNo?: string | null;
        balance?: number;
        balanceAt?: Date;
        dailyUse?: number;
        monthlyUse?: number;
        usedThisMonth?: number;
        dueDay?: number;
        lastAlertAt?: Date | null;
      }
    ): Promise<AppMeter | null> {
      return isSupabaseConfigured()
        ? supabaseRepo.meters.update(id, patch)
        : repo.meters.update(id, patch);
    },

    async deleteOwned(id: number, userId: UserId): Promise<boolean> {
      return isSupabaseConfigured()
        ? supabaseRepo.meters.deleteOwned(id, userId)
        : repo.meters.deleteOwned(id, Number(userId));
    },

    async listForSmsAlerts(): Promise<SmsAlertRow[]> {
      return isSupabaseConfigured()
        ? supabaseRepo.meters.listForSmsAlerts()
        : repo.meters.listForSmsAlerts();
    },
  },

  readings: {
    async listByMeter(meterId: number, limit = 30): Promise<AppReading[]> {
      return isSupabaseConfigured()
        ? supabaseRepo.readings.listByMeter(meterId, limit)
        : repo.readings.listByMeter(meterId, limit);
    },

    async create(data: { meterId: number; value: number; note: string | null; createdAt?: Date }): Promise<AppReading> {
      return isSupabaseConfigured()
        ? supabaseRepo.readings.create(data)
        : repo.readings.create(data);
    },
  },

  purchases: {
    async findOwned(purchaseId: number, userId: UserId): Promise<DbPurchaseRecord | null> {
      return isSupabaseConfigured()
        ? supabaseRepo.purchases.findOwned(purchaseId, userId)
        : repo.purchases.findOwned(purchaseId, Number(userId));
    },

    async listByMeter(meterId: number, limit = 100): Promise<AppPurchase[]> {
      return isSupabaseConfigured()
        ? supabaseRepo.purchases.listByMeter(meterId, limit)
        : repo.purchases.listByMeter(meterId, limit);
    },

    async listByUser(userId: UserId): Promise<PurchaseWithMeter[]> {
      return isSupabaseConfigured()
        ? supabaseRepo.purchases.listByUser(userId)
        : repo.purchases.listByUser(Number(userId));
    },

    async create(data: {
      meterId: number;
      amountGhs: number;
      units: number;
      note: string | null;
      createdAt?: Date;
    }): Promise<AppPurchase> {
      return isSupabaseConfigured()
        ? supabaseRepo.purchases.create(data)
        : repo.purchases.create(data);
    },

    async update(
      id: number,
      patch: { amountGhs?: number; units?: number; note?: string | null; createdAt?: Date }
    ): Promise<AppPurchase | null> {
      return isSupabaseConfigured()
        ? supabaseRepo.purchases.update(id, patch)
        : repo.purchases.update(id, patch);
    },

    async deleteOwned(purchaseId: number, userId: UserId): Promise<boolean> {
      return isSupabaseConfigured()
        ? supabaseRepo.purchases.deleteOwned(purchaseId, userId)
        : repo.purchases.deleteOwned(purchaseId, Number(userId));
    },
  },

  tariffs: {
    async listByType(type: string, userId: UserId | null = null): Promise<TariffBandView[]> {
      return isSupabaseConfigured()
        ? supabaseRepo.tariffs.listByType(type, userId)
        : repo.tariffs.listByType(type, userId == null ? null : Number(userId));
    },

    async replaceType(
      type: string,
      list: Array<{ band_from: number; band_to: number | null; rate_ghs: number; note: string | null }>,
      userId: UserId | null = null
    ): Promise<void> {
      return isSupabaseConfigured()
        ? supabaseRepo.tariffs.replaceType(type, list, userId)
        : repo.tariffs.replaceType(type, list, userId == null ? null : Number(userId));
    },

    async resetUserTariffs(userId: UserId): Promise<void> {
      return isSupabaseConfigured()
        ? supabaseRepo.tariffs.resetUserTariffs(userId)
        : repo.tariffs.resetUserTariffs(Number(userId));
    },
  },

  alerts: {
    async getByUser(userId: UserId): Promise<AppAlertSettings> {
      return isSupabaseConfigured()
        ? supabaseRepo.alerts.getByUser(userId)
        : repo.alerts.getByUser(Number(userId));
    },

    async updateByUser(
      userId: UserId,
      data: { low_days: number; due_days: number; channel: string; enabled: number }
    ): Promise<AppAlertSettings> {
      return isSupabaseConfigured()
        ? supabaseRepo.alerts.updateByUser(userId, data)
        : repo.alerts.updateByUser(Number(userId), data);
    },
  },

  notifications: {
    async listByUser(userId: UserId, limit = 25): Promise<AppNotification[]> {
      return isSupabaseConfigured()
        ? supabaseRepo.notifications.listByUser(userId, limit)
        : repo.notifications.listByUser(Number(userId), limit);
    },

    async create(data: {
      user_id: UserId;
      channel: string;
      message: string;
      status?: string;
    }): Promise<AppNotification> {
      if (isSupabaseConfigured()) {
        return supabaseRepo.notifications.create(data);
      }
      return repo.notifications.create({
        ...data,
        user_id: Number(data.user_id),
      });
    },

    async markAllRead(userId: UserId): Promise<void> {
      return isSupabaseConfigured()
        ? supabaseRepo.notifications.markAllRead(userId)
        : repo.notifications.markAllRead(Number(userId));
    },
  },
};
