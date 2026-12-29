import type Database from 'better-sqlite3';
import type { Request, Response } from 'express';

type Directory = 'bands' | 'genreBands' | 'venues' | 'rooms' | 'spots' | 'events';
type Snapshot = { body: Buffer; etag?: string };
type Revision = { local: number; external: number };

// Only these fixed, anonymous lists are identical across visitors. Never
// cache a request with credentials or any route with time-based publication.
export function createPublicDirectory(db: Database.Database) {
  const snapshots = new Map<Directory, Snapshot>();
  // total_changes() covers this connection. data_version changes when a
  // different SQLite connection commits, including another server process.
  const version = db.prepare<[], Revision>(`
    SELECT total_changes() AS local, data_version AS external FROM pragma_data_version
  `);
  let previous: Revision | undefined;

  return (key: Directory, req: Request, res: Response, read: () => unknown) => {
    if (req.headers.authorization !== undefined) return res.json(read());

    const current = version.get()!;
    if (previous?.local !== current.local || previous.external !== current.external) {
      snapshots.clear();
      previous = current;
    }
    const hit = snapshots.get(key);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (hit) {
      if (hit.etag) res.setHeader('ETag', hit.etag);
      return res.send(hit.body);
    }

    const body = Buffer.from(JSON.stringify(read()));
    res.send(body);
    // Cap retained buffers at 2 MiB per list. Express still handles If-None-Match.
    if (body.length <= 2 * 1024 * 1024) snapshots.set(key, { body, etag: res.get('ETag') });
    return res;
  };
}
