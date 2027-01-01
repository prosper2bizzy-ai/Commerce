# 3vela database

Supabase Postgres holds accounts, categories, posts, consultations, and support rows. The server uses the service key. The browser never sees it.

## Fresh project

Run `schema.sql` in the Supabase SQL editor. It already includes Ebooks, consultation platforms, and the 1,000-character write-up limit.

## Existing project

Run each file in `migrations/` once, in numeric order. They are written so running them again is safe.

| File | What it adds |
| --- | --- |
| `0002_admin_passcodes.sql` | Hashed five-digit admin passcodes |
| `0004_ebooks_platforms_and_writeups.sql` | Ebooks category and subcategories, `consultations.platforms`, `consultations.other_platform`, `consultations.found_at`, and a 1,000-character cap on match notes |

`0004` inserts Ebooks only when that slug is missing, and each subcategory only when its slug is missing. Older requests with an empty platform list still load.

There is no `0001` or `0003` in this folder. `migrations/auth/0001_auth.sql` is the Supabase auth helper script and is separate from the app migrations.

## After migrating

Restart the API. Categories are also created by the server when a slug is missing, so Ebooks appears even before `0004` on a brand-new local file store. Production should still run `0004` so the columns exist.
