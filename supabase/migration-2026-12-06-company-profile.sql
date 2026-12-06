-- SiteSheets — per-account company profile (Dec 6, 2026)
-- Adds the company fields a signed-in user can save to their own
-- account (name, address/phone line, logo as a downscaled data URL)
-- so new jobs auto-fill from it. Owner's rule: per-account saved
-- details are fine; no company is ever hardcoded in the product.
-- Run in the fieldsight-cloud SQL editor. Safe to re-run.

alter table sitesheets.profiles add column if not exists company_name  text;
alter table sitesheets.profiles add column if not exists company_line2 text;
alter table sitesheets.profiles add column if not exists company_logo  text;

-- Extend the column-level guard: the signed-in role may now update its
-- own company fields too — still never the plan columns (pro,
-- is_admin, pro_status, stripe_*), which stay service-role only.
-- Row-level security ("profiles: update own") already restricts the
-- update to the user's own row.
grant update (company_name, company_line2, company_logo) on sitesheets.profiles to authenticated;
