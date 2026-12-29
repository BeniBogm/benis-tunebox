// Stands in for js/db.js on friends.html: the same code, but every friend has their own storage.
import { openStore as open } from '/js/db.js?real';
export * from '/js/db.js?real';
export const openStore = () => open(`benis-tunebox-friend-${window.friend}`);
