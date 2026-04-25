/** REST snapshot/fallback provider.
 *
 *  When neither IndexedDB persistence nor a live socket transport is
 *  available (server-side rendering, smoke-tests, restricted networks),
 *  we still want load + save semantics. This provider:
 *
 *   - GETs `${restEndpoint}/snapshot/${roomName}` once at connect to seed the doc
 *   - Periodically POSTs `${restEndpoint}/snapshot/${roomName}` with the encoded
 *     state, debounced
 *   - Issues no real-time fan-out — clients will see other people's edits
 *     only after their own next save round-trip and refresh
 *
 *  Always-on as a safety net even when WebSocket is connected; if WS goes
 *  down we still durably persist via REST. */

import * as Y from "yjs";
import type {
  AwarenessState,
  CollabProvider,
  Presence,
  ProviderStatus,
} from "../types";

export interface RestFallbackOptions {
  doc: Y.Doc;
  /** Base URL — e.g. `https://api.acme.app/api/collab`. */
  endpoint: string;
  roomName: string;
  authToken?: string;
  /** Save debounce in ms. Default 1500. */
  saveDebounceMs?: number;
  fetchImpl?: typeof fetch;
}

export class RestFallbackProvider implements CollabProvider {
  readonly id: string;
  readonly doc: Y.Doc;
  status: ProviderStatus = "disconnected";

  private readonly opts: RestFallbackOptions;
  private readonly fetchImpl: typeof fetch;
  private statusCbs = new Set<(s: ProviderStatus) => void>();
  private awarenessCbs = new Set<(p: readonly Presence[]) => void>();
  private localPresence: Presence | null = null;
  private docUpdateHandler: (update: Uint8Array, origin: unknown) => void = () => undefined;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(opts: RestFallbackOptions) {
    this.doc = opts.doc;
    this.opts = opts;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.id = `rest:${opts.roomName}`;
  }

  async connect(): Promise<void> {
    if (this.destroyed) throw new Error("provider destroyed");
    this.transitionTo("connecting");
    try {
      const res = await this.fetchImpl(this.url("snapshot"), {
        headers: this.headers(),
      });
      if (res.ok) {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > 0) Y.applyUpdate(this.doc, buf);
      }
      this.transitionTo("synced");
    } catch (err) {
      this.transitionTo("error");
      void err;
      return;
    }
    this.docUpdateHandler = () => this.scheduleSave();
    this.doc.on("update", this.docUpdateHandler);
  }

  async disconnect(): Promise<void> {
    this.doc.off("update", this.docUpdateHandler);
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      // Final flush.
      await this.saveNow().catch(() => undefined);
    }
    this.transitionTo("disconnected");
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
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
        cursor: state.cursor,
        selection: state.selection,
        lastSeen: Date.now(),
      },
    };
    this.awarenessCbs.forEach((cb) => cb([this.localPresence!]));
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

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    const debounce = this.opts.saveDebounceMs ?? 1500;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow().catch(() => this.transitionTo("error"));
    }, debounce);
  }

  private async saveNow(): Promise<void> {
    const update = Y.encodeStateAsUpdate(this.doc);
    this.transitionTo("syncing");
    const res = await this.fetchImpl(this.url("snapshot"), {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/octet-stream" },
      body: update,
    });
    if (!res.ok) throw new Error(`snapshot save failed: ${res.status}`);
    this.transitionTo("synced");
  }

  private url(action: "snapshot"): string {
    const base = this.opts.endpoint.replace(/\/+$/, "");
    return `${base}/${action}/${encodeURIComponent(this.opts.roomName)}`;
  }

  private headers(): Record<string, string> {
    return this.opts.authToken
      ? { Authorization: `Bearer ${this.opts.authToken}` }
      : {};
  }

  private transitionTo(s: ProviderStatus): void {
    this.status = s;
    this.statusCbs.forEach((cb) => cb(s));
  }
}
