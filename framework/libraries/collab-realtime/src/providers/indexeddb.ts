/** IndexedDB persistence — the offline-first layer.
 *
 *  Every editor session opens this provider first so the doc is fully
 *  loaded from local cache before the live transport reconciles. Survives
 *  page reloads, tab close, transient backend outages.
 *
 *  Wraps `y-indexeddb`. Awareness is local-only (the user sees their own
 *  cursor only). No-op on Node — falls back to in-memory state. */

import * as Y from "yjs";
import type {
  AwarenessState,
  CollabProvider,
  Presence,
  ProviderStatus,
} from "../types";

export interface IndexeddbProviderOptions {
  doc: Y.Doc;
  /** Database/room name. Recommend `${tenantId}:${resource}/${recordId}`. */
  roomName: string;
}

export class IndexeddbProvider implements CollabProvider {
  readonly id: string;
  readonly doc: Y.Doc;
  status: ProviderStatus = "disconnected";

  private readonly roomName: string;
  private inner: { destroy: () => void; whenSynced: Promise<void> } | null = null;
  private statusCbs = new Set<(s: ProviderStatus) => void>();
  private awarenessCbs = new Set<(p: readonly Presence[]) => void>();
  private localPresence: Presence | null = null;

  constructor(opts: IndexeddbProviderOptions) {
    this.doc = opts.doc;
    this.roomName = opts.roomName;
    this.id = `indexeddb:${opts.roomName}`;
  }

  async connect(): Promise<void> {
    if (this.inner) return;
    if (typeof indexedDB === "undefined") {
      // Server-side or unsupported environment — degrade silently.
      this.transitionTo("connected");
      return;
    }
    // Late-import so this module is safe in pure-Node test runners.
    const mod = await import("y-indexeddb");
    this.transitionTo("connecting");
    const provider = new mod.IndexeddbPersistence(this.roomName, this.doc);
    this.inner = provider as unknown as typeof this.inner;
    this.transitionTo("syncing");
    await provider.whenSynced;
    this.transitionTo("synced");
  }

  async disconnect(): Promise<void> {
    if (!this.inner) return;
    this.inner.destroy();
    this.inner = null;
    this.transitionTo("disconnected");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this.statusCbs.clear();
    this.awarenessCbs.clear();
  }

  onStatus(cb: (s: ProviderStatus) => void): () => void {
    this.statusCbs.add(cb);
    cb(this.status);
    return () => this.statusCbs.delete(cb);
  }

  setAwareness(state: Partial<AwarenessState>): void {
    if (!state.user) return;
    this.localPresence = {
      clientId: this.doc.clientID,
      state: {
        user: state.user,
        cursor: state.cursor ?? this.localPresence?.state.cursor,
        selection: state.selection ?? this.localPresence?.state.selection,
        lastSeen: Date.now(),
      },
    };
    this.fireAwareness();
  }

  getAwareness(): readonly Presence[] {
    return this.localPresence ? [this.localPresence] : [];
  }

  onAwareness(cb: (p: readonly Presence[]) => void): () => void {
    this.awarenessCbs.add(cb);
    cb(this.getAwareness());
    return () => this.awarenessCbs.delete(cb);
  }

  async snapshot(): Promise<Uint8Array | null> {
    return Y.encodeStateAsUpdate(this.doc);
  }

  private transitionTo(s: ProviderStatus): void {
    this.status = s;
    this.statusCbs.forEach((cb) => cb(s));
  }

  private fireAwareness(): void {
    const list = this.getAwareness();
    this.awarenessCbs.forEach((cb) => cb(list));
  }
}
