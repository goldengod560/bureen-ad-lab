FAMILY NFL PICKS — RECOVERY KIT v0.9.6

WHAT THIS RECOVERS
Confirmed standings through the end of Week 12:
  1. Yasin 64
  2. Limar 63
  3. Yezan 60
  4. Samer 56

It does NOT invent missing old game-by-game picks.
Week 13 and later will score normally on top of the restored totals.

STEP 1 — CREATE A NEW SUPABASE PROJECT
Use the same Supabase organization. Any project name is fine.

STEP 2 — RUN THE BACKEND SQL IN THIS EXACT ORDER
Open Supabase -> SQL Editor -> New query for each file:

1) From the GitHub repo root:
   002_shared_family_backend.sql

2) 003_fix_pin_crypto.sql
   (included in this recovery kit)

3) From the GitHub repo root:
   004_v07_features.sql

4) V088_RUN_ONCE_IN_SUPABASE_RAW_POINTS.sql
   (included in this recovery kit)

5) V092_RUN_ONCE_IN_SUPABASE_LATE_PICK_SPOILER_PROTECTION.sql
   (included in this recovery kit)

6) RECOVER_CONFIRMED_STANDINGS_THROUGH_WEEK12.sql
   (included in this recovery kit)

The last query prints the restored totals. They must be:
Yasin 64 / Limar 63 / Yezan 60 / Samer 56.

STEP 3 — CONNECT GITHUB TO THE NEW SUPABASE PROJECT
In the new Supabase project, copy:
- Project URL
- Publishable key (sb_publishable_...)

Open config.NEW_PROJECT_TEMPLATE.js in this kit.
Replace the two placeholder values.
Rename that edited file to config.js.

STEP 4 — UPLOAD THE v0.9.6 ROOT FILES
Upload the website files from the "GITHUB_ROOT_FILES" folder to the ROOT of Family-MVP,
replacing the existing files.
Use your edited config.js, NOT the old config.js that points to the deleted project.

STEP 5 — FIRST LOGIN
Because the old database was deleted, PIN hashes were deleted too.
Each person simply enters a new 4-digit PIN the first time they log in.
That PIN becomes their new PIN.

STEP 6 — WEEK 13
The rebuilt database starts at Week 13.
Open the app and use Schedule / Refresh NFL Data if games do not populate immediately.

RECOVERY HISTORY
The hidden recovery baseline is stored as Week 0 only for accounting.
v0.9.6 hides Week 0 from History.
It is not presented as a fake NFL week.

KNOWN DATA WE DID NOT INVENT
We know the exact final totals through Week 12.
We do NOT know all old picks/margins, so they are not fabricated.
Yezan's exact Week 11/Week 12 split is also unresolved, so it is not guessed.
