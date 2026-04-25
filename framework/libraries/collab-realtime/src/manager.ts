/** Process-wide room manager.
 *
 *  Editors call `manager.open(roomId, opts)` and get a ready-to-use room.
 *  If the room is already open, the existing one is returned ref-counted —
 *  multiple panes / split views over the same doc share the same Y.Doc
 *  instance and providers.
 */

import { CollabRoom } from "./room";
import { IndexeddbProvider } from "./providers/indexeddb";
import { WebsocketProvider } from "./providers/websocket";
import { RestFallbackProvider } from "./providers/rest-fallback";
import type { ProviderConfig, RoomId } from "./types";
import { roomIdToString } from "./types";

export interface OpenRoomOptions {
  /** Initial state to seed the doc (last persisted snapshot). */
  initialState?: Uint8Array;
  /** When false, skip the IndexedDB layer (e.g. tests / private mode). */
  enableIndexeddb?: boolean;
  /** When false, skip the WebSocket layer (offline mode). */
  enableWebsocket?: boolean;
  /** When false, skip the REST fallback. */
  enableRestFallback?: boolean;
}

interface RoomEntry {
  room: CollabRoom;
  refCount: number;
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomEntry>();
  private readonly providerConfig: ProviderConfig;

  constructor(config: ProviderConfig) {
    this.providerConfig = config;
  }

  /** Open or join an existing room. Caller MUST call `close()` on the same
   *  id when done so refcount drops to zero and the room is destroyed. */
  async open(id: RoomId, opts: OpenRoomOptions = {}): Promise<CollabRoom> {
    const key = roomIdToString(id);
    const existing = this.rooms.get(key);
    if (existing) {
      existing.refCount++;
      return existing.room;
    }
    const room = new CollabRoom(id, {
      ...(opts.initialState !== undefined && { initialState: opts.initialState }),
    });

    const roomName = `${this.providerConfig.tenantId}:${key}`;

    if (opts.enableIndexeddb !== false) {
      room.attachProvider(new IndexeddbProvider({ doc: room.doc, roomName }));
    }
    if (opts.enableWebsocket !== false && this.providerConfig.endpoint) {
      room.attachProvider(
        new WebsocketProvider({
          doc: room.doc,
          endpoint: this.providerConfig.endpoint,
          roomName,
          ...(this.providerConfig.authToken !== undefined && {
            authToken: this.providerConfig.authToken,
          }),
          ...(this.providerConfig.awarenessThrottleMs !== undefined && {
            awarenessThrottleMs: this.providerConfig.awarenessThrottleMs,
          }),
        }),
      );
    }
    if (opts.enableRestFallback !== false && this.providerConfig.restEndpoint) {
      room.attachProvider(
        new RestFallbackProvider({
          doc: room.doc,
          endpoint: this.providerConfig.restEndpoint,
          roomName,
          ...(this.providerConfig.authToken !== undefined && {
            authToken: this.providerConfig.authToken,
          }),
        }),
      );
    }

    await room.connect();
    this.rooms.set(key, { room, refCount: 1 });
    return room;
  }

  /** Decrement the refcount; destroy when it hits zero. */
  async close(id: RoomId): Promise<void> {
    const key = roomIdToString(id);
    const entry = this.rooms.get(key);
    if (!entry) return;
    entry.refCount--;
    if (entry.refCount > 0) return;
    this.rooms.delete(key);
    await entry.room.destroy();
  }

  /** Force-destroy every open room. Used during teardown / logout. */
  async destroyAll(): Promise<void> {
    for (const [key, entry] of this.rooms) {
      void key;
      await entry.room.destroy();
    }
    this.rooms.clear();
  }

  listOpen(): readonly { id: RoomId; refCount: number; status: string }[] {
    return [...this.rooms.values()].map((e) => ({
      id: e.room.id,
      refCount: e.refCount,
      status: e.room.status,
    }));
  }
}

let _manager: RoomManager | null = null;

export function getRoomManager(config?: ProviderConfig): RoomManager {
  if (!_manager) {
    if (!config) throw new Error("getRoomManager: first call must provide ProviderConfig");
    _manager = new RoomManager(config);
  }
  return _manager;
}

export function resetRoomManager(): void {
  _manager?.destroyAll().catch(() => undefined);
  _manager = null;
}
