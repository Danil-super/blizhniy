import type {PostgresQueries} from './postgres';

// One indexed lookup per connected account per second, in a single database round trip.
// Only wake the HTTP reader. Never pass a different account's data to a subscriber.
type Waiting = { last: string; page?: string; done: () => void };
export class InboxWatch {
 private readonly waiting = new Map<string, Set<Waiting>>();
 private scheduled = false;
 private readonly db: PostgresQueries;
 constructor(db: PostgresQueries) {this.db=db;}

 wait(owner: string, last: string, signal: AbortSignal, visibleIds?: string[]): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
   const group = this.waiting.get(owner) ?? new Set<Waiting>();
   const done = () => {
    clearTimeout(deadline);
    signal.removeEventListener('abort', done);
    group.delete(entry);
    if (!group.size) this.waiting.delete(owner);
    resolve();
   };
   const entry = {last, page:visibleIds?.join(','), done}, deadline = setTimeout(done, 20000);
   group.add(entry);
   this.waiting.set(owner, group);
   signal.addEventListener('abort', done, {once:true});
   this.schedule();
  });
 }

 // A read or dismissal in another tab can leave the newest event ID unchanged.
 changed(owner:string) {
  for(const entry of this.waiting.get(owner) ?? [])entry.done();
 }

 private schedule() {
  if (this.scheduled || !this.waiting.size) return;
  this.scheduled = true;
  setTimeout(() => void this.check(), 1000);
 }

 private async check() {
  try {
   if (!this.waiting.size) return;
   // Concurrent transactions can commit out of creation order. Check the same
   // bounded page as the bell, using only keys from notification_owner_idx.
   const {rows} = await this.db.query<{owner:string;ids:string[]}>(`select u.owner,
    array(select id from app.notifications where user_id=u.owner and dismissed_at is null
      order by created_at desc,id desc limit 20) as ids
    from unnest($1::uuid[]) u(owner)`, [[...this.waiting.keys()]]);
   for (const {owner,ids} of rows) {
    const page=ids.join(',');
    for (const entry of this.waiting.get(owner) ?? []) {
     if (entry.last !== (ids[0]??'none') || (entry.page!==undefined && entry.page!==page)) entry.done();
    }
   }
  } catch {
   // A normal authorized read at the deadline handles an unavailable database.
  } finally {
   this.scheduled = false;
   this.schedule();
  }
 }
}

const watches = new WeakMap<PostgresQueries,InboxWatch>();
export function inboxWatch(db:PostgresQueries) {
 let watch=watches.get(db);
 if(!watch){watch=new InboxWatch(db);watches.set(db,watch);}
 return watch;
}
