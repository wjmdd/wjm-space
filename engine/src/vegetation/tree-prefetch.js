import { paintSnapshot } from '../rock-paint.js';
import { Vector3 } from '../../vendor/three.core.js';

// The wood round a place nobody has been to yet takes one thread seven seconds,
// and a ship comes down to it in less.
const hands = field => field.wood
  ? Math.min(3, Math.max(1, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 6))) : 1;

// Only the foreground consumes the plan and publishes its distance-sorted
// prefix. A late worker can warm the cache, never replace a visible field.
export class TreePrefetch {
  constructor(field, planet, spawn = null, count = spawn ? 1 : hands(field)) {
    this.field = field;
    this.lanes = [];
    this.grass = !field.wood && !field.shrub;
    try {
      const url = new URL('./tree-cell-worker.js', import.meta.url);
      url.search = new URL(import.meta.url).search;
      const { kinds, rain, room } = planet.flora?.trees ?? {};
      const snapshot = planet.createGridSnapshot();
      if (this.grass) {
        const { r, g, b } = planet.flora.grassTint;
        snapshot.grass = { paint: paintSnapshot(planet), tint: { r, g, b } };
      }
      snapshot.material.pal.slopeLo = planet.pal.slopeLo;
      snapshot.material.pal.slopeHi = planet.pal.slopeHi;
      for (let i = 0; i < count; i++) {
        const worker = spawn ? spawn(url) : new Worker(url, { type: 'module' });
        const lane = { worker, batches: [] };
        this.lanes.push(lane);
        worker.onerror = event => { event.preventDefault(); this.stop(); };
        worker.onmessageerror = () => this.stop();
        worker.onmessage = ({ data }) => this.receive(lane, data);
        worker.postMessage({ snapshot, size: field.size, shrub: field.shrub, stride: field.stride, trees: {
          kinds: kinds?.map(kind => kind && { share: kind.share, rain: kind.rain }), rain: !!rain, room,
        } });
      }
    } catch { this.stop(); }
  }

  pump(job, contactReach) {
    if (!this.lanes.length || !job?.plan || job.settling) return;
    // Bound cache probes on long runs of resident cells during flight.
    const first = Math.max(job.ahead || 0, job.index + (this.grass ? 0 : 8));
    const end = Math.min(job.plan.length, first + (this.grass ? 1024 : 2048));
    // Keep the workers busy while the render thread compiles or draws.
    // Each answers in order. Never wait for its next result.
    while (this.lanes.length) {
      const lane = this.lanes.reduce((a, b) => b.batches.length < a.batches.length ? b : a);
      if (lane.batches.length >= 6 || !this.enqueue(lane, job, contactReach, end)) break;
    }
  }

  enqueue(lane, job, contactReach, end) {
    const field = this.field;
    // Grass cells are cheap to discover but expensive to place against
    // the soil. Send the nearest roots first, in short batches.
    const cells = [];
    const limit = this.grass ? 48 : 256;
    let i = Math.max(job.ahead || 0, job.index + (this.grass ? 0 : 8));
    while (i < end && cells.length < limit) {
      const cell = job.plan[i++];
      const cached = field.cache.get(cell.key);
      if (cached === undefined || (cached && !cached.contact && cell.distance <= contactReach)) cells.push(cell);
      if (cells.length >= (this.grass ? 12 : 48) && cell.distance <= contactReach) break;
    }
    job.ahead = i;
    if (!cells.length) return false;
    // Discovery records are recycled on a new pass. A late reply may
    // still warm the cache, but must use the original planet-fixed keys.
    lane.batches.push({ job, cells: this.grass ? cells.map(c => c.key) : cells, contactReach });
    try { lane.worker.postMessage({ cells, contactReach, density: field.shrub ? field.shrubDensity : field.rootDensity }); }
    catch { this.stop(); }
    return true;
  }

  receive(lane, results) {
    if (!lane.batches.length) return;
    const { job, cells, contactReach } = lane.batches.shift();
    const field = this.field;
    // (what was asked for from another place in the same wood is as good here)
    if (field.prefetch && field.prefetch !== this) return;
    if (!field.job || (field.job !== job && !field.wood && !this.grass)) return;
    if (!Array.isArray(results) || results.length !== cells.length) return this.stop();
    for (let i = 0; i < cells.length; i++) {
      const key = this.grass ? cells[i] : cells[i].key;
      const saved = results[i];
      const cached = field.cache.get(key);
      if (cached !== undefined) {
        if (cached && saved?.contact) cached.contact ??= saved.contact;
        continue;
      }
      if (saved) saved.origin = new Vector3().copy(saved.origin);
      field.cache.set(key, saved);
    }
    this.pump(field.job, contactReach);
  }

  stop() {
    for (const lane of this.lanes) {
      lane.batches.length = 0;
      lane.worker.terminate();
    }
    this.lanes.length = 0;
  }
}
