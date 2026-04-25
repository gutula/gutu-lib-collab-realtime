# `@platform/collab-realtime` — Yjs Facade for Gutu

One library, every collaborative editor. Wraps Yjs with three composable
providers and a ref-counted room manager so editor plugins (Univer Sheet/
Doc/Slide, BlockSuite Page/Whiteboard, anything new) can share live
documents without each reinventing CRDT plumbing.

## Quick use

```ts
import { getRoomManager } from "@platform/collab-realtime";

const manager = getRoomManager({
  tenantId: currentTenant.id,
  endpoint: "wss://collab.example.com/ws",
  authToken: session.token,
  restEndpoint: "https://api.example.com/api/collab",
});

const room = await manager.open({
  resource: "spreadsheet.workbook",
  recordId: "wb-123",
});

// Bind any Y.Doc-aware editor:
universSheetAdapter.bind(room.doc);

// Update awareness as the user moves:
room.setAwareness({
  user: { id: me.id, name: me.name, color: "#3aa" },
  cursor: { sheet: "sheet-1", row: 4, col: 2 },
});

// Tear down on unmount:
await manager.close({ resource: "spreadsheet.workbook", recordId: "wb-123" });
```

## Providers (stack as deep as you need)

| Provider | When | Behaviour |
|---|---|---|
| `IndexeddbProvider` | always (browser) | offline-first cache; survives reload |
| `WebsocketProvider` | when `endpoint` is set | server-of-record fan-out + sync |
| `RestFallbackProvider` | when `restEndpoint` is set | debounced snapshot save; covers WS outages |

The `CollabRoom` exposes a single merged status (worst-of-all) and a
combined awareness list across providers. Editors never see the providers.

## What's tested

- Snapshot encode/apply round-trip
- Awareness merging across providers
- Worst-of-all status computation
- Multiple providers attached to the same `Y.Doc`

## License

Apache-2.0
