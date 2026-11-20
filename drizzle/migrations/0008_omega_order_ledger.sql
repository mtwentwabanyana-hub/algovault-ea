CREATE TABLE public.omega_order_ledger (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_hash text NOT NULL,
 signal_key text NOT NULL,
 instrument text NOT NULL,
 side text NOT NULL,
 planned_risk_zar numeric NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'reserved',
 tickets jsonb NOT NULL DEFAULT '[]'::jsonb,
 error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(account_hash, signal_key)
);
GRANT ALL ON public.omega_order_ledger TO service_role;
ALTER TABLE public.omega_order_ledger ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service manages Omega execution ledger" ON public.omega_order_ledger FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE UNIQUE INDEX omega_one_inflight_account ON public.omega_order_ledger(account_hash) WHERE status = 'reserved';
CREATE INDEX omega_account_day ON public.omega_order_ledger(account_hash, created_at);