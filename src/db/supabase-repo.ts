import crypto from 'node:crypto';
import { createSupabaseAnonClient, getSupabaseAdmin } from '../lib/supabase.ts';
import {
  httpError,
  type AppAlertSettings,
  type AppMeter,
  type AppNotification,
  type AppPurchase,
  type AppReading,
  type AppUser,
  type AuthResult,
  type DbPurchaseRecord,
  type PurchaseWithMeter,
  type SmsAlertRow,
  type TariffBandView,
  type UserId,
} from './types.ts';

interface SbProfileRow {
  id: string;
  email: string | null;
  name: string;
  phone: string | null;
  firebase_uid: string | null;
  is_guest: boolean;
  created_at: string;
}

interface SbMeterRow {
  id: number;
  user_id: string;
  type: string;
  name: string;
  meter_no: string | null;
  balance: number;
  balance_at: string;
  daily_use: number;
  monthly_use: number;
  used_this_month: number;
  due_day: number;
  last_alert_at: string | null;
  created_at: string;
}

interface SbReadingRow {
  id: number;
  meter_id: number;
  value: number;
  note: string | null;
  created_at: string;
}

interface SbPurchaseRow {
  id: number;
  meter_id: number;
  amount_ghs: number;
  units: number;
  note: string | null;
  created_at: string;
}

interface SbTariffRow {
  id: number;
  user_id: string | null;
  type: string;
  band_from: number;
  band_to: number | null;
  rate_ghs: number;
  note: string | null;
}

interface SbAlertRow {
  user_id: string;
  low_days: number;
  due_days: number;
  channel: string;
  enabled: number;
}

interface SbNotificationRow {
  id: number;
  user_id: string;
  channel: string;
  message: string;
  status: string;
  read: boolean;
  created_at: string;
}

function wrapSbErr(context: string, error: unknown): never {
  console.error(`Supabase query failed (${context}):`, error);
  throw new Error('Database query failed. Please try again later.', { cause: error });
}

function mapProfile(row: SbProfileRow): AppUser {
  return {
    id: row.id,
    uid: row.firebase_uid || row.id,
    email: row.is_guest ? null : row.email,
    name: row.name,
    phone: row.phone,
    isGuest: Boolean(row.is_guest),
    hasPassword: !row.is_guest && !row.firebase_uid,
    createdAt: new Date(row.created_at),
  };
}

function mapMeter(row: SbMeterRow): AppMeter {
  return {
    id: Number(row.id),
    userId: row.user_id,
    type: row.type,
    name: row.name,
    meterNo: row.meter_no,
    balance: Number(row.balance),
    balanceAt: new Date(row.balance_at),
    dailyUse: Number(row.daily_use),
    monthlyUse: Number(row.monthly_use),
    usedThisMonth: Number(row.used_this_month),
    dueDay: Number(row.due_day),
    lastAlertAt: row.last_alert_at ? new Date(row.last_alert_at) : null,
    createdAt: new Date(row.created_at),
  };
}

async function ensureDefaultAlertSettings(userId: string) {
  const sb = getSupabaseAdmin();
  await sb
    .from('alert_settings')
    .upsert({ user_id: userId, low_days: 3, due_days: 4, channel: 'app', enabled: 1 }, { onConflict: 'user_id', ignoreDuplicates: true });
}

async function ensureDefaultGlobalTariffsIfEmpty() {
  const sb = getSupabaseAdmin();
  const { data } = await sb.from('tariffs').select('id').is('user_id', null).limit(1);
  if (data && data.length > 0) return;

  await sb.from('tariffs').insert([
    { user_id: null, type: 'electricity', band_from: 0, band_to: null, rate_ghs: 2.04, note: 'PURC residential benchmark per kWh' },
    { user_id: null, type: 'water', band_from: 0, band_to: 5, rate_ghs: 5.99, note: 'First 5 m³ residential lifeline band' },
    { user_id: null, type: 'water', band_from: 5, band_to: null, rate_ghs: 10.92, note: 'Above 5 m³ residential band' },
  ]);
}

export const supabaseRepo = {
  users: {
    async findById(id: UserId): Promise<AppUser | null> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('profiles')
        .select('*')
        .eq('id', String(id))
        .maybeSingle();
      if (error) wrapSbErr('users.findById', error);
      return data ? mapProfile(data as SbProfileRow) : null;
    },

    async findByEmail(email: string): Promise<AppUser | null> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('profiles')
        .select('*')
        .eq('email', email.trim().toLowerCase())
        .maybeSingle();
      if (error) wrapSbErr('users.findByEmail', error);
      return data ? mapProfile(data as SbProfileRow) : null;
    },

    async findByPhone(phone: string): Promise<AppUser | null> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('profiles')
        .select('*')
        .eq('phone', phone)
        .maybeSingle();
      if (error) wrapSbErr('users.findByPhone', error);
      return data ? mapProfile(data as SbProfileRow) : null;
    },

    async verifyAccessToken(token: string): Promise<AppUser | null> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data?.user) return null;

      const authUser = data.user;
      const existing = await this.findById(authUser.id);
      if (existing) return existing;

      const isGuest = Boolean(authUser.user_metadata?.is_guest);
      const name = String(
        authUser.user_metadata?.name ||
          (authUser.email && !isGuest ? authUser.email.split('@')[0] : '') ||
          (isGuest ? 'Guest Household' : 'Kanea Household')
      )
        .trim()
        .slice(0, 80);

      const { data: inserted, error: upErr } = await sb
        .from('profiles')
        .upsert(
          {
            id: authUser.id,
            email: isGuest ? null : authUser.email?.toLowerCase() ?? null,
            name,
            phone: authUser.user_metadata?.phone ? String(authUser.user_metadata.phone) : null,
            firebase_uid: authUser.user_metadata?.firebase_uid ? String(authUser.user_metadata.firebase_uid) : null,
            is_guest: isGuest,
          },
          { onConflict: 'id' }
        )
        .select('*')
        .single();
      if (upErr) wrapSbErr('users.verifyAccessToken.upsert', upErr);
      await ensureDefaultAlertSettings(authUser.id);
      return mapProfile(inserted as SbProfileRow);
    },

    async getOrCreateByFirebase(uid: string, email: string | null, name: string): Promise<AppUser> {
      const sb = getSupabaseAdmin();
      const cleanEmail = email ? email.trim().toLowerCase() : null;
      const cleanName = (name || cleanEmail?.split('@')[0] || 'Kanea Household').trim().slice(0, 80);

      const { data: byFb, error: fbErr } = await sb
        .from('profiles')
        .select('*')
        .eq('firebase_uid', uid)
        .maybeSingle();
      if (fbErr) wrapSbErr('users.getOrCreateByFirebase.lookupFb', fbErr);
      if (byFb) {
        const mapped = mapProfile(byFb as SbProfileRow);
        if (mapped.isGuest || (cleanEmail && mapped.email !== cleanEmail)) {
          const { data: upd, error: uErr } = await sb
            .from('profiles')
            .update({ is_guest: false, ...(cleanEmail ? { email: cleanEmail } : {}) })
            .eq('id', mapped.id)
            .select('*')
            .single();
          if (uErr) wrapSbErr('users.getOrCreateByFirebase.updateFb', uErr);
          return mapProfile(upd as SbProfileRow);
        }
        return mapped;
      }

      if (cleanEmail) {
        const { data: byEmail, error: emErr } = await sb
          .from('profiles')
          .select('*')
          .eq('email', cleanEmail)
          .maybeSingle();
        if (emErr) wrapSbErr('users.getOrCreateByFirebase.lookupEmail', emErr);
        if (byEmail) {
          const { data: upd, error: uErr } = await sb
            .from('profiles')
            .update({ firebase_uid: uid, is_guest: false })
            .eq('id', (byEmail as SbProfileRow).id)
            .select('*')
            .single();
          if (uErr) wrapSbErr('users.getOrCreateByFirebase.attachFb', uErr);
          return mapProfile(upd as SbProfileRow);
        }
      }

      const syntheticEmail = cleanEmail || `fb-${uid}@firebase.kanea.local`;
      const { data: createdAuth, error: createErr } = await sb.auth.admin.createUser({
        email: syntheticEmail,
        password: crypto.randomBytes(24).toString('hex'),
        email_confirm: true,
        user_metadata: { name: cleanName, firebase_uid: uid, is_guest: false },
      });
      if (createErr || !createdAuth.user) {
        wrapSbErr('users.getOrCreateByFirebase.createUser', createErr);
      }

      const { data: profile, error: profErr } = await sb
        .from('profiles')
        .upsert(
          {
            id: createdAuth.user.id,
            email: cleanEmail,
            name: cleanName,
            firebase_uid: uid,
            is_guest: false,
          },
          { onConflict: 'id' }
        )
        .select('*')
        .single();
      if (profErr) wrapSbErr('users.getOrCreateByFirebase.upsertProfile', profErr);
      await ensureDefaultAlertSettings(createdAuth.user.id);
      return mapProfile(profile as SbProfileRow);
    },

    async createGuestUser(): Promise<AppUser> {
      const sb = getSupabaseAdmin();
      const guestEmail = `guest-${crypto.randomUUID()}@guest.kanea.local`;
      const { data: createdAuth, error: createErr } = await sb.auth.admin.createUser({
        email: guestEmail,
        password: crypto.randomBytes(24).toString('hex'),
        email_confirm: true,
        user_metadata: { name: 'Guest Household', is_guest: true },
      });
      if (createErr || !createdAuth.user) {
        wrapSbErr('users.createGuestUser.createUser', createErr);
      }

      const { data: profile, error: profErr } = await sb
        .from('profiles')
        .upsert(
          {
            id: createdAuth.user.id,
            email: null,
            name: 'Guest Household',
            phone: null,
            is_guest: true,
          },
          { onConflict: 'id' }
        )
        .select('*')
        .single();
      if (profErr) wrapSbErr('users.createGuestUser.upsertProfile', profErr);
      await ensureDefaultAlertSettings(createdAuth.user.id);
      return mapProfile(profile as SbProfileRow);
    },

    async registerWithEmail(input: {
      name: string;
      email: string;
      phone: string | null;
      password: string;
    }): Promise<AuthResult> {
      const sb = getSupabaseAdmin();
      const cleanEmail = input.email.trim().toLowerCase();

      const existingEmail = await this.findByEmail(cleanEmail);
      if (existingEmail) {
        throw httpError(409, 'An account with this email already exists');
      }
      if (input.phone) {
        const existingPhone = await this.findByPhone(input.phone);
        if (existingPhone) {
          throw httpError(409, 'That phone number is already registered');
        }
      }

      const { data: createdAuth, error: createErr } = await sb.auth.admin.createUser({
        email: cleanEmail,
        password: input.password,
        email_confirm: true,
        user_metadata: {
          name: input.name,
          phone: input.phone,
          is_guest: false,
        },
      });

      if (createErr || !createdAuth.user) {
        const msg = createErr?.message?.toLowerCase() || '';
        if (msg.includes('already') || msg.includes('exists') || msg.includes('registered')) {
          throw httpError(409, 'An account with this email already exists');
        }
        wrapSbErr('users.registerWithEmail.createUser', createErr);
      }

      const { data: profile, error: profErr } = await sb
        .from('profiles')
        .upsert(
          {
            id: createdAuth.user.id,
            email: cleanEmail,
            name: input.name,
            phone: input.phone,
            is_guest: false,
          },
          { onConflict: 'id' }
        )
        .select('*')
        .single();
      if (profErr) wrapSbErr('users.registerWithEmail.upsertProfile', profErr);
      await ensureDefaultAlertSettings(createdAuth.user.id);

      const anon = createSupabaseAnonClient();
      const { data: signInData, error: signInErr } = await anon.auth.signInWithPassword({
        email: cleanEmail,
        password: input.password,
      });
      if (signInErr || !signInData.session) {
        wrapSbErr('users.registerWithEmail.signIn', signInErr);
      }

      return {
        user: mapProfile(profile as SbProfileRow),
        supabaseToken: signInData.session.access_token,
        supabaseRefreshToken: signInData.session.refresh_token,
      };
    },

    async loginWithEmail(input: { email: string; password: string }): Promise<AuthResult> {
      const cleanEmail = input.email.trim().toLowerCase();
      const anon = createSupabaseAnonClient();
      const { data: signInData, error: signInErr } = await anon.auth.signInWithPassword({
        email: cleanEmail,
        password: input.password,
      });

      if (signInErr || !signInData.session || !signInData.user) {
        throw httpError(401, 'Invalid email or password');
      }

      const sb = getSupabaseAdmin();
      let profile = await this.findById(signInData.user.id);
      if (!profile) {
        const fallbackName = String(
          signInData.user.user_metadata?.name || cleanEmail.split('@')[0] || 'Kanea Household'
        )
          .trim()
          .slice(0, 80);
        const { data: upserted, error: upErr } = await sb
          .from('profiles')
          .upsert(
            {
              id: signInData.user.id,
              email: cleanEmail,
              name: fallbackName,
              phone: signInData.user.user_metadata?.phone ? String(signInData.user.user_metadata.phone) : null,
              is_guest: false,
            },
            { onConflict: 'id' }
          )
          .select('*')
          .single();
        if (upErr) wrapSbErr('users.loginWithEmail.upsertProfile', upErr);
        await ensureDefaultAlertSettings(signInData.user.id);
        profile = mapProfile(upserted as SbProfileRow);
      }

      return {
        user: profile,
        supabaseToken: signInData.session.access_token,
        supabaseRefreshToken: signInData.session.refresh_token,
      };
    },

    async refreshSession(
      refreshToken: string
    ): Promise<{ user: AppUser; token: string; refreshToken: string } | null> {
      const anon = createSupabaseAnonClient();
      const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
      if (error || !data?.session || !data.user) return null;

      let profile = await this.findById(data.user.id);
      if (!profile) {
        profile = await this.verifyAccessToken(data.session.access_token);
      }
      if (!profile || profile.isGuest) return null;

      return {
        user: profile,
        token: data.session.access_token,
        refreshToken: data.session.refresh_token,
      };
    },

    async updateProfile(id: UserId, patch: { name?: string; phone?: string | null }): Promise<AppUser | null> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('profiles')
        .update(patch)
        .eq('id', String(id))
        .select('*')
        .maybeSingle();
      if (error) wrapSbErr('users.updateProfile', error);
      return data ? mapProfile(data as SbProfileRow) : null;
    },

    async updatePassword(id: UserId, currentPassword: string, newPassword: string): Promise<void> {
      const sb = getSupabaseAdmin();
      const profile = await this.findById(id);
      if (!profile || !profile.email || !profile.hasPassword) {
        throw httpError(400, 'Password changes are only available for email/password accounts');
      }

      const anon = createSupabaseAnonClient();
      const { error: verifyErr } = await anon.auth.signInWithPassword({
        email: profile.email,
        password: currentPassword,
      });
      if (verifyErr) {
        throw httpError(400, 'Current password is incorrect');
      }

      const { error: updErr } = await sb.auth.admin.updateUserById(String(id), {
        password: newPassword,
      });
      if (updErr) wrapSbErr('users.updatePassword', updErr);
    },

    async transferGuestWorkspace(fromGuestId: UserId, toUserId: UserId): Promise<void> {
      const fromId = String(fromGuestId);
      const toId = String(toUserId);
      if (fromId === toId) return;

      const sb = getSupabaseAdmin();
      const { error: mErr } = await sb.from('meters').update({ user_id: toId }).eq('user_id', fromId);
      if (mErr) wrapSbErr('users.transferGuestWorkspace.meters', mErr);

      const { data: guestTariffs, error: gtErr } = await sb
        .from('tariffs')
        .select('id')
        .eq('user_id', fromId);
      if (gtErr) wrapSbErr('users.transferGuestWorkspace.tariffsCheck', gtErr);

      if (guestTariffs && guestTariffs.length > 0) {
        await sb.from('tariffs').delete().eq('user_id', toId);
        const { error: utErr } = await sb.from('tariffs').update({ user_id: toId }).eq('user_id', fromId);
        if (utErr) wrapSbErr('users.transferGuestWorkspace.tariffsMove', utErr);
      }

      const { data: srcAlert } = await sb
        .from('alert_settings')
        .select('*')
        .eq('user_id', fromId)
        .maybeSingle();

      if (srcAlert) {
        const a = srcAlert as SbAlertRow;
        await sb.from('alert_settings').upsert(
          {
            user_id: toId,
            low_days: a.low_days,
            due_days: a.due_days,
            channel: a.channel,
            enabled: a.enabled,
          },
          { onConflict: 'user_id' }
        );
      }
    },
  },

  meters: {
    async listByUser(userId: UserId): Promise<AppMeter[]> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('meters')
        .select('*')
        .eq('user_id', String(userId))
        .order('id', { ascending: true });
      if (error) wrapSbErr('meters.listByUser', error);
      return ((data as SbMeterRow[]) || []).map(mapMeter);
    },

    async countByUser(userId: UserId): Promise<number> {
      const sb = getSupabaseAdmin();
      const { count, error } = await sb
        .from('meters')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', String(userId));
      if (error) wrapSbErr('meters.countByUser', error);
      return count ?? 0;
    },

    async findOwned(id: number, userId: UserId): Promise<AppMeter | null> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('meters')
        .select('*')
        .eq('id', id)
        .eq('user_id', String(userId))
        .maybeSingle();
      if (error) wrapSbErr('meters.findOwned', error);
      return data ? mapMeter(data as SbMeterRow) : null;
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
      const sb = getSupabaseAdmin();
      const { data: created, error } = await sb
        .from('meters')
        .insert({
          user_id: String(data.userId),
          type: data.type,
          name: data.name,
          meter_no: data.meterNo,
          balance: data.balance,
          balance_at: data.balanceAt.toISOString(),
          daily_use: data.dailyUse,
          monthly_use: data.monthlyUse,
          used_this_month: data.usedThisMonth,
          due_day: data.dueDay,
        })
        .select('*')
        .single();
      if (error) wrapSbErr('meters.create', error);
      return mapMeter(created as SbMeterRow);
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
      const sb = getSupabaseAdmin();
      const rowPatch: Record<string, unknown> = {};
      if (patch.name !== undefined) rowPatch.name = patch.name;
      if (patch.meterNo !== undefined) rowPatch.meter_no = patch.meterNo;
      if (patch.balance !== undefined) rowPatch.balance = patch.balance;
      if (patch.balanceAt !== undefined) rowPatch.balance_at = patch.balanceAt.toISOString();
      if (patch.dailyUse !== undefined) rowPatch.daily_use = patch.dailyUse;
      if (patch.monthlyUse !== undefined) rowPatch.monthly_use = patch.monthlyUse;
      if (patch.usedThisMonth !== undefined) rowPatch.used_this_month = patch.usedThisMonth;
      if (patch.dueDay !== undefined) rowPatch.due_day = patch.dueDay;
      if (patch.lastAlertAt !== undefined) {
        rowPatch.last_alert_at = patch.lastAlertAt ? patch.lastAlertAt.toISOString() : null;
      }

      const { data, error } = await sb
        .from('meters')
        .update(rowPatch)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) wrapSbErr('meters.update', error);
      return data ? mapMeter(data as SbMeterRow) : null;
    },

    async deleteOwned(id: number, userId: UserId): Promise<boolean> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('meters')
        .delete()
        .eq('id', id)
        .eq('user_id', String(userId))
        .select('id');
      if (error) wrapSbErr('meters.deleteOwned', error);
      return Boolean(data && data.length > 0);
    },

    async listForSmsAlerts(): Promise<SmsAlertRow[]> {
      const sb = getSupabaseAdmin();
      const { data: settingsRows, error: sErr } = await sb
        .from('alert_settings')
        .select('*')
        .eq('enabled', 1)
        .eq('channel', 'sms');
      if (sErr) wrapSbErr('meters.listForSmsAlerts.settings', sErr);

      const settingsList = (settingsRows as SbAlertRow[]) || [];
      if (!settingsList.length) return [];

      const userIds = settingsList.map((s) => s.user_id);
      const [{ data: profilesRows, error: pErr }, { data: meterRows, error: mErr }] = await Promise.all([
        sb.from('profiles').select('id, phone, is_guest').in('id', userIds).eq('is_guest', false),
        sb.from('meters').select('*').in('user_id', userIds),
      ]);
      if (pErr) wrapSbErr('meters.listForSmsAlerts.profiles', pErr);
      if (mErr) wrapSbErr('meters.listForSmsAlerts.meters', mErr);

      const settingsMap = new Map(settingsList.map((s) => [s.user_id, s]));
      const profileMap = new Map(
        ((profilesRows as Array<{ id: string; phone: string | null }>) || []).map((p) => [p.id, p])
      );

      const result: SmsAlertRow[] = [];
      for (const m of (meterRows as SbMeterRow[]) || []) {
        const prof = profileMap.get(m.user_id);
        const set = settingsMap.get(m.user_id);
        if (!prof || !set) continue;
        result.push({
          meter: mapMeter(m),
          phone: prof.phone,
          lowDays: set.low_days,
          dueDays: set.due_days,
        });
      }
      return result;
    },
  },

  readings: {
    async listByMeter(meterId: number, limit = 30): Promise<AppReading[]> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('readings')
        .select('*')
        .eq('meter_id', meterId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit);
      if (error) wrapSbErr('readings.listByMeter', error);
      return ((data as SbReadingRow[]) || []).map((r) => ({
        id: Number(r.id),
        meter_id: Number(r.meter_id),
        value: Number(r.value),
        note: r.note,
        created_at: new Date(r.created_at).toISOString(),
      }));
    },

    async create(data: { meterId: number; value: number; note: string | null; createdAt?: Date }): Promise<AppReading> {
      const sb = getSupabaseAdmin();
      const { data: row, error } = await sb
        .from('readings')
        .insert({
          meter_id: data.meterId,
          value: data.value,
          note: data.note,
          ...(data.createdAt ? { created_at: data.createdAt.toISOString() } : {}),
        })
        .select('*')
        .single();
      if (error) wrapSbErr('readings.create', error);
      const r = row as SbReadingRow;
      return {
        id: Number(r.id),
        meter_id: Number(r.meter_id),
        value: Number(r.value),
        note: r.note,
        created_at: new Date(r.created_at).toISOString(),
      };
    },
  },

  purchases: {
    async findOwned(purchaseId: number, userId: UserId): Promise<DbPurchaseRecord | null> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('purchases')
        .select('*')
        .eq('id', purchaseId)
        .maybeSingle();
      if (error) wrapSbErr('purchases.findOwned', error);
      if (!data) return null;

      const p = data as SbPurchaseRow;
      const { data: meterRow } = await sb
        .from('meters')
        .select('id')
        .eq('id', p.meter_id)
        .eq('user_id', String(userId))
        .maybeSingle();
      if (!meterRow) return null;

      return {
        id: Number(p.id),
        meterId: Number(p.meter_id),
        amountGhs: Number(p.amount_ghs),
        units: Number(p.units),
        note: p.note,
        createdAt: new Date(p.created_at),
      };
    },

    async listByMeter(meterId: number, limit = 100): Promise<AppPurchase[]> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('purchases')
        .select('*')
        .eq('meter_id', meterId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit);
      if (error) wrapSbErr('purchases.listByMeter', error);
      return ((data as SbPurchaseRow[]) || []).map((p) => ({
        id: Number(p.id),
        meter_id: Number(p.meter_id),
        amount_ghs: Number(p.amount_ghs),
        units: Number(p.units),
        note: p.note,
        created_at: new Date(p.created_at).toISOString(),
      }));
    },

    async listByUser(userId: UserId): Promise<PurchaseWithMeter[]> {
      const sb = getSupabaseAdmin();
      const { data: userMeters, error: mErr } = await sb
        .from('meters')
        .select('id, name, type, meter_no')
        .eq('user_id', String(userId));
      if (mErr) wrapSbErr('purchases.listByUser.meters', mErr);

      const meterRows = (userMeters as Array<{ id: number; name: string; type: string; meter_no: string | null }>) || [];
      if (!meterRows.length) return [];

      const meterMap = new Map(meterRows.map((m) => [Number(m.id), m]));
      const { data: rows, error: pErr } = await sb
        .from('purchases')
        .select('*')
        .in('meter_id', meterRows.map((m) => Number(m.id)))
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      if (pErr) wrapSbErr('purchases.listByUser.rows', pErr);

      return ((rows as SbPurchaseRow[]) || []).map((p) => {
        const m = meterMap.get(Number(p.meter_id));
        return {
          id: Number(p.id),
          meter_id: Number(p.meter_id),
          amount_ghs: Number(p.amount_ghs),
          units: Number(p.units),
          note: p.note,
          created_at: new Date(p.created_at).toISOString(),
          meter_name: m?.name || 'Meter',
          meter_type: m?.type || 'electricity',
          meter_no: m?.meter_no ?? null,
        };
      });
    },

    async create(data: {
      meterId: number;
      amountGhs: number;
      units: number;
      note: string | null;
      createdAt?: Date;
    }): Promise<AppPurchase> {
      const sb = getSupabaseAdmin();
      const { data: row, error } = await sb
        .from('purchases')
        .insert({
          meter_id: data.meterId,
          amount_ghs: data.amountGhs,
          units: data.units,
          note: data.note ? data.note.trim().slice(0, 100) : null,
          ...(data.createdAt ? { created_at: data.createdAt.toISOString() } : {}),
        })
        .select('*')
        .single();
      if (error) wrapSbErr('purchases.create', error);
      const p = row as SbPurchaseRow;
      return {
        id: Number(p.id),
        meter_id: Number(p.meter_id),
        amount_ghs: Number(p.amount_ghs),
        units: Number(p.units),
        note: p.note,
        created_at: new Date(p.created_at).toISOString(),
      };
    },

    async update(
      id: number,
      patch: { amountGhs?: number; units?: number; note?: string | null; createdAt?: Date }
    ): Promise<AppPurchase | null> {
      const sb = getSupabaseAdmin();
      const rowPatch: Record<string, unknown> = {};
      if (patch.amountGhs !== undefined) rowPatch.amount_ghs = patch.amountGhs;
      if (patch.units !== undefined) rowPatch.units = patch.units;
      if (patch.note !== undefined) rowPatch.note = patch.note;
      if (patch.createdAt !== undefined) rowPatch.created_at = patch.createdAt.toISOString();

      const { data, error } = await sb
        .from('purchases')
        .update(rowPatch)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) wrapSbErr('purchases.update', error);
      if (!data) return null;
      const p = data as SbPurchaseRow;
      return {
        id: Number(p.id),
        meter_id: Number(p.meter_id),
        amount_ghs: Number(p.amount_ghs),
        units: Number(p.units),
        note: p.note,
        created_at: new Date(p.created_at).toISOString(),
      };
    },

    async deleteOwned(purchaseId: number, userId: UserId): Promise<boolean> {
      const existing = await this.findOwned(purchaseId, userId);
      if (!existing) return false;
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('purchases')
        .delete()
        .eq('id', purchaseId)
        .select('id');
      if (error) wrapSbErr('purchases.deleteOwned', error);
      return Boolean(data && data.length > 0);
    },
  },

  tariffs: {
    async listByType(type: string, userId: UserId | null = null): Promise<TariffBandView[]> {
      const sb = getSupabaseAdmin();
      if (userId != null) {
        const { data: custom, error: cErr } = await sb
          .from('tariffs')
          .select('*')
          .eq('user_id', String(userId))
          .eq('type', type)
          .order('band_from', { ascending: true });
        if (cErr) wrapSbErr('tariffs.listByType.custom', cErr);
        if (custom && custom.length > 0) {
          return (custom as SbTariffRow[]).map((t) => ({
            band_from: Number(t.band_from),
            band_to: t.band_to == null ? null : Number(t.band_to),
            rate_ghs: Number(t.rate_ghs),
            note: t.note,
            is_custom: true,
          }));
        }
      }

      await ensureDefaultGlobalTariffsIfEmpty();
      const { data: defaults, error: dErr } = await sb
        .from('tariffs')
        .select('*')
        .is('user_id', null)
        .eq('type', type)
        .order('band_from', { ascending: true });
      if (dErr) wrapSbErr('tariffs.listByType.default', dErr);

      return ((defaults as SbTariffRow[]) || []).map((t) => ({
        band_from: Number(t.band_from),
        band_to: t.band_to == null ? null : Number(t.band_to),
        rate_ghs: Number(t.rate_ghs),
        note: t.note,
        is_custom: false,
      }));
    },

    async replaceType(
      type: string,
      list: Array<{ band_from: number; band_to: number | null; rate_ghs: number; note: string | null }>,
      userId: UserId | null = null
    ): Promise<void> {
      const sb = getSupabaseAdmin();
      if (userId == null) {
        const { error: delErr } = await sb.from('tariffs').delete().eq('type', type).is('user_id', null);
        if (delErr) wrapSbErr('tariffs.replaceType.delGlobal', delErr);
      } else {
        const { error: delErr } = await sb.from('tariffs').delete().eq('type', type).eq('user_id', String(userId));
        if (delErr) wrapSbErr('tariffs.replaceType.delUser', delErr);
      }

      if (list.length > 0) {
        const { error: insErr } = await sb.from('tariffs').insert(
          list.map((b) => ({
            user_id: userId == null ? null : String(userId),
            type,
            band_from: Number(b.band_from),
            band_to: b.band_to == null ? null : Number(b.band_to),
            rate_ghs: Number(b.rate_ghs),
            note: b.note || null,
          }))
        );
        if (insErr) wrapSbErr('tariffs.replaceType.insert', insErr);
      }
    },

    async resetUserTariffs(userId: UserId): Promise<void> {
      const sb = getSupabaseAdmin();
      const { error } = await sb.from('tariffs').delete().eq('user_id', String(userId));
      if (error) wrapSbErr('tariffs.resetUserTariffs', error);
    },
  },

  alerts: {
    async getByUser(userId: UserId): Promise<AppAlertSettings> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('alert_settings')
        .select('*')
        .eq('user_id', String(userId))
        .maybeSingle();
      if (error) wrapSbErr('alerts.getByUser', error);
      if (!data) return { low_days: 3, due_days: 4, channel: 'app', enabled: 1 };
      const a = data as SbAlertRow;
      return {
        low_days: Number(a.low_days),
        due_days: Number(a.due_days),
        channel: a.channel,
        enabled: Number(a.enabled),
      };
    },

    async updateByUser(
      userId: UserId,
      data: { low_days: number; due_days: number; channel: string; enabled: number }
    ): Promise<AppAlertSettings> {
      const sb = getSupabaseAdmin();
      const { data: row, error } = await sb
        .from('alert_settings')
        .upsert(
          {
            user_id: String(userId),
            low_days: data.low_days,
            due_days: data.due_days,
            channel: data.channel,
            enabled: data.enabled,
          },
          { onConflict: 'user_id' }
        )
        .select('*')
        .single();
      if (error) wrapSbErr('alerts.updateByUser', error);
      const a = row as SbAlertRow;
      return {
        low_days: Number(a.low_days),
        due_days: Number(a.due_days),
        channel: a.channel,
        enabled: Number(a.enabled),
      };
    },
  },

  notifications: {
    async listByUser(userId: UserId, limit = 25): Promise<AppNotification[]> {
      const sb = getSupabaseAdmin();
      const { data, error } = await sb
        .from('notifications')
        .select('*')
        .eq('user_id', String(userId))
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit);
      if (error) wrapSbErr('notifications.listByUser', error);
      return ((data as SbNotificationRow[]) || []).map((n) => ({
        id: Number(n.id),
        user_id: n.user_id,
        channel: n.channel,
        message: n.message,
        status: n.status,
        read: Boolean(n.read),
        created_at: new Date(n.created_at).toISOString(),
      }));
    },

    async create(data: { user_id: UserId; channel: string; message: string; status?: string }): Promise<AppNotification> {
      const sb = getSupabaseAdmin();
      const { data: row, error } = await sb
        .from('notifications')
        .insert({
          user_id: String(data.user_id),
          channel: data.channel,
          message: data.message,
          status: data.status || 'logged',
          read: false,
        })
        .select('*')
        .single();
      if (error) wrapSbErr('notifications.create', error);
      const n = row as SbNotificationRow;
      return {
        id: Number(n.id),
        user_id: n.user_id,
        channel: n.channel,
        message: n.message,
        status: n.status,
        read: Boolean(n.read),
        created_at: new Date(n.created_at).toISOString(),
      };
    },

    async markAllRead(userId: UserId): Promise<void> {
      const sb = getSupabaseAdmin();
      const { error } = await sb
        .from('notifications')
        .update({ read: true })
        .eq('user_id', String(userId));
      if (error) wrapSbErr('notifications.markAllRead', error);
    },
  },
};
