// Stands in for js/shared.js on friends.html: the same code, but with the pretend server of that page.
import { Shared as Real } from '/js/shared.js?real';
export * from '/js/shared.js?real';
export class Shared extends Real {
  constructor(options) {
    super({ ...options, server: 'https://server.test', fetch: (url, init) => parent.server.fetch(url, { ...init, headers: { ...init.headers, Origin: 'https://benibogm.github.io' } }) });
  }
}
