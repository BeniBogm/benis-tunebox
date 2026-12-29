// The server for the shared playlist. It runs at Cloudflare; everything it does is in group.js.
import { DurableObject } from 'cloudflare:workers';
import { GroupRoom, SongStore, answer } from './group.js';

// There is one group. It knows who is in it and which songs there are.
export class Group extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.room = new GroupRoom(ctx.storage, env); }
  fetch(request) { return this.room.fetch(request); }
}

// The sound and cover of one song.
export class SongFile extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.store = new SongStore(ctx.storage); }
  fetch(request) { return this.store.fetch(request); }
}

export default { fetch: answer };
