-- FAMILY NFL PICKS 2026 DATABASE RECOVERY
-- Run AFTER:
--   002_shared_family_backend.sql
--   003_fix_pin_crypto.sql
--   004_v07_features.sql
--   V088_RUN_ONCE_IN_SUPABASE_RAW_POINTS.sql
--   V092_RUN_ONCE_IN_SUPABASE_LATE_PICK_SPOILER_PROTECTION.sql
--
-- PURPOSE
-- The old Supabase project was deleted.
-- We do NOT fabricate missing game-by-game history.
-- We preserve the CONFIRMED standings after Week 12 as a hidden Week 0 carry-forward.
--
-- CONFIRMED AFTER WEEK 12:
--   Yasin 64
--   Limar 63
--   Yezan 60
--   Samer 56
--
-- Week 0 is intentionally a recovery ledger entry, not an NFL week.
-- v0.9.6 hides Week 0 from the History UI while including it in season totals.

begin;

-- Start the rebuilt app on Week 13.
update public.family_settings
set current_week = 13,
    prediction_lock_week = 12,
    updated_at = now()
where season = 2026;

-- Safety: replace only the hidden recovery baseline if this file is run again.
delete from public.family_week_scores
where season = 2026 and week = 0;

-- V088's raw-points trigger forces points = checks * multiplier.
-- Therefore checks intentionally equals the recovered carry-forward total.
insert into public.family_week_scores
  (season, week, player_id, checks, points, multiplier, scored_at)
values
  (2026, 0, 'yasin', 64, 64, 1, now()),
  (2026, 0, 'limar', 63, 63, 1, now()),
  (2026, 0, 'yezan', 60, 60, 1, now()),
  (2026, 0, 'samer', 56, 56, 1, now())
on conflict (season, week, player_id) do update
set checks = excluded.checks,
    points = excluded.points,
    multiplier = excluded.multiplier,
    scored_at = excluded.scored_at;

-- Prevent the hidden recovery ledger from triggering a fake "Week 0" celebration.
insert into public.family_result_views(season, week, player_id, seen_at)
select 2026, 0, player_id, now()
from public.family_players
on conflict (season, week, player_id) do update
set seen_at = excluded.seen_at;

-- Old sessions/PIN hashes were in the deleted project, so the new project starts fresh.
-- Each family member will choose their 4-digit PIN again on first login.

commit;

notify pgrst, 'reload schema';

-- Verification query: MUST return exactly these totals:
-- Yasin 64 / Limar 63 / Yezan 60 / Samer 56
select
  fp.display_name,
  coalesce(sum(ws.points),0)::int as restored_total
from public.family_players fp
left join public.family_week_scores ws
  on ws.player_id = fp.player_id
 and ws.season = 2026
group by fp.player_id, fp.display_name
order by restored_total desc, fp.display_name;
