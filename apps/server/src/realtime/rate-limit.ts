/**
 * A token bucket per key (user id): each request takes a token, and tokens refill steadily up to
 * the bucket's size. Allows short bursts while capping the sustained rate.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;

  /** `limit` requests per `windowMs`, sustained, with bursts of up to `limit`. 0 means no limit. */
  constructor(limit: number, windowMs: number, now: () => number = Date.now) {
    this.capacity = limit;
    this.refillPerMs = limit / windowMs;
    this.now = now;
  }

  /** Take a token for `key`. Returns false if the bucket is empty. */
  take(key: string): boolean {
    if (this.capacity <= 0) return true;
    const now = this.now();
    const bucket = this.buckets.get(key) ?? { tokens: this.capacity, at: now };
    bucket.tokens = Math.min(this.capacity, bucket.tokens + (now - bucket.at) * this.refillPerMs);
    bucket.at = now;
    this.buckets.set(key, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  /** Drop buckets that have refilled completely, since a full bucket is the same as none. */
  prune(): void {
    const now = this.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.tokens + (now - bucket.at) * this.refillPerMs >= this.capacity) {
        this.buckets.delete(key);
      }
    }
  }
}
