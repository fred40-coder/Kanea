export type UserId = number | string;

export interface AppUser {
  id: UserId;
  uid: string;
  email: string | null;
  name: string;
  phone: string | null;
  isGuest: boolean;
  hasPassword: boolean;
  createdAt: Date;
}

export interface AppMeter {
  id: number;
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
  lastAlertAt: Date | null;
  createdAt: Date;
}

export interface AppReading {
  id: number;
  meter_id: number;
  value: number;
  note: string | null;
  created_at: string;
}

export interface AppPurchase {
  id: number;
  meter_id: number;
  amount_ghs: number;
  units: number;
  note: string | null;
  created_at: string;
}

export interface DbPurchaseRecord {
  id: number;
  meterId: number;
  amountGhs: number;
  units: number;
  note: string | null;
  createdAt: Date;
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

export interface TariffBandView {
  band_from: number;
  band_to: number | null;
  rate_ghs: number;
  note: string | null;
  is_custom: boolean;
}

export interface AppAlertSettings {
  low_days: number;
  due_days: number;
  channel: string;
  enabled: number;
}

export interface AppNotification {
  id: number;
  user_id: UserId;
  channel: string;
  message: string;
  status: string;
  read: boolean;
  created_at: string;
}

export interface SmsAlertRow {
  meter: AppMeter;
  phone: string | null;
  lowDays: number;
  dueDays: number;
}

export interface AuthResult {
  user: AppUser;
  supabaseToken?: string;
  supabaseRefreshToken?: string;
}

export function httpError(statusCode: number, message: string): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}
