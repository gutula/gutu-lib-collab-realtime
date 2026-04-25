/** A `CollabRoom` ties a `Y.Doc` to one or more providers and exposes the
 *  surface every editor plugin needs:
 *
 *    - `doc`: the Yjs document the editor renders against
 *    - `connect()` / `disconnect()` / `destroy()` lifecycle
 *    - awareness routing (one combined cursor list across providers)
 *    - status (worst of all providers)
 *    - persistent snapshots via the storage adapter for hard recovery
 *
 *  Editors don't talk to providers directly — they ask `roomManager.open()`
 *  for a room and use only that handle.
 */

import * as Y from "yjs";
import type {
  AwarenessState,
  CollabProvider,
  Presence,
  ProviderStatus,
  RoomId,
} from "./types";
import { roomIdToString } from "./types";

export interface RoomOptions {
  /** Initial doc state (e.g. last persisted snapshot). */
  initialState?: Uint8Array;
  /** GC tombstones aggressively. Default true; set false for long-history
   *  audit-grade docs. */
  gc?: boolean;
}

export class CollabRoom {
  readonly id: RoomId;
  readonly doc: Y.Doc;
  private readonly providers: CollabProvider[] = [];
  private statusListeners = new Set<(s: ProviderStatus) => void>();
  private awarenessListeners = new Set<(p: readonly Presence[]) => void>();
  private destroyed = false;
  private connectedFlag = false;

  constructor(id: RoomId, opts: RoomOptions = {}) {
    this.id = id;
    this.doc = new Y.Doc({ gc: opts.gc ?? true });
    if (opts.initialState && opts.initialState.byteLength > 0) {
      Y.applyUpdate(this.doc, opts.initialState);
    }
  }

  attachProvider(p: CollabProvider): void {
    if (this.destroyed) throw new Error("CollabRoom destroyed");
    this.providers.push(p);
    p.onStatus(() => {
      const merged = this.computeStatus();
      this.statusListeners.forEach((cb) => cb(merged));
    });
    p.onAwareness((presences) => {
      const merged = this.computeAwareness();
      void presences;
      this.awarenessListeners.forEach((cb) => cb(merged));
    });
  }

  async connect(): Promise<void> {
    if (this.destroyed) throw new Error("CollabRoom destroyed");
    if (this.connectedFlag) return;
    await Promise.all(this.providers.map((p) => p.connect().catch(() => undefined)));
    this.connectedFlag = true;
  }

  async disconnect(): Promise<void> {
    if (!this.connectedFlag) return;
    await Promise.all(this.providers.map((p) => p.disconnect().catch(() => undefined)));
    this.connectedFlag = false;
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    await Promise.all(this.providers.map((p) => p.destroy().catch(() => undefined)));
    this.statusListeners.clear();
    this.awarenessListeners.clear();
    this.doc.destroy();
  }

  /** Worst-status across providers — `error` > `connecting` > `disconnected`
   *  > `syncing` > `synced` > `connected`. */
  get status(): ProviderStatus {
    return this.computeStatus();
  }

  private computeStatus(): ProviderStatus {
    if (this.providers.length === 0) return "disconnected";
    const order: ProviderStatus[] = [
      "error",
      "disconnected",
      "connecting",
      "syncing",
      "connected",
      "synced",
    ];
    let worst: ProviderStatus = "synced";
    let worstIdx = order.length - 1;
    for (const p of this.providers) {
      const idx = order.indexOf(p.status);
      if (idx >= 0 && idx < worstIdx) {
        worstIdx = idx;
        worst = p.status;
      }
    }
    return worst;
  }

  onStatus(cb: (s: ProviderStatus) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.status);
    return () => this.statusListeners.delete(cb);
  }

  setAwareness(state: Partial<AwarenessState>): void {
    this.providers.forEach((p) => p.setAwareness(state));
  }

  getAwareness(): readonly Presence[] {
    return this.computeAwareness();
  }

  private computeAwareness(): readonly Presence[] {
    const seen = new Map<number, Presence>();
    for (const p of this.providers) {
      for (const presence of p.getAwareness()) {
        // Last-write-wins on clientId — order matches provider precedence.
        seen.set(presence.clientId, presence);
      }
    }
    return [...seen.values()];
  }

  onAwareness(cb: (presences: readonly Presence[]) => void): () => void {
    this.awarenessListeners.add(cb);
    cb(this.getAwareness());
    return () => this.awarenessListeners.delete(cb);
  }

  /** Returns the first provider that produced a snapshot (typically the
   *  IndexedDB persistence layer or the REST fallback). */
  async snapshot(): Promise<Uint8Array | null> {
    for (const p of this.providers) {
      if (p.snapshot) {
        const snap = await p.snapshot();
        if (snap) return snap;
      }
    }
    // Fall back to encoding the live state of the doc.
    return Y.encodeStateAsUpdate(this.doc);
  }

  toString(): string {
    return `CollabRoom(${roomIdToString(this.id)} @ ${this.status})`;
  }
}
