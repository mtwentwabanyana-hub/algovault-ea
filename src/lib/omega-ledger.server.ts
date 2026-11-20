/** Durable account lock and signal idempotency. Unknown outcomes are never automatically retried. */
export async function reserveOmegaOrder(account: { platform: string; login: string; server: string }, signalKey: string, instrument: string, side: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${account.platform}|${account.login}|${account.server.toLowerCase()}`));
  const accountHash = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("omega_order_ledger").insert({ account_hash: accountHash, signal_key: signalKey, instrument, side }).select("id").single();
  if (error || !data) return { ok: false as const, error: "Account has an in-flight order or this signal was already submitted — not retried" };
  return { ok: true as const, id: data.id, accountHash };
}

export async function approveOmegaReservation(id: string, accountHash: string, signalKey: string, risk: number) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const day = new Date(); day.setUTCHours(0, 0, 0, 0);
  const unresolved = await supabaseAdmin.from("omega_order_ledger").select("id").eq("account_hash", accountHash).eq("status", "unconfirmed").limit(1);
  if (unresolved.error || unresolved.data?.length) return { ok: false, error: "Unconfirmed broker outcome requires reconciliation before new entries" };
  const { data, error } = await supabaseAdmin.from("omega_order_ledger").select("planned_risk_zar,status").eq("account_hash", accountHash).gte("created_at", day.toISOString()).neq("id", id);
  if (error) return { ok: false, error: "Daily risk ledger unavailable" };
  if (data?.some((x) => x.status === "unconfirmed")) return { ok: false, error: "Unconfirmed broker outcome requires reconciliation before new entries" };
  const daily = (data ?? []).filter((x) => x.status !== "rejected").reduce((n, x) => n + Number(x.planned_risk_zar), 0);
  if (daily + risk > 300) return { ok: false, error: "Daily planned-risk budget R300 reached — risk lockdown" };
  const update = await supabaseAdmin.from("omega_order_ledger").update({ signal_key: signalKey, planned_risk_zar: risk, updated_at: new Date().toISOString() }).eq("id", id);
  return update.error ? { ok: false, error: "Signal already executed or ledger approval failed" } : { ok: true };
}

export async function settleOmegaOrder(id: string, status: "confirmed" | "rejected" | "unconfirmed", tickets: Array<string | number>, error?: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const result = await supabaseAdmin.from("omega_order_ledger").update({ status, tickets, error: error ?? null, updated_at: new Date().toISOString() }).eq("id", id);
  return !result.error;
}