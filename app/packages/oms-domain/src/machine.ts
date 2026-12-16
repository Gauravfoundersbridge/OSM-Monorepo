/**
 * Minimal status-machine engine (stands in for Spec 0 §7 until that spec arrives).
 * A machine is a list of actions; each action moves from one of several states to one state,
 * optionally behind guards that return a refusal reason in plain words.
 */

/** Returns null when the guard passes, or the reason the action is refused. */
export type Guard<C> = (context: C, from: string) => string | null;

export interface TransitionDef<S extends string, A extends string, C> {
  action: A;
  from: readonly S[];
  to: S;
  /** Human label for buttons and history ("Confirm", "Hold"). */
  label: string;
  /** The caller must pass a reason (history and audit). */
  requiresReason?: boolean;
  guards?: readonly Guard<C>[];
}

export interface MachineDef<S extends string, A extends string, C> {
  name: string;
  states: readonly S[];
  /** States with no way out. */
  terminal: readonly S[];
  transitions: readonly TransitionDef<S, A, C>[];
}

export type TransitionResult<S extends string> =
  { ok: true; from: S; to: S } | { ok: false; from: S; reason: string };

export interface ActionAvailability<A extends string> {
  action: A;
  label: string;
  enabled: boolean;
  /** Why the action is disabled; absent when enabled. */
  reason?: string;
}

export function defineMachine<S extends string, A extends string, C>(
  def: MachineDef<S, A, C>,
): MachineDef<S, A, C> {
  const states = new Set<string>(def.states);
  const actions = new Set<string>();
  for (const t of def.transitions) {
    if (actions.has(t.action)) throw new Error(`${def.name}: action ${t.action} declared twice`);
    actions.add(t.action);
    if (!states.has(t.to))
      throw new Error(`${def.name}: ${t.action} goes to unknown state ${t.to}`);
    for (const f of t.from) {
      if (!states.has(f))
        throw new Error(`${def.name}: ${t.action} starts from unknown state ${f}`);
      if (def.terminal.includes(f)) {
        throw new Error(`${def.name}: ${t.action} leaves terminal state ${f}`);
      }
    }
  }
  return def;
}

const humanise = (state: string) => state.replace(/_/g, ' ');

/** Decides whether `action` may run from `from`; never throws for a refused transition. */
export function transition<S extends string, A extends string, C>(
  machine: MachineDef<S, A, C>,
  from: S,
  action: A,
  context: C,
  reason?: string,
): TransitionResult<S> {
  const def = machine.transitions.find((t) => t.action === action);
  if (!def) return { ok: false, from, reason: `Unknown action "${action}".` };
  if (!def.from.includes(from)) {
    return {
      ok: false,
      from,
      reason: `${def.label} is not possible when the ${machine.name} is ${humanise(from)}.`,
    };
  }
  if (def.requiresReason && !reason?.trim()) {
    return { ok: false, from, reason: `${def.label} needs a reason.` };
  }
  for (const guard of def.guards ?? []) {
    const refusal = guard(context, from);
    if (refusal) return { ok: false, from, reason: refusal };
  }
  return { ok: true, from, to: def.to };
}

/**
 * Every action that starts from `from`, enabled or not, for an action bar.
 * Reason-required actions are reported as enabled when their guards pass (the UI asks for the reason).
 */
export function availableActions<S extends string, A extends string, C>(
  machine: MachineDef<S, A, C>,
  from: S,
  context: C,
): ActionAvailability<A>[] {
  return machine.transitions
    .filter((t) => t.from.includes(from))
    .map((t) => {
      const refusal = (t.guards ?? []).map((g) => g(context, from)).find((r) => r !== null);
      return refusal
        ? { action: t.action, label: t.label, enabled: false, reason: refusal }
        : { action: t.action, label: t.label, enabled: true };
    });
}
