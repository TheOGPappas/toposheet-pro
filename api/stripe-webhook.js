/* SiteSheets — Stripe webhook (Vercel serverless function)
 *
 * Stripe calls this endpoint when subscriptions change; it is the only
 * thing allowed to flip the `pro` flag in the Supabase profiles table
 * (it writes with the service role key, which bypasses RLS).
 *
 * Required environment variables (Vercel project settings):
 *   STRIPE_WEBHOOK_SECRET   whsec_... from the webhook endpoint in Stripe
 *   STRIPE_SECRET_KEY       optional — the handler is payload-only and
 *                           makes no Stripe API calls; set it only if
 *                           API-driven extras are added later
 *   SUPABASE_URL            https://xxxx.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY  service role key (never ship this to the browser)
 *
 * Point the Stripe webhook at https://sitesheets.greatlakessitelogic.com/api/stripe-webhook
 * and subscribe it to: checkout.session.completed,
 * customer.subscription.created, customer.subscription.updated,
 * customer.subscription.deleted, invoice.payment_failed.
 */
const Stripe = require("stripe");
const { createClient } = require("@supabase/supabase-js");

/* Stripe signature verification needs the exact raw request body. */
module.exports.config = { api: { bodyParser: false } };

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function supabaseAdmin() {
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
    db: { schema: "sitesheets" },
  });
}

/* Find the profile a subscription belongs to: by the stored Stripe
 * customer id first, then by subscription id, then (first sight only,
 * from checkout) by the auth user id passed as client_reference_id. */
async function findProfile(supabase, { userId, customerId, subscriptionId }) {
  if (userId) {
    const { data } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
    if (data) return data;
  }
  if (customerId) {
    const { data } = await supabase.from("profiles").select("*").eq("stripe_customer_id", customerId).maybeSingle();
    if (data) return data;
  }
  if (subscriptionId) {
    const { data } = await supabase.from("profiles").select("*").eq("stripe_subscription_id", subscriptionId).maybeSingle();
    if (data) return data;
  }
  return null;
}

async function applySubscription(supabase, sub, knownUserId) {
  const profile = await findProfile(supabase, {
    userId: knownUserId,
    customerId: sub.customer,
    subscriptionId: sub.id,
  });
  if (!profile) {
    console.error("stripe-webhook: no profile matches subscription " + sub.id + " (customer " + sub.customer + ")");
    return;
  }
  if (profile.is_admin) {
    /* Owner/admin accounts keep full access no matter what a subscription
       does — record the ids, never touch the plan. */
    const { error } = await supabase
      .from("profiles")
      .update({ stripe_customer_id: sub.customer, stripe_subscription_id: sub.id })
      .eq("id", profile.id);
    if (error) throw error;
    return;
  }
  const live = sub.status === "trialing" || sub.status === "active";
  const { error } = await supabase
    .from("profiles")
    .update({
      pro: live,
      pro_status: sub.status,
      stripe_customer_id: sub.customer,
      stripe_subscription_id: sub.id,
      current_period_end: sub.current_period_end
        ? new Date(sub.current_period_end * 1000).toISOString()
        : null,
    })
    .eq("id", profile.id);
  if (error) throw error;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).send("Method not allowed");
    return;
  }
  /* Payload-only by design: every event this handler consumes carries the
   * full object it needs, so no Stripe API key is required at runtime —
   * the instance exists only for signature verification. If
   * STRIPE_SECRET_KEY is set later (API-driven extras), it is used. */
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || "sk_webhook_only");
  let event;
  try {
    const raw = await readRawBody(req);
    event = stripe.webhooks.constructEvent(raw, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error("stripe-webhook: signature check failed — " + err.message);
    res.status(400).send("Signature verification failed");
    return;
  }

  const supabase = supabaseAdmin();
  try {
    switch (event.type) {
      case "checkout.session.completed": {
        /* The subscribe buttons on the site pass the signed-in user's id
         * as client_reference_id, so this first event ties the Stripe
         * customer to the right account. */
        const session = event.data.object;
        if (session.subscription) {
          /* No API fetch: a completed subscription checkout means the plan
           * is live (trialing on this catalog). The subscription.created
           * event carries the full record and refines status/period end
           * moments later. */
          const sub = {
            id: session.subscription,
            customer: session.customer,
            status: "trialing",
            current_period_end: null,
          };
          await applySubscription(supabase, sub, session.client_reference_id || null);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        await applySubscription(supabase, event.data.object, null);
        break;
      }
      case "customer.subscription.deleted": {
        const sub = event.data.object;
        const profile = await findProfile(supabase, { customerId: sub.customer, subscriptionId: sub.id });
        if (profile && !profile.is_admin) {
          const { error } = await supabase
            .from("profiles")
            .update({ pro: false, pro_status: "canceled" })
            .eq("id", profile.id);
          if (error) throw error;
        }
        break;
      }
      case "invoice.payment_failed": {
        /* Stripe keeps retrying the card for a while; leave the plan on
         * during that window and just record the state. If the retries
         * give up, subscription.updated/deleted follows and clears it. */
        const inv = event.data.object;
        const profile = await findProfile(supabase, { customerId: inv.customer, subscriptionId: inv.subscription });
        if (profile) {
          await supabase.from("profiles").update({ pro_status: "past_due" }).eq("id", profile.id);
        }
        break;
      }
      default:
        break; /* everything else: acknowledge and move on */
    }
  } catch (err) {
    console.error("stripe-webhook: handler failed for " + event.type + " — " + err.message);
    res.status(500).send("Handler error"); /* 500 makes Stripe retry the event */
    return;
  }
  res.status(200).json({ received: true });
};
