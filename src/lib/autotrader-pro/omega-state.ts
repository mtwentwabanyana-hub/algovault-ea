import { useSyncExternalStore } from "react";
import type { OmegaDecision } from "./omega";
let decisions: Record<string, OmegaDecision> = {};
const empty: Record<string, OmegaDecision> = {};
const listeners = new Set<() => void>();
export function recordOmegaDecision(decision: OmegaDecision) {
  decisions = { ...decisions, [decision.instrument]: decision };
  listeners.forEach((listener) => listener());
}
export const useOmegaDecisions = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => decisions, () => empty);