/** Realtime-collaboration shared types.
 *
 *  Both Univer (sheets/docs/slides) and BlockSuite (Notion-pages, whiteboard)
 *  use Yjs CRDT under the hood. We expose one neutral facade so plugin code
 *  doesn't have to care which editor is on the other side, and so swapping
 *  the transport (websocket / webrtc / indexeddb-only / rest-fallback) is
 *  a configuration change, not a code change.
 */

import type * as Y from "yjs";

/** Transport-agnostic identifier for a collaborative document. Maps 1:1 to
 *  a `Y.Doc` instance and to a row in our content table. */
export interface RoomId {
  /** Tenant-scoped resource id — `spreadsheet.workbook`, `document.page`,
   *  `whiteboard.canvas`, etc. */
  resource: string;
  /** Concrete record id within the resource. */
  recordId: string;
  /** Optional sub-room (e.g. a per-comment-thread Y.Doc). */
  subKey?: string;
}

export function roomIdToString(id: RoomId): string {
  return id.subKey ? `${id.resource}/${id.recordId}/${id.subKey}` : `${id.resource}/${id.recordId}`;
}

/** Awareness state — who's in the room, where their cursor is, what they
 *  selected. Editors push these via `setLocalState` and subscribe via
 *  `onAwareness`. */
export interface AwarenessState {
  user: { id: string; name: string; color: string; avatarUrl?: string };
  cursor?: { sheet?: string; row?: number; col?: number; blockId?: string; offset?: number };
  selection?: unknown;
  /** Last activity in ms since epoch, used for inactivity dimming. */
  lastSeen: number;
}

export interface Presence {
  clientId: number;
  state: AwarenessState;
}

export type ProviderStatus = "disconnected" | "connecting" | "connected" | "syncing" | "synced" | "error";

/** A connection to a transport that backs a `Y.Doc`. Multiple providers can
 *  attach to the same doc — typical setups stack `IndexeddbPersistence`
 *  (offline-first) under a `WebsocketProvider` (server-of-record) under a
 *  `WebrtcProvider` (peer-to-peer for low latency). */
export interface CollabProvider {
  /** Stable provider id — used in observability. */
  readonly id: string;
  /** Underlying Y.Doc this provider syncs. */
  readonly doc: Y.Doc;
  /** Current status; observable via `onStatus`. */
  readonly status: ProviderStatus;
  /** Connect / disconnect. Idempotent. */
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  destroy(): Promise<void>;
  /** Subscribe to status transitions. Returns an unsubscribe fn. */
  onStatus(cb: (s: ProviderStatus) => void): () => void;
  /** Push or read awareness state. */
  setAwareness(state: Partial<AwarenessState>): void;
  getAwareness(): readonly Presence[];
  onAwareness(cb: (presences: readonly Presence[]) => void): () => void;
  /** Force a snapshot save (REST/storage fallback only — no-op for live
   *  providers). Returns the snapshot bytes if the provider produced one. */
  snapshot?(): Promise<Uint8Array | null>;
}

export interface ProviderConfig {
  /** Used as part of room channel name to namespace by tenant. */
  tenantId: string;
  /** Endpoint URL for the live provider — wss://, ws:// for websocket;
   *  ignored by indexeddb / rest. */
  endpoint?: string;
  /** Auth token attached to handshakes (websocket) or REST calls. */
  authToken?: string;
  /** Throttle awareness updates (ms). */
  awarenessThrottleMs?: number;
  /** REST fallback config — used when no live transport is configured or
   *  available. */
  restEndpoint?: string;
  /** WebRTC signalling servers. */
  webrtcSignaling?: readonly string[];
}
