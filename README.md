# 3vela

3vela is an affiliate market. The admin posts a product link, the site fetches the picture, and visitors tap **View products**. Tagline: **Search less, find more.**

The market stays empty until an admin posts a link. Categories, including Ebooks, are the only seeded data.

## Folders

- `frontend/` — static site (plain HTML, CSS, and JavaScript). No secrets live here.
- `server/` — Node.js and Express API.
- `database/` — Supabase schema, migrations, and notes.
- `.env.example` — environment template. Copy to `.env` locally. Never commit `.env`.

The static site and the API are deployed as two Render services. The browser calls the API origin from `frontend/js/config.js` (production default `https://threevela-backend.onrender.com`). Sign-in uses `Authorization` and `X-Refresh-Token` headers, not cookies.

## Run locally

1. `npm install`
2. Copy `.env.example` to `.env`. For local development you can leave Supabase empty. The API then uses a file store and will not start that way in production.
3. Apply `database/schema.sql` when you have a Supabase project. On an existing database, run the migrations in `database/migrations/` in order, including `0004_ebooks_platforms_and_writeups.sql`.
4. `NODE_ENV=development DEV_EXPOSE_OTP=1 npm start`

The API listens on port 8080 and can also serve the static files. To prove the split deploy, serve `frontend/` on a second port and, in the browser console on that origin, set the API:

```js
localStorage.setItem("vela-api", "http://127.0.0.1:8080")
```

Reload. On `localhost` the config file already uses the same origin when `vela-api` is unset, so a single local server works without that line.

## Find a product

The form asks **Where should we look for it?** before anything else. Visitors pick one or more of Jumia, Temu, Amazon, Selar, and Other. Other asks for the website name. The API checks the list and rejects anything else. Requests show the chosen platforms in the admin inbox, the visitor dashboard, the Telegram alert, and the help guide.

When a match is sent, the admin can attach a write-up of up to 1,000 characters. The visitor sees it on the dashboard, gets a notification, a web push if they subscribed, and a short Brevo email. The email is transactional, so it does not depend on a marketing checkbox. If Brevo is not configured, the email is skipped.

## Support assistant (Google Gemini)

Longer help questions are answered by Google Gemini on the server, using only `server/content/docs.html`. The admin can edit that guide. The model is told to start with `[[NO_ANSWER]]` when the guide does not contain the answer. Greetings and "where do I find…" questions are answered by the built-in assistant and never call Gemini.

Get a key from [Google AI Studio](https://aistudio.google.com/apikey). On the Render **API** service set:

- `GEMINI_API_KEY`
- `GEMINI_MODEL` — default `gemini-3.5-flash-lite`, a current low-cost fast model. Change it if Google renames the model.

If the key is missing, the site still runs. The built-in assistant answers greetings and navigation, and other questions fall back to the guide.

The chat streams through `POST /api/support/message/stream` (server-sent events on a POST, so the browser can send the token headers). If streaming fails, the page uses the normal message route.

## Admin access

`ADMIN_EMAILS` is a comma-separated allowlist. An allowlisted account creates a five-digit passcode once, then enters a six-digit code emailed to them. That code expires after 60 seconds. Admin tools require the header token from that step, and the session ends after 6 minutes without activity.

## Colours

Orange, purple, and whitesmoke. There is no dark theme.

## Tests

`npm test` in this folder runs the API tests and a headless browser pass. It does not need Supabase, Google, Brevo, or a real Gemini key. Streaming tests use a local mock.
