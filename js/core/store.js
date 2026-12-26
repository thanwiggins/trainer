// Tiny IndexedDB wrapper. Everything stays on this phone: rides, routes, settings, crash-recovery draft.
const NAME = 'cima-trainer';
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('rides', { keyPath: 'id' });
      db.createObjectStore('routes', { keyPath: 'id' });
      db.createObjectStore('kv', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function run(storeName, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const res = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(res.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const store = {
  get: (s, k) => run(s, 'readonly', (o) => o.get(k)),
  put: (s, v) => run(s, 'readwrite', (o) => o.put(v)),
  all: (s) => run(s, 'readonly', (o) => o.getAll()),
  del: (s, k) => run(s, 'readwrite', (o) => o.delete(k)),
  clear: (s) => run(s, 'readwrite', (o) => o.clear()),
};

export const kvGet = async (key) => (await store.get('kv', key))?.value;
export const kvPut = (key, value) => store.put('kv', { key, value });
export const kvDel = (key) => store.del('kv', key);
