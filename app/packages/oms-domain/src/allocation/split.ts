/**
 * Order split arithmetic (Build Spec 1 §6.1 "Partial stock: split into two orders"). Amounts are
 * integer paise; every share is rounded down except the last, which takes the remainder, so the
 * parts always add up to the whole.
 */

/** Splits `amount` in proportion to `weights`; the last part takes the rounding. */
export function prorate(amount: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const total = weights.reduce((sum, w) => sum + Math.max(0, w), 0);
  const parts: number[] = [];
  let given = 0;
  weights.forEach((weight, index) => {
    if (index === weights.length - 1) {
      parts.push(amount - given);
      return;
    }
    const share = total > 0 ? Math.floor((amount * Math.max(0, weight)) / total) : 0;
    parts.push(share);
    given += share;
  });
  return parts;
}

export interface SplitLineInput {
  orderLineId: string;
  /** Units still open on the line (ordered − cancelled). */
  openQty: number;
}

export interface SplitGroupInput {
  lines: { orderLineId: string; qty: number }[];
}

/**
 * Checks a manual split: at least two non-empty groups covering every open unit exactly once.
 * Returns plain-language problems; empty when valid.
 */
export function validateSplit(lines: SplitLineInput[], groups: SplitGroupInput[]): string[] {
  const errors: string[] = [];
  if (groups.length < 2) errors.push('A split needs at least two groups.');
  const open = new Map(lines.map((line) => [line.orderLineId, line.openQty]));
  const given = new Map<string, number>();
  groups.forEach((group, index) => {
    const units = group.lines.reduce((sum, line) => sum + line.qty, 0);
    if (units <= 0) errors.push(`Group ${index + 1} has no units.`);
    for (const line of group.lines) {
      if (!open.has(line.orderLineId))
        errors.push(`Line ${line.orderLineId} is not an open line of this order.`);
      if (!Number.isInteger(line.qty) || line.qty < 0)
        errors.push(`Group ${index + 1}: quantity must be a whole number.`);
      given.set(line.orderLineId, (given.get(line.orderLineId) ?? 0) + line.qty);
    }
  });
  for (const [lineId, qty] of open) {
    const placed = given.get(lineId) ?? 0;
    if (placed !== qty)
      errors.push(`Line ${lineId}: ${qty} open unit(s) but ${placed} placed in groups.`);
  }
  return [...new Set(errors)];
}

/**
 * Automatic split for partial stock: group 1 is what `available` (the best location's stock per
 * line) can serve, group 2 the remainder. Null when either group would be empty.
 */
export function autoSplitGroups(
  lines: SplitLineInput[],
  available: Map<string, number>,
): [SplitGroupInput, SplitGroupInput] | null {
  const first: SplitGroupInput = { lines: [] };
  const second: SplitGroupInput = { lines: [] };
  for (const line of lines) {
    const here = Math.min(line.openQty, Math.max(0, available.get(line.orderLineId) ?? 0));
    if (here > 0) first.lines.push({ orderLineId: line.orderLineId, qty: here });
    if (line.openQty - here > 0)
      second.lines.push({ orderLineId: line.orderLineId, qty: line.openQty - here });
  }
  return first.lines.length && second.lines.length ? [first, second] : null;
}
