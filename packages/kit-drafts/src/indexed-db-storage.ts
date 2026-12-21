import type { DraftStorage, KeptDraft } from "./draft-store.ts";
import type { OutboxEntry, OutboxStorage } from "./outbox.ts";

// The drafts of each person in a browser. IndexedDB holds a long text without blocking the page; where it cannot be opened (a private
// window of some browsers) localStorage keeps them as a reserve, and without either they still live in memory. Nothing runs until it
// is called, so the module loads where there is no DOM.

const DRAFTS = "drafts";
const OUTBOX = "outbox";

/** The IndexedDB database of the app, and whose drafts these are: two people of one browser never read each other's. */
export interface BrowserPlace {
  database: string;
  personId: string;
  /** Default: the page's `indexedDB`. */
  indexedDb?: IDBFactory | null;
  /** The reserve. Default: the page's `localStorage`. */
  reserve?: Storage | null;
}

const opening = new WeakMap<IDBFactory, Map<string, Promise<IDBDatabase | null>>>();
function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase | null> {
  const known = opening.get(factory)?.get(name);
  if (known) return known;
  const opened = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        database
          .createObjectStore(DRAFTS, { keyPath: ["personId", "key"] })
          .createIndex("personId", "personId");
        database.createObjectStore(OUTBOX, { keyPath: "id" }).createIndex("personId", "personId");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  const byName = opening.get(factory) ?? new Map<string, Promise<IDBDatabase | null>>();
  byName.set(name, opened);
  opening.set(factory, byName);
  return opened;
}

const done = <Value>(request: IDBRequest<Value>) =>
  new Promise<Value>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const browserReserve = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/** A small table of one person in one IndexedDB store, or in localStorage, or in memory. */
function scopedTable<Value extends object>(
  place: BrowserPlace,
  store: string,
  idOf: (value: Value) => string,
) {
  const { personId } = place;
  const factory = place.indexedDb === undefined ? globalThis.indexedDB : place.indexedDb;
  const reserve = place.reserve === undefined ? browserReserve() : place.reserve;
  const reserveKey = `${place.database}:${store}:${personId}`;
  let memory: Record<string, Value> = {};
  const readReserve = (): Record<string, Value> => {
    if (!reserve) return memory;
    try {
      return JSON.parse(reserve.getItem(reserveKey) ?? "{}") as Record<string, Value>;
    } catch {
      return {};
    }
  };
  const writeReserve = (rows: Record<string, Value>) => {
    if (!reserve) memory = rows;
    else if (Object.keys(rows).length === 0) reserve.removeItem(reserveKey);
    else reserve.setItem(reserveKey, JSON.stringify(rows));
  };
  const keyOf = (id: string): IDBValidKey => (store === DRAFTS ? [personId, id] : id);
  const tableOf = async (mode: IDBTransactionMode) => {
    if (!factory) return null;
    const database = await openDatabase(factory, place.database);
    return database?.transaction(store, mode).objectStore(store) ?? null;
  };

  return {
    async readAll(): Promise<Value[]> {
      const table = await tableOf("readonly");
      if (!table) return Object.values(readReserve());
      const rows = (await done(table.index("personId").getAll(personId))) as (Value & {
        personId: string;
      })[];
      return rows.map(({ personId: _owner, ...value }) => value as unknown as Value);
    },
    async write(value: Value): Promise<void> {
      const table = await tableOf("readwrite");
      if (!table) return writeReserve({ ...readReserve(), [idOf(value)]: value });
      await done(table.put({ ...value, personId }));
    },
    async remove(id: string): Promise<void> {
      const table = await tableOf("readwrite");
      if (!table) {
        const { [id]: _gone, ...rest } = readReserve();
        return writeReserve(rest);
      }
      await done(table.delete(keyOf(id)));
    },
    async clear(): Promise<void> {
      writeReserve({});
      const table = await tableOf("readwrite");
      if (!table) return;
      const keys = await done(table.index("personId").getAllKeys(personId));
      await Promise.all(keys.map((key) => done(table.delete(key))));
    },
  };
}

export const indexedDbDraftStorage = (place: BrowserPlace): DraftStorage =>
  scopedTable<KeptDraft>(place, DRAFTS, (draft) => draft.key);

export const indexedDbOutboxStorage = (place: BrowserPlace): OutboxStorage =>
  scopedTable<OutboxEntry>(place, OUTBOX, (entry) => entry.id);
