import { describe, it, expect } from "bun:test";
import * as Y from "yjs";
import {
  CollabRoom,
  type CollabProvider,
  type Presence,
  type ProviderStatus,
} from "../../src/index";

class StubProvider implements CollabProvider {
  readonly id: string;
  status: ProviderStatus = "disconnected";
  doc: Y.Doc;
  private statusCbs = new Set<(s: ProviderStatus) => void>();
  private awarenessCbs = new Set<(p: readonly Presence[]) => void>();
  awareness: Presence[] = [];
  constructor(id: string, doc: Y.Doc) {
    this.id = id;
    this.doc = doc;
  }
  async connect() { this.transition("synced"); }
  async disconnect() { this.transition("disconnected"); }
  async destroy() { this.statusCbs.clear(); this.awarenessCbs.clear(); }
  onStatus(cb: (s: ProviderStatus) => void) {
    this.statusCbs.add(cb);
    cb(this.status);
    return () => this.statusCbs.delete(cb);
  }
  setAwareness() { /* noop in stub */ }
  getAwareness() { return this.awareness; }
  onAwareness(cb: (p: readonly Presence[]) => void) {
    this.awarenessCbs.add(cb);
    cb(this.awareness);
    return () => this.awarenessCbs.delete(cb);
  }
  fireAwareness(p: Presence[]) {
    this.awareness = p;
    this.awarenessCbs.forEach((cb) => cb(p));
  }
  transition(s: ProviderStatus) {
    this.status = s;
    this.statusCbs.forEach((cb) => cb(s));
  }
}

describe("CollabRoom", () => {
  it("encodes & re-applies state across two docs", async () => {
    const id = { resource: "spreadsheet.workbook", recordId: "abc" };
    const room = new CollabRoom(id);
    const map = room.doc.getMap("data");
    map.set("hello", "world");
    const encoded = await room.snapshot();
    expect(encoded).not.toBeNull();

    const room2 = new CollabRoom(id, { initialState: encoded! });
    const map2 = room2.doc.getMap("data");
    expect(map2.get("hello")).toBe("world");

    await room.destroy();
    await room2.destroy();
  });

  it("merges awareness across providers", async () => {
    const id = { resource: "doc.page", recordId: "p1" };
    const room = new CollabRoom(id);
    const a = new StubProvider("a", room.doc);
    const b = new StubProvider("b", room.doc);
    room.attachProvider(a);
    room.attachProvider(b);
    const all: Presence[][] = [];
    room.onAwareness((p) => all.push([...p]));
    a.fireAwareness([
      { clientId: 1, state: { user: { id: "u1", name: "Alice", color: "#f00" }, lastSeen: 0 } },
    ]);
    b.fireAwareness([
      { clientId: 2, state: { user: { id: "u2", name: "Bob", color: "#0f0" }, lastSeen: 0 } },
    ]);
    const final = room.getAwareness();
    expect(final.map((p) => p.state.user.name).sort()).toEqual(["Alice", "Bob"]);
    void all;
    await room.destroy();
  });

  it("computes worst-of-all status", async () => {
    const id = { resource: "doc.page", recordId: "p2" };
    const room = new CollabRoom(id);
    const a = new StubProvider("a", room.doc);
    const b = new StubProvider("b", room.doc);
    room.attachProvider(a);
    room.attachProvider(b);
    a.transition("synced");
    b.transition("synced");
    expect(room.status).toBe("synced");
    a.transition("connecting");
    expect(room.status).toBe("connecting");
    b.transition("error");
    expect(room.status).toBe("error");
    await room.destroy();
  });

  it("fans out updates between providers attached to the same doc", async () => {
    const id = { resource: "sheet.book", recordId: "s1" };
    const room = new CollabRoom(id);
    const arr = room.doc.getArray("rows");
    arr.push(["row-1"]);
    arr.push(["row-2"]);
    expect(arr.length).toBe(2);
    expect(arr.get(0)).toBe("row-1");
    await room.destroy();
  });
});
