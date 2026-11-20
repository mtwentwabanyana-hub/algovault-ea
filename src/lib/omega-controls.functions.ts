import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mtConnect, mtOpenedOrders, mtPendingCancel, mtOrderClose } from "./mtapi-online.server";

export const setOmegaLockdown = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const role = await context.supabase.rpc("is_admin", { _uid: context.userId });
    if (!role.data) return { ok: false, error: "Admin only" };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin.from("app_settings").upsert({ key: "omega_stop_new_trades", value: String(data.enabled), updated_at: new Date().toISOString() });
    return result.error ? { ok: false, error: "Could not update the account entry lock" } : { ok: true };
  });

export const omegaEmergencyAccount = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ platform: z.enum(["mt4", "mt5"]), login: z.string().min(1), password: z.string().min(1), server: z.string().min(2), action: z.enum(["close-all", "cancel-pending"]) }).parse(input))
  .handler(async ({ data }) => {
    // Broker possession authorizes this account-only operation, matching the existing app's account controls.
    const connection = await mtConnect(data.platform, data.login, data.password, data.server);
    if (!connection.ok) return { ok: false, error: connection.error, confirmed: 0, requested: 0 };
    const before = await mtOpenedOrders(data.platform, connection.token);
    if (!before.ok) return { ok: false, error: "Broker positions unreadable — no closure assumed", confirmed: 0, requested: 0 };
    const isPending = (type: string) => /limit|stop|^[2-5]$/i.test(type);
    const targets = before.orders.filter((o) => data.action === "cancel-pending" ? isPending(o.type) : !isPending(o.type));
    for (const target of targets) {
      if (data.action === "cancel-pending") await mtPendingCancel(data.platform, connection.token, target.ticket);
      else await mtOrderClose(data.platform, connection.token, target.ticket);
    }
    const after = await mtOpenedOrders(data.platform, connection.token);
    if (!after.ok) return { ok: false, error: "Requests sent; broker confirmation unavailable — check the account", confirmed: 0, requested: targets.length };
    const confirmed = targets.filter((o) => !after.orders.some((p) => p.ticket === o.ticket)).length;
    return { ok: confirmed === targets.length, confirmed, requested: targets.length, error: confirmed === targets.length ? undefined : "Some orders remain open — closure/cancellation not confirmed" };
  });