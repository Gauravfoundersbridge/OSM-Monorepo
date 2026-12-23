/** Crockford base32, as ULIDs use it (no I, L, O, U). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = -1;
let lastRandom: number[] = [];

/**
 * A ULID (26 chars: 10 for the time in ms, 16 random) made on the device. It is the outbox
 * key and the server's idempotency key (`client_event_id`, task.md §11 Offline).
 *
 * Monotonic: ids made in the same millisecond increase (the random part is incremented), so
 * the outbox, which is read in key order, keeps the order things were done in. The server
 * breaks `occurred_at` ties by position in the batch, which is that order.
 */
export function ulid(now: number = Date.now()): string {
  let t = Math.floor(now);
  let random: number[];
  if (t <= lastTime && lastRandom.length) {
    t = lastTime;
    random = [...lastRandom];
    for (let i = random.length - 1; i >= 0; i--) {
      if (random[i] < 31) {
        random[i]++;
        break;
      }
      random[i] = 0;
    }
  } else {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    // Leave headroom in the first digit so increments don't wrap within one millisecond.
    random = [...bytes].map((b, i) => (i === 0 ? b % 16 : b % 32));
  }
  lastTime = t;
  lastRandom = random;

  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  return time + random.map((d) => ALPHABET[d]).join('');
}

/** The creation time encoded in a ULID (ms since epoch). */
export function ulidTime(id: string): number {
  let t = 0;
  for (const ch of id.slice(0, 10)) t = t * 32 + ALPHABET.indexOf(ch);
  return t;
}
