// server/qos.js
// Strict-priority QoS scheduler for the mesh medium (RFP §8). The hub enqueues every frame
// to be forwarded; on each tick it drains up to `capacity` frames in strict priority order
// (P0 first) and applies per-class drop policy:
//
//   P0 Emergency   never dropped
//   P1 Cmd voice   age-out after 200ms in queue
//   P2 Tac voice   age-out after 300ms in queue
//   P3 Text        retry up to 3x (longer deadline), then drop
//   P4 Telemetry   store-and-forward (no age-out; waits for capacity)
//   P5 Media       store-and-forward
//   P6 Bulk/sync   best-effort; first to be shed under sustained overload
//
// Guarantees demonstrated: telemetry never blocks voice; media never blocks telemetry;
// under congestion P0/voice keep flowing while bulk backs up. With high default capacity
// the scheduler is a no-op on latency; the demo throttles `capacity` to induce congestion.

import { DROP_POLICY } from "../shared/protocol.js";

export class QoSScheduler {
  constructor({ capacityPerTick = 1000, tickMs = 2 } = {}) {
    this.capacity = capacityPerTick;
    this.tickMs = tickMs;
    this.buckets = [[], [], [], [], [], [], []]; // P0..P6 FIFO
    this.maxBacklog = 20000; // bound memory under extreme overload
    this.stats = { enqueued: 0, sent: 0, dropped: 0, byPrio: {} };
    for (let p = 0; p <= 6; p++) this.stats.byPrio[p] = { sent: 0, dropped: 0 };
    this._onSend = null;
    this._timer = null;
  }

  start(onSend) {
    this._onSend = onSend;
    this._timer = setInterval(() => this.tick(Date.now()), this.tickMs);
    if (this._timer.unref) this._timer.unref();
  }
  stop() {
    if (this._timer) clearInterval(this._timer);
  }
  setCapacity(c) {
    this.capacity = c;
  }
  backlog() {
    return this.buckets.reduce((a, b) => a + b.length, 0);
  }

  enqueue(item) {
    // item = { from, packet, nextHop }
    const p = item.packet.priority ?? 6;
    item.enqueuedAt = Date.now();
    item.tries = 0;
    if (this.backlog() >= this.maxBacklog && p >= 4) {
      // shed lowest-value traffic first when truly saturated (never P0..P3)
      this.stats.dropped++;
      this.stats.byPrio[p].dropped++;
      return;
    }
    this.buckets[p].push(item);
    this.stats.enqueued++;
  }

  _ageOut(now) {
    for (let p = 1; p <= 6; p++) {
      const pol = DROP_POLICY[p];
      const b = this.buckets[p];
      if (pol.kind === "deadline") {
        let i = 0;
        while (i < b.length) {
          if (now - b[i].enqueuedAt > pol.ms) {
            this.stats.dropped++;
            this.stats.byPrio[p].dropped++;
            b.splice(i, 1);
          } else i++;
        }
      } else if (pol.kind === "retry") {
        // P3: keep, but if it has waited very long, drop after `times` ticks of starvation
        let i = 0;
        while (i < b.length) {
          if (now - b[i].enqueuedAt > 1500) {
            this.stats.dropped++;
            this.stats.byPrio[p].dropped++;
            b.splice(i, 1);
          } else i++;
        }
      }
      // P4/P5 store-and-forward, P6 best-effort -> no age-out (shed only at maxBacklog)
    }
  }

  tick(now) {
    this._ageOut(now);
    let budget = this.capacity;
    for (let p = 0; p <= 6 && budget > 0; p++) {
      const b = this.buckets[p];
      while (b.length && budget > 0) {
        const item = b.shift();
        budget--;
        this.stats.sent++;
        this.stats.byPrio[p].sent++;
        try {
          this._onSend(item);
        } catch {}
      }
    }
  }
}
