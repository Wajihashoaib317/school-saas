import { Injectable } from '@nestjs/common';
import { createReadStream, existsSync } from 'fs';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { dirname, resolve, sep } from 'path';
import { Readable } from 'stream';
import { randomUUID } from 'crypto';
import { config } from '../config';
import { DbService } from '../db/db.service';
import { forbidden, notFound } from './errors';

/**
 * File storage with two drivers:
 *  - "local": files on disk under STORAGE_DIR (VPS installs).
 *  - "db":    files in the file_blobs table, protected by the same RLS as everything else
 *             (hosts with no persistent disk, e.g. free Render instances).
 * Every key is prefixed with the school id; reads verify that prefix, so another tenant's key is never served.
 */
@Injectable()
export class StorageService {
  private root = resolve(config.STORAGE_DIR);
  constructor(private db: DbService) {}

  private assertKey(schoolId: string, key: string) {
    if (!key.startsWith(`${schoolId}/`) || key.includes('..')) throw forbidden('Invalid file key');
  }

  private pathFor(schoolId: string, key: string) {
    this.assertKey(schoolId, key);
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw forbidden('Invalid file key');
    return p;
  }

  async save(schoolId: string, folder: string, data: Buffer, ext: string): Promise<string> {
    const key = `${schoolId}/${folder}/${randomUUID()}.${ext}`;
    if (config.STORAGE_DRIVER === 'db') {
      await this.db.tenant(schoolId, (tx) =>
        tx.query('INSERT INTO file_blobs (key, school_id, data, size_bytes) VALUES ($1, $2, $3, $4)', [key, schoolId, data, data.length]),
      );
      return key;
    }
    const p = this.pathFor(schoolId, key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data, { mode: 0o600 });
    return key;
  }

  async open(schoolId: string, key: string): Promise<Readable> {
    if (config.STORAGE_DRIVER === 'db') {
      this.assertKey(schoolId, key);
      const row = await this.db.tenant(schoolId, (tx) => tx.one('SELECT data FROM file_blobs WHERE key = $1', [key]));
      if (!row) throw notFound('File');
      return Readable.from(row.data as Buffer);
    }
    const p = this.pathFor(schoolId, key);
    if (!existsSync(p)) throw notFound('File');
    return createReadStream(p);
  }

  async remove(schoolId: string, key: string) {
    if (config.STORAGE_DRIVER === 'db') {
      this.assertKey(schoolId, key);
      await this.db.tenant(schoolId, (tx) => tx.query('DELETE FROM file_blobs WHERE key = $1', [key])).catch(() => undefined);
      return;
    }
    await unlink(this.pathFor(schoolId, key)).catch(() => undefined);
  }
}
