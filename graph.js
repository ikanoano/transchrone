/* graph.js - Adjacency-list graph with binary-heap Dijkstra */

/* Build adjacency list from edge array.
   Each edge: { source, target, weight, ... }
   Returns Map<nodeId, [{ target, weight, ...rest }]> */
export function buildAdjacencyList(edges) {
  const adj = new Map();
  for (const { source, target, weight, ...rest } of edges) {
    let srcList = adj.get(source);
    if (!srcList) adj.set(source, srcList = []);
    srcList.push({ target, weight, ...rest });
    let tgtList = adj.get(target);
    if (!tgtList) adj.set(target, tgtList = []);
    tgtList.push({ target: source, weight, ...rest });
  }
  return adj;
}

/* Dijkstra's algorithm with binary min-heap.
   sources: array of { id, dist } (allows multiple start nodes with initial distances).
   Returns { dist: Map<nodeId, distance>, prev: Map<nodeId, predecessorId> }. */
export function dijkstra(adj, sources) {
  const dist = new Map();
  const prev = new Map();
  const heap = new MinHeap();

  for (const { id, dist: d } of sources) {
    dist.set(id, d);
    heap.push(d, id);
  }

  while (heap.size > 0) {
    const { key: d, value: u } = heap.pop();
    if (d > dist.get(u)) continue;
    const neighbors = adj.get(u);
    if (!neighbors) continue;
    for (const edge of neighbors) {
      const nd = d + edge.weight;
      const old = dist.get(edge.target);
      if (old === undefined || nd < old) {
        dist.set(edge.target, nd);
        prev.set(edge.target, u);
        heap.push(nd, edge.target);
      }
    }
  }
  return { dist, prev };
}

/* Binary min-heap keyed by numeric priority */
class MinHeap {
  constructor() { this.data = []; }
  get size() { return this.data.length; }

  push(key, value) {
    this.data.push({ key, value });
    this._up(this.data.length - 1);
  }

  pop() {
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0) {
      this.data[0] = last;
      this._down(0);
    }
    return top;
  }

  _up(i) {
    const d = this.data;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (d[p].key <= d[i].key) break;
      [d[p], d[i]] = [d[i], d[p]];
      i = p;
    }
  }

  _down(i) {
    const d = this.data;
    const n = d.length;
    while (true) {
      let min = i;
      const l = 2 * i + 1, r = 2 * i + 2;
      if (l < n && d[l].key < d[min].key) min = l;
      if (r < n && d[r].key < d[min].key) min = r;
      if (min === i) break;
      [d[min], d[i]] = [d[i], d[min]];
      i = min;
    }
  }
}
