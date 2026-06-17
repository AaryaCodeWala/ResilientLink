// server/router.js
// Link-state graph with deterministic shortest-path next-hop computation.
// Pure ESM — used by the hub (medium truth) AND by every node (browser officer/MCP,
// headless repeater) which holds its own copy of the link-state DB.
//
// Metric: an ETX-like link cost. A perfect link costs 1.0; lossier/slower links cost more,
// so the router prefers reliable paths. Ties broken by lexicographic node id => deterministic.

export class Graph {
  constructor() {
    // adjacency: Map<nodeId, Map<neighborId, cost>>
    this.adj = new Map();
  }

  static etx(loss) {
    // Expected transmissions over a link with delivery ratio d = (1-loss).
    // ETX = 1 / (df * dr); assume symmetric so df = dr = (1-loss). Clamp to avoid Inf.
    const d = Math.max(0.05, 1 - (loss ?? 0));
    return 1 / (d * d);
  }

  ensure(node) {
    if (!this.adj.has(node)) this.adj.set(node, new Map());
  }

  // Add/replace an undirected link with a per-link loss (0..1) -> ETX cost.
  setLink(a, b, loss = 0) {
    this.ensure(a);
    this.ensure(b);
    const cost = Graph.etx(loss);
    this.adj.get(a).set(b, cost);
    this.adj.get(b).set(a, cost);
  }

  removeLink(a, b) {
    this.adj.get(a)?.delete(b);
    this.adj.get(b)?.delete(a);
  }

  removeNode(n) {
    this.adj.delete(n);
    for (const m of this.adj.values()) m.delete(n);
  }

  nodes() {
    return [...this.adj.keys()];
  }

  neighbors(n) {
    return [...(this.adj.get(n)?.keys() ?? [])];
  }

  // Replace entire topology from a serializable description {nodes:[], links:[[a,b,loss]]}.
  load(desc) {
    this.adj = new Map();
    for (const n of desc.nodes ?? []) this.ensure(n);
    for (const [a, b, loss] of desc.links ?? []) this.setLink(a, b, loss);
  }

  dump() {
    const links = [];
    const seen = new Set();
    for (const [a, m] of this.adj) {
      for (const [b, cost] of m) {
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // recover loss from cost: cost = 1/d^2 => d = 1/sqrt(cost) => loss = 1-d
        const d = 1 / Math.sqrt(cost);
        links.push([a, b, +(1 - d).toFixed(4)]);
      }
    }
    return { nodes: this.nodes(), links };
  }

  // Dijkstra from `src` -> returns {dist, prev} maps. Deterministic tie-break by id.
  dijkstra(src) {
    const dist = new Map();
    const prev = new Map();
    const visited = new Set();
    for (const n of this.adj.keys()) dist.set(n, Infinity);
    if (!this.adj.has(src)) return { dist, prev };
    dist.set(src, 0);

    while (visited.size < this.adj.size) {
      // pick unvisited node with smallest dist (ties -> smaller id)
      let u = null;
      let best = Infinity;
      for (const [n, d] of dist) {
        if (visited.has(n)) continue;
        if (d < best || (d === best && (u === null || n < u))) {
          best = d;
          u = n;
        }
      }
      if (u === null || best === Infinity) break;
      visited.add(u);
      for (const [v, cost] of this.adj.get(u)) {
        if (visited.has(v)) continue;
        const nd = best + cost;
        if (nd < dist.get(v) || (nd === dist.get(v) && u < (prev.get(v) ?? "￿"))) {
          dist.set(v, nd);
          prev.set(v, u);
        }
      }
    }
    return { dist, prev };
  }

  // Full shortest path src->dst as array of nodeIds, or null if unreachable.
  path(src, dst) {
    if (src === dst) return [src];
    const { dist, prev } = this.dijkstra(src);
    if (!prev.has(dst) || dist.get(dst) === Infinity) return null;
    const out = [dst];
    let cur = dst;
    while (cur !== src) {
      cur = prev.get(cur);
      if (cur === undefined) return null;
      out.push(cur);
    }
    return out.reverse();
  }

  // The next hop neighbor from `src` toward `dst`, or null if unreachable / already there.
  nextHop(src, dst) {
    const p = this.path(src, dst);
    if (!p || p.length < 2) return null;
    return p[1];
  }

  // All next-hops from `src` (routing table snapshot) -> Map<dst, nextHop>.
  routingTable(src) {
    const table = new Map();
    for (const dst of this.adj.keys()) {
      if (dst === src) continue;
      const nh = this.nextHop(src, dst);
      if (nh) table.set(dst, nh);
    }
    return table;
  }
}

// Stable fingerprint of a node's routing table — used to detect convergence.
export function routingFingerprint(graph, src) {
  const t = graph.routingTable(src);
  return [...t.entries()].sort().map(([d, n]) => `${d}>${n}`).join(",");
}
