-- Seed global PURC benchmark tariffs for Ghana (idempotent)

insert into public.tariffs (user_id, type, band_from, band_to, rate_ghs, note)
select null, 'electricity', 0, null, 2.04, 'PURC residential benchmark per kWh'
where not exists (
  select 1 from public.tariffs where user_id is null and type = 'electricity'
);

insert into public.tariffs (user_id, type, band_from, band_to, rate_ghs, note)
select null, 'water', 0, 5, 5.99, 'First 5 m³ residential lifeline band'
where not exists (
  select 1 from public.tariffs where user_id is null and type = 'water' and band_from = 0
);

insert into public.tariffs (user_id, type, band_from, band_to, rate_ghs, note)
select null, 'water', 5, null, 10.92, 'Above 5 m³ residential band'
where not exists (
  select 1 from public.tariffs where user_id is null and type = 'water' and band_from = 5
);
