import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck, ShieldAlert, Ban, XCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { smallAccount, useSmallAccount } from "@/lib/small-account-prefs";
import { EXECUTABLE_CONFIGURATIONS } from "@/lib/autotrader-pro/strategy-genome";
import { BOOK } from "@/lib/autotrader-pro/strategy-book";
import { useOmegaDecisions } from "@/lib/autotrader-pro/omega-state";
import { usePortalStore } from "@/lib/portal-store";
import { connectedAccount } from "@/lib/autotrader-pro/execution";
import { omegaEmergencyAccount, setOmegaLockdown } from "@/lib/omega-controls.functions";
import { getOpenTrades } from "@/lib/metaapi.functions";
import { useProState } from "@/lib/autotrader-pro/store";
import type { OmegaDecision } from "@/lib/autotrader-pro/omega";

const number = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? "Unverified" : n.toLocaleString(undefined, { maximumFractionDigits: 5 });

export function OmegaPanel({ decision, adminControls = false }: { decision?: OmegaDecision; adminControls?: boolean }) {
  const portal = usePortalStore(), pro = useProState();
  const prefs = useSmallAccount();
  const account = connectedAccount(portal);
  const emergency = useServerFn(omegaEmergencyAccount), lock = useServerFn(setOmegaLockdown), positionsFn = useServerFn(getOpenTrades);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<"close-all" | "cancel-pending" | null>(null);
  const [locked, setLocked] = useState<boolean | null>(null);
  const [positions, setPositions] = useState<Array<{ ticket: string; symbol: string; profit: number; openPrice: number; sl: number; tp: number }> | null>(null);
  const backtested = new Set(Object.values(pro.backtests).flatMap((test) => test.results.filter((r) => r.outOfSample.trades > 0).map((r) => r.strategy))).size;
  const stat = (label: string, value: string | number) => <div className="min-w-0 border-b border-border py-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words font-mono text-sm font-semibold">{value}</dd></div>;
  async function refreshPositions() {
    if (!account) return;
    setBusy(true);
    try { const result = await positionsFn({ data: account }); if (result.ok) setPositions(result.trades); else setNotice(result.error ?? "Broker positions unavailable"); }
    catch { setNotice("Broker account unavailable"); } finally { setBusy(false); }
  }
  async function changeLock(enabled: boolean) {
    setBusy(true);
    try { const result = await lock({ data: { enabled } }); if (result.ok) { setLocked(enabled); setNotice(enabled ? "New entries blocked across Pro and the trading app; broker stops remain active." : "Entry lock released; all Omega checks still apply."); } else setNotice(result.error ?? "Entry lock failed"); }
    catch { setNotice("Entry lock could not be confirmed"); } finally { setBusy(false); }
  }
  async function confirmEmergency() {
    if (!account || !confirmation) return;
    setBusy(true);
    try { const result = await emergency({ data: { ...account, action: confirmation } }); setNotice(`${result.confirmed}/${result.requested} broker confirmations${result.error ? ` — ${result.error}` : ""}`); setPositions(null); }
    catch { setNotice("Broker outcome unconfirmed — check your account before retrying"); }
    finally { setBusy(false); setConfirmation(null); }
  }
  return <section className="mt-4 border-y border-border py-5" aria-label="Omega command center">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-display text-xl font-bold">OMEGA INTELLIGENCE</h2><p className="text-xs text-muted-foreground">AlgoVault AutoTrader Pro · {pro.mode.toUpperCase()}</p></div><ShieldCheck className="size-7 text-primary" /></header>
    <dl className="mt-3 grid grid-cols-2 gap-x-4 sm:grid-cols-4">
      {stat("Executable configurations", EXECUTABLE_CONFIGURATIONS.length)}{stat("Base variants / families", `${BOOK.length} / 22`)}{stat("Recorded OOS tests", backtested)}{stat("Broker connection", account ? "Configured · verify on read" : "Not connected")}
    </dl>
    <div className="mt-4 flex flex-wrap items-center gap-2"><span className={`font-mono text-lg font-bold ${decision?.direction === "SELL" ? "text-destructive" : "text-primary"}`}>{decision?.instrument ?? "No market scanned"}</span><span className="ml-auto font-mono text-sm">{decision?.analysis?.side ?? "Data unavailable"}{decision?.analysis && ` · Quality ${decision.analysis.grade}`}</span></div>
    {decision?.analysis && <p className="mt-2 text-xs text-muted-foreground">{decision.analysis.strategy} · {decision.analysis.reason}</p>}
    <dl className="grid grid-cols-2 gap-x-4 sm:grid-cols-4">
      {stat("Market regime", decision?.regime ?? "UNKNOWN REGIME")}{stat("M15 context", decision?.m15Bias ?? "Unknown")}{stat("M5 confirmation", decision?.m5Confirmation ?? "Unknown")}{stat("M1 timing", decision?.m1Execution ?? "No closed trigger")}
      {stat("BUY evidence", decision ? `${decision.scores.buy}/100` : "Unscanned")}{stat("SELL evidence", decision ? `${decision.scores.sell}/100` : "Unscanned")}{stat("Uncertainty", decision ? `${decision.scores.noTrade}/100` : "Unscanned")}{stat("Strategy agreement", decision?.strategyAgreement ?? "Unscanned")}
      {stat("Entry zone", decision?.entryZone ? decision.entryZone.map(number).join(" – ") : "None")}{stat("Stop-loss", number(decision?.stopLoss))}{stat("Take-profit", number(decision?.takeProfit))}{stat("Reward / risk before costs", decision?.rewardRisk ? `${decision.rewardRisk.toFixed(2)}R` : "Unverified")}
      {stat("Planned risk · ZAR", decision?.plannedRiskZar == null ? "Pending broker checks" : `R${decision.plannedRiskZar.toFixed(2)}`)}{stat("Risk budget inclusive of costs", prefs.currency === "ZAR" && prefs.lossCap ? `R${Math.min(100, Number(prefs.maxLoss) || 100)}` : "R100")}{stat("Signal expiry", decision?.expiresAt ? new Date(decision.expiresAt).toLocaleTimeString() : "No signal")}{stat("Execution", decision?.executionEligible ? "Broker approved" : decision?.marketEligible ? "Market eligible · broker checks pending" : "Blocked / awaiting evidence")}
    </dl>
    <div className="mt-4 text-xs"><h3 className="font-semibold">Decision reasons</h3><ul className="mt-2 space-y-1 text-muted-foreground">{(decision ? decision.reasons.length ? decision.reasons : decision.evidence.slice(0, 8) : ["No real closed-candle scan recorded yet."]).map((reason) => <li key={reason}>{reason}</li>)}</ul></div>
    {decision?.unavailable.map((reason) => <p key={reason} className="mt-2 text-xs text-muted-foreground">{reason}</p>)}
    <label className="mt-4 flex max-w-xs items-center gap-3 text-xs">Planned risk budget (ZAR)<Input type="number" aria-label="Planned risk budget in ZAR" min={1} max={100} step={1} className="w-24 font-mono" value={prefs.currency === "ZAR" ? prefs.maxLoss : "100"} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value > 0 && value <= 100) smallAccount.set({ maxLoss: String(value), currency: "ZAR", lossCap: true }); }} /></label>
    <div className="mt-5 flex flex-wrap gap-2">
      {adminControls && <><Button variant="outline" size="sm" disabled={busy} onClick={() => changeLock(true)}><Ban className="size-4" />Stop new trades</Button><Button variant="outline" size="sm" disabled={busy || locked !== true} onClick={() => changeLock(false)}><ShieldCheck className="size-4" />Release entry lock</Button></>}
      <Button variant="outline" size="sm" disabled={!account || busy} onClick={refreshPositions}><RefreshCw className="size-4" />Read broker positions</Button>
      <Button variant="destructive" size="sm" disabled={!account || busy} onClick={() => setConfirmation("close-all")}><XCircle className="size-4" />Close all positions</Button>
      <Button variant="outline" size="sm" disabled={!account || busy} onClick={() => setConfirmation("cancel-pending")}><Ban className="size-4" />Cancel pending orders</Button>
    </div>
    {confirmation && <div role="alertdialog" aria-label="Confirm broker emergency action" className="mt-3 rounded-lg border border-destructive p-3 text-sm"><p>{confirmation === "close-all" ? "Close every open position on the connected account, including trades placed outside AlgoVault?" : "Cancel every pending order on the connected account?"}</p><div className="mt-3 flex gap-2"><Button variant="destructive" disabled={busy} onClick={confirmEmergency}>Confirm request</Button><Button variant="outline" disabled={busy} onClick={() => setConfirmation(null)}>Keep positions</Button></div></div>}
    {notice && <p role="status" className="mt-3 text-xs text-muted-foreground">{notice}</p>}
    {positions && <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr>{["Ticket", "Instrument", "Entry", "SL", "TP", "Floating P/L (account currency)"].map((label) => <th key={label} className="whitespace-nowrap border-b border-border p-2">{label}</th>)}</tr></thead><tbody>{positions.map((p) => <tr key={p.ticket}><td className="p-2">{p.ticket}</td><td className="p-2">{p.symbol}</td><td className="p-2">{number(p.openPrice)}</td><td className="p-2">{number(p.sl)}</td><td className="p-2">{number(p.tp)}</td><td className="p-2">{number(p.profit)}</td></tr>)}</tbody></table>{positions.length === 0 && <p className="py-3 text-xs">Broker reports no open orders or positions.</p>}</div>}
    <div className="mt-5 flex gap-2 text-xs text-muted-foreground"><ShieldAlert className="size-4 shrink-0" /><p>Planned risk stays below R120; gaps, slippage and execution failures can exceed it. Evidence scores are not win probabilities. Configuration variants are not independently proven profitable strategies.</p></div>
    <p className="mt-2 text-xs text-muted-foreground">Demo and live validation: unverified. Unattended trailing, partial exits, broker-history reconciliation and calibrated learning are not active; broker-side SL/TP remain the protection.</p>
  </section>;
}

export function TradingOmegaPanel() {
  const decisions = useOmegaDecisions();
  const latest = Object.values(decisions).sort((a, b) => b.timestamp - a.timestamp)[0];
  return <OmegaPanel decision={latest} />;
}