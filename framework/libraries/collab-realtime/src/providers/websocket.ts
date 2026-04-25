/** WebSocket provider — the server-of-record live sync layer.
 *
 *  Wraps `y-websocket`. Every client of a room connects to the same WS
 *  endpoint; the server is responsible for fan-out and persistence. Auth
 *  token is appended as a query parameter so it survives upgrade negotiation
 *  on most reverse proxies; servers SHOULD also validate via cookie for
 *  same-origin browser sessions. */

import type * as Y from "yjs";
import type {
  AwarenessState,
  CollabProvider,
  Presence,
  ProviderStatus,
} from "../types";

export interface WebsocketProviderOptions {
  doc: Y.Doc;
  /** wss:// or ws:// endpoint. Path is appended with the room name. */
  endpoint: string;
  /** Room name unique per tenant + record. */
  roomName: string;
  /** Bearer token. Appended as `?token=…` to the WS URL. */
  authToken?: string;
  /** Awareness throttle in ms. Default 50ms. */
  awarenessThrottleMs?: number;
}

export class WebsocketProvider implements CollabProvider {
  readonly id: string;
  readonly doc: Y.Doc;
  status: ProviderStatus = "disconnected";

  private readonly opts: WebsocketProviderOptions;
  private inner: {
    awareness: {
      setLocalStateField: (k: string, v: unknown) => void;
      getStates: () => Map<number, unknown>;
      on: (event: string, cb: (...args: unknown[]) => void) => void;
      off: (event: string, cb: (...args: unknown[]) => void) => void;
    };
    on: (event: string, cb: (...args: unknown[]) => void) => void;
    off: (event: string, cb: (...args: unknown[]) => void) => void;
    disconnect: () => void;
    connect: () => void;
    destroy: () => void;
    wsconnected: boolean;
    synced: boolean;
  } | null = null;
  private statusCbs = new Set<(s: ProviderStatus) => void>();
  private awarenessCbs = new Set<(p: readonly Presence[]) => void>();

  constructor(opts: WebsocketProviderOptions) {
    this.doc = opts.doc;
    this.opts = opts;
    this.id = `websocket:${opts.roomName}`;
  }

  async connect(): Promise<void> {
    if (this.inner) return;
    if (typeof WebSocket === "undefined") {
      // Pure Node tests don't carry a browser WS — degrade.
      this.transitionTo("disconnected");
      return;
    }
    const mod = await import("y-websocket");
    this.transitionTo("connecting");
    const params: Record<string, string> = {};
    if (this.opts.authToken) params.token = this.opts.authToken;
    const provider = new mod.WebsocketProvider(
      this.opts.endpoint,
      this.opts.roomName,
      this.doc,
      { params },
    );
    this.inner = provider as unknown as typeof this.inner;

    provider.on("status", (e: { status: string }) => {
      switch (e.status) {
        case "connecting": this.transitionTo("connecting"); break;
        case "connected": this.transitionTo("connected"); break;
        case "disconnected": this.transitionTo("disconnected"); break;
        default: break;
      }
    });
    provider.on("sync", (synced: boolean) => {
      this.transitionTo(synced ? "synced" : "syncing");
    });
    provider.awareness.on("change", () => this.fireAwareness());
  }

  async disconnect(): Promise<void> {
    if (!this.inner) return;
    this.inner.disconnect();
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
    if (!this.inner) return;
    if (state.user) this.inner.awareness.setLocalStateField("user", state.user);
    if (state.cursor !== undefined)
      this.inner.awareness.setLocalStateField("cursor", state.cursor);
    if (state.selection !== undefined)
      this.inner.awareness.setLocalStateField("selection", state.selection);
    this.inner.awareness.setLocalStateField("lastSeen", Date.now());
  }

  getAwareness(): readonly Presence[] {
    if (!this.inner) return [];
    const out: Presence[] = [];
    for (const [clientId, raw] of this.inner.awareness.getStates()) {
      const s = raw as Partial<AwarenessState>;
      if (!s.user) continue;
      out.push({
        clientId,
        state: {
          user: s.user,
          cursor: s.cursor,
          selection: s.selection,
          lastSeen: s.lastSeen ?? Date.now(),
        },
      });
    }
    return out;
  }

  onAwareness(cb: (p: readonly Presence[]) => void): () => void {
    this.awarenessCbs.add(cb);
    cb(this.getAwareness());
    return () => this.awarenessCbs.delete(cb);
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
