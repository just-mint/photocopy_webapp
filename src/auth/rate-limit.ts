export interface RateLimitCheck {
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
}

export class PinRateLimiter {
  private readonly attempts = new Map<string, number[]>();

  constructor(
    private readonly maxAttempts: number = 5,
    private readonly windowMs: number = 15 * 60 * 1000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private prune(key: string, currentMs: number): number[] {
    const cutoff = currentMs - this.windowMs;
    const recent = (this.attempts.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      this.attempts.delete(key);
    } else {
      this.attempts.set(key, recent);
    }
    return recent;
  }

  check(key: string): RateLimitCheck {
    const currentMs = this.now();
    const recent = this.prune(key, currentMs);
    if (recent.length < this.maxAttempts) {
      return {
        allowed: true,
        remainingAttempts: this.maxAttempts - recent.length,
        retryAfterSeconds: 0,
      };
    }

    const oldestTs = recent[0];
    const retryAfterMs = Math.max(0, oldestTs + this.windowMs - currentMs);
    return {
      allowed: false,
      remainingAttempts: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  }

  recordFailure(key: string): void {
    const currentMs = this.now();
    const recent = this.prune(key, currentMs);
    recent.push(currentMs);
    this.attempts.set(key, recent);
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

export const pinRateLimiter = new PinRateLimiter();
