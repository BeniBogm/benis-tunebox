// Runs the real server code inside the test page. Only Cloudflare's storage is pretend.
import { GroupRoom, SongStore, answer } from '../server/group.js';

class FakeStorage {
  kept = new Map();
  async get(key) { return structuredClone(this.kept.get(key)); }
  async put(key, value) {
    for (const [k, v] of typeof key === 'object' ? Object.entries(key) : [[key, value]]) {
      if ((v.byteLength ?? JSON.stringify(v).length) > 2_000_000) throw new Error('too big for one place');
      this.kept.set(k, structuredClone(v));
    }
  }
  async delete(keys) { for (const k of [keys].flat()) this.kept.delete(k); }
  async deleteAll() { this.kept.clear(); }
  async list({ prefix = '' } = {}) { return new Map([...this.kept].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v)])); }
}

export function fakeServer() {
  let later = 0;
  const stores = new Map();
  const files = {
    idFromName: name => name,
    get(id) {
      if (!stores.has(id)) stores.set(id, new FakeStorage());
      const store = new SongStore(stores.get(id));
      return { fetch: (url, init) => store.fetch(url, init) };
    },
  };
  const room = new GroupRoom(new FakeStorage(), { FILES: files }, { now: () => Date.now() + later });
  const env = { GROUP: { idFromName: name => name, get: () => room } };
  const server = {
    online: true, asked: [],
    fetch: async (url, init) => {
      if (!server.online) throw new TypeError('Failed to fetch');
      const request = new Request(url, init);
      if (init?.headers?.Origin) request.headers.get('Origin') ?? Object.defineProperty(request, 'headers', { value: new Map(Object.entries(init.headers)) });
      server.asked.push(`${request.method} ${new URL(url).pathname}`);
      return answer(request, env);
    },
    wait: ms => { later += ms; },
    files: () => [...stores.values()].filter(s => s.kept.size).length,
  };
  return server;
}
