# SiteSheets — accounts & Pro go-live notes

State of play: **Pro launched December 6, 2026** and the paywall is
live. The account system, plan check and checkout plumbing are built,
the config blanks in `index.html` are filled and
`PRO_GATING_ENABLED` is `true`. Free accounts keep basic sheets; the
two `PRO_FEATURES` unlock for subscribers and triallists. The steps
below are kept as the record of how go-live was done.

## What's already in the code (done — code)

- **Account panel** (top of the sidebar): email + password sign-in /
  sign-up / sign-out, wired to Supabase Auth. Plan badge (Free / Pro)
  comes from the user's row in `public.profiles`.
- **One gate:** every Pro check in the app goes through `requirePro()`
  / `isPro()` in `index.html`. While `PRO_GATING_ENABLED` is `false`,
  `isPro()` is always true and no feature is blocked for anyone.
- **Gated features** (the `PRO_FEATURES` list in `index.html` — edit
  that one list to change the split):
  - `print_set` — full print sets (PDF / Plot output button)
  - `cad_convert` — CAD/GIS conversion (checked inside
    `handleCADFile()`, so file pickers and drag-and-drop are covered)
- **Pro panel** with the prices ($19/mo, $190/yr, 30-day free trial)
  and Subscribe buttons. When signed in, the buttons tag the Stripe
  checkout with the user's id (`client_reference_id`) and email so the
  webhook can match the payment to the account.
- **`supabase/schema.sql`** — profiles table, row-level security, a
  signup trigger, and a column guard so a signed-in user can never flip
  their own `pro` flag from the browser.
- **`api/stripe-webhook.js`** — Vercel function that listens to Stripe
  and sets/clears `pro` with the service role key. Handles checkout
  completion, subscription create/update/delete, and failed invoices
  (past_due keeps the plan during Stripe's retry window).

## Go-live checklist

### Dashboard steps (Boss Man)

1. **Supabase — shared project (owner's call, Dec 5, 2026)** — SiteSheets
   accounts live inside the existing **fieldsight-cloud** project, in a
   dedicated `sitesheets` schema (the free plan's 2-project limit left
   no room for a separate project). Run `supabase/schema.sql` in that
   project's SQL editor, and under Settings → API make sure
   `sitesheets` is in the exposed schemas alongside `public`. The app
   and webhook both read/write with the `sitesheets` schema selected.
   Project URL + anon key go in index.html; the service role key is
   step 4 — keep it out of the web page.
1b. **Flag the owner account as admin** — sign up in the app with
   justin@greatlakessitelogic.com, then in the SQL editor run:
   `update sitesheets.profiles set is_admin = true, pro = true where email = 'justin@greatlakessitelogic.com';`
   Admin accounts keep full access permanently — no subscription
   needed, and the webhook never clears their plan. The same email is
   in `ADMIN_EMAILS` in index.html as a second layer.
2. **Stripe product + payment links — DONE Dec 5, 2026.** "SiteSheets
   Pro" (prod_Vl1EuWk5InHjfq) with $19/month
   (price_1UjVCEFfgUPsBHmolPz1BcL5) and $190/year
   (price_1UjVCvFfgUPsBHmoBArCybKb), each with a 30-day free trial.
   Payment links are wired into index.html (STRIPE_LINK_MONTHLY /
   STRIPE_LINK_YEARLY) and collect name + email. They use the default
   confirmation page; the subscribe buttons in the app pass the
   signed-in user's id + email to checkout so the webhook can match
   payment to account.
3. **Stripe webhook — DONE Dec 5, 2026.** Endpoint
   we_1UjWFiFfgUPsBHmoV4OSPKnL →
   `https://sitesheets.greatlakessitelogic.com/api/stripe-webhook`
   with the five events listed in the webhook source. Signing secret
   is filed with the other server credentials. NOTE: the handler is
   payload-only — it needs NO Stripe API key (Stripe's dashboard
   email-verification hoop for creating the first secret key was
   abandoned on purpose Dec 6; the key is only needed for future
   API-driven extras).
4. **Vercel env vars** — in the Vercel project for the site, add:
   `STRIPE_WEBHOOK_SECRET` (from step 3), `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY`. Redeploy so the function picks them up.

### Code steps (small edits in `index.html`, top of the main script)

5. Paste the Supabase **project URL** and **anon key** into
   `SUPABASE_URL` / `SUPABASE_ANON_KEY`.
6. Paste the two payment links into `STRIPE_LINK_MONTHLY` /
   `STRIPE_LINK_YEARLY`.
7. Test end-to-end in Stripe test mode / a test clock: sign up, check
   out with a test card, confirm the profile row flips to `pro = true`
   with status `trialing`, cancel, confirm it flips back.
8. **Launch day (done December 6, 2026):** set
   `PRO_GATING_ENABLED = true`, commit, push. Free users keep basic
   sheets; the two `PRO_FEATURES` unlock for subscribers and
   triallists.

## Notes

- Jobs still save in the browser (local storage) — accounts carry the
  plan, not the sheets. Server-side job storage is a separate project.
- The Android app is a TWA of this same site, so everything above
  applies to it automatically once deployed. Keep the gate off until
  launch day: flipping it early would lock the app too.
- `package.json` exists only so Vercel installs `stripe` and
  `@supabase/supabase-js` for the webhook function; the site itself is
  still a single static page with no build step.
