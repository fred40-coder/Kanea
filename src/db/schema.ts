import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email'),
  name: text('name').notNull(),
  phone: text('phone').unique(),
  passwordHash: text('password_hash'),
  isGuest: boolean('is_guest').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const meters = pgTable('meters', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(),
  name: text('name').notNull(),
  meterNo: text('meter_no'),
  balance: doublePrecision('balance').notNull().default(0),
  balanceAt: timestamp('balance_at').defaultNow().notNull(),
  dailyUse: doublePrecision('daily_use').notNull().default(1),
  monthlyUse: doublePrecision('monthly_use').notNull().default(1),
  usedThisMonth: doublePrecision('used_this_month').notNull().default(0),
  dueDay: integer('due_day').notNull().default(1),
  lastAlertAt: timestamp('last_alert_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const readings = pgTable('readings', {
  id: serial('id').primaryKey(),
  meterId: integer('meter_id')
    .references(() => meters.id, { onDelete: 'cascade' })
    .notNull(),
  value: doublePrecision('value').notNull(),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const purchases = pgTable('purchases', {
  id: serial('id').primaryKey(),
  meterId: integer('meter_id')
    .references(() => meters.id, { onDelete: 'cascade' })
    .notNull(),
  amountGhs: doublePrecision('amount_ghs').notNull(),
  units: doublePrecision('units').notNull(),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tariffs = pgTable('tariffs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  bandFrom: doublePrecision('band_from').notNull(),
  bandTo: doublePrecision('band_to'),
  rateGhs: doublePrecision('rate_ghs').notNull(),
  note: text('note'),
});

export const alertSettings = pgTable('alert_settings', {
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .primaryKey(),
  lowDays: integer('low_days').notNull().default(3),
  dueDays: integer('due_days').notNull().default(4),
  channel: text('channel').notNull().default('app'),
  enabled: integer('enabled').notNull().default(1),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  channel: text('channel').notNull(),
  message: text('message').notNull(),
  status: text('status').notNull().default('logged'),
  read: boolean('read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  meters: many(meters),
  tariffs: many(tariffs),
  notifications: many(notifications),
  alertSettings: one(alertSettings, {
    fields: [users.id],
    references: [alertSettings.userId],
  }),
}));

export const metersRelations = relations(meters, ({ one, many }) => ({
  user: one(users, {
    fields: [meters.userId],
    references: [users.id],
  }),
  readings: many(readings),
  purchases: many(purchases),
}));

export const readingsRelations = relations(readings, ({ one }) => ({
  meter: one(meters, {
    fields: [readings.meterId],
    references: [meters.id],
  }),
}));

export const purchasesRelations = relations(purchases, ({ one }) => ({
  meter: one(meters, {
    fields: [purchases.meterId],
    references: [meters.id],
  }),
}));

export const tariffsRelations = relations(tariffs, ({ one }) => ({
  user: one(users, {
    fields: [tariffs.userId],
    references: [users.id],
  }),
}));

export const alertSettingsRelations = relations(alertSettings, ({ one }) => ({
  user: one(users, {
    fields: [alertSettings.userId],
    references: [users.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}));
