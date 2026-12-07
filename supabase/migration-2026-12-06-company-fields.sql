-- SiteSheets — split company profile fields (Dec 6, 2026)
-- The My company block used to keep one combined "address / phone"
-- line (company_line2). Business name, address and phone are now
-- separate organized fields everywhere, so the profile gains two
-- columns of its own. company_line2 stays in place: profiles saved
-- before this migration keep their combined line, and the app falls
-- back to showing it as the address line — nothing is lost either way.
-- Run in the fieldsight-cloud SQL editor. Safe to re-run.

alter table sitesheets.profiles add column if not exists company_address text;
alter table sitesheets.profiles add column if not exists company_phone   text;

-- Extend the column-level guard: the signed-in role may update its own
-- address/phone too — still never the plan columns (pro, is_admin,
-- pro_status, stripe_*), which stay service-role only.
-- Row-level security ("profiles: update own") already restricts the
-- update to the user's own row.
grant update (company_address, company_phone) on sitesheets.profiles to authenticated;
