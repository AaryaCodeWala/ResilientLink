// server/incidentlog.js
// Append-only JSON audit log. POC deviation from PostgreSQL (zero-setup, fully offline).
// Every node-join/leave, topology change, operator command (M4) and convergence event is
// appended with a timestamp so the demo has a tamper-evident-ish incident record.

import fs from "node:fs";

export class IncidentLog {
  constructor(file) {
    this.file = file;
    this.entries = [];
    try {
      if (fs.existsSync(file)) {
        this.entries = JSON.parse(fs.readFileSync(file, "utf8"));
        if (!Array.isArray(this.entries)) this.entries = [];
      }
    } catch {
      this.entries = [];
    }
    this._dirty = false;
    this._timer = setInterval(() => this.flush(), 1000);
    if (this._timer.unref) this._timer.unref();
  }

  append(entry) {
    const rec = { ts: Date.now(), iso: new Date().toISOString(), ...entry };
    this.entries.push(rec);
    this._dirty = true;
    return rec;
  }

  flush() {
    if (!this._dirty) return;
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.entries, null, 2));
      this._dirty = false;
    } catch (e) {
      console.error("[incidentlog] write failed:", e.message);
    }
  }

  recent(n = 50) {
    return this.entries.slice(-n);
  }
}
