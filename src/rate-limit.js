'use strict';

class FixedWindowRateLimiter {
  constructor(limit, windowMs = 60_000, clock = () => Date.now()) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.clock = clock;
    this.buckets = new Map();
  }

  consume(key) {
    const now = this.clock();
    const bucketStart = Math.floor(now / this.windowMs) * this.windowMs;
    const current = this.buckets.get(key);
    const bucket = !current || current.bucketStart !== bucketStart
      ? { bucketStart, count: 0 }
      : current;
    bucket.count += 1;
    this.buckets.set(key, bucket);
    return {
      allowed: bucket.count <= this.limit,
      remaining: Math.max(0, this.limit - bucket.count),
      resetAt: new Date(bucketStart + this.windowMs).toISOString()
    };
  }
}

module.exports = { FixedWindowRateLimiter };
