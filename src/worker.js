'use strict';

const crypto = require('node:crypto');
const { signPayload } = require('./crypto');

function retryDelayMs(attempt) {
  const base = Math.min(60_000, 1000 * (2 ** Math.max(0, attempt - 1)));
  const jitter = Math.floor(base * 0.2 * Math.random());
  return base + jitter;
}

class DeliveryWorker {
  constructor(database, config, options = {}) {
    this.database = database;
    this.config = config;
    this.owner = options.owner || `worker-${crypto.randomUUID()}`;
    this.fetch = options.fetch || globalThis.fetch;
    this.running = false;
    this.timer = null;
  }

  async tick() {
    const now = new Date();
    const jobs = this.database.claimEvents(
      this.owner,
      this.config.workerConcurrency,
      new Date(now.getTime() + this.config.leaseMs).toISOString(),
      now.toISOString()
    );
    await Promise.all(jobs.map((job) => this.deliver(job)));
    return jobs.length;
  }

  async deliver(job) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({
      id: job.id,
      type: job.event_type,
      createdAt: job.created_at,
      payload: JSON.parse(job.payload_json)
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);
    try {
      const response = await this.fetch(job.target_url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'multitenant-webhook-hub/1.0',
          'x-webhook-id': job.id,
          'x-webhook-timestamp': timestamp,
          'x-webhook-signature': `sha256=${signPayload(job.signing_secret, timestamp, body)}`
        },
        body,
        signal: controller.signal
      });
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      this.database.markDelivered(job.id, response.status, new Date().toISOString());
    } catch (error) {
      const nextAttempt = job.attempts + 1;
      const dead = nextAttempt >= job.max_attempts;
      this.database.markFailed(job.id, {
        status: dead ? 'dead' : 'retry',
        nextAttemptAt: new Date(Date.now() + retryDelayMs(nextAttempt)).toISOString(),
        error: error.name === 'AbortError' ? '请求超时' : error.message,
        responseStatus: error.status || null,
        now: new Date().toISOString()
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      if (!this.running) return;
      try {
        const count = await this.tick();
        this.timer = setTimeout(loop, count > 0 ? 10 : this.config.workerPollMs);
      } catch (error) {
        console.error('工作器轮询失败：', error);
        this.timer = setTimeout(loop, this.config.workerPollMs);
      }
    };
    loop();
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }
}

module.exports = { DeliveryWorker, retryDelayMs };
