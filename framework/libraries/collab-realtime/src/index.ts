/** `@platform/collab-realtime` — Yjs facade for every collaborative editor in
 *  the Gutu ecosystem (Univer Sheet/Doc/Slide, BlockSuite Page/Whiteboard,
 *  any future block-based editor).
 *
 *  Editors don't talk to Yjs directly. They open a `CollabRoom` from the
 *  manager, get back a `Y.Doc`, and bind their own Yjs adapter. The
 *  manager handles transport selection, offline persistence, REST
 *  snapshot fallback, and awareness merging.
 */

export const packageId = "collab-realtime" as const;
export const packageDisplayName = "Collaboration Realtime" as const;
export const packageDescription =
  "Yjs facade — IndexedDB + WebSocket + REST-fallback providers, awareness merging, offline-first room manager." as const;

export type {
  AwarenessState,
  CollabProvider,
  Presence,
  ProviderStatus,
  ProviderConfig,
  RoomId,
} from "./types";
export { roomIdToString } from "./types";

export { CollabRoom, type RoomOptions } from "./room";

export { IndexeddbProvider, type IndexeddbProviderOptions } from "./providers/indexeddb";
export { WebsocketProvider, type WebsocketProviderOptions } from "./providers/websocket";
export { RestFallbackProvider, type RestFallbackOptions } from "./providers/rest-fallback";

export { RoomManager, getRoomManager, resetRoomManager } from "./manager";
