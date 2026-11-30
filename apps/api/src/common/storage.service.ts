import { Injectable } from '@nestjs/common';
import { createReadStream, existsSync } from 'fs';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { dirname, resolve, sep } from 'path';
import { randomUUID } from 'crypto';
import { config } from '../config';
import { forbidden, notFound } from './errors';

/**
 * File storage. Dev/test driver writes to local disk; every key is prefixed with the school id
 * and reads verify that prefix, so a key from another tenant can never be served.
 * Swap this class for an S3/R2 driver in production (same interface).
 */
@Injectable()
export class StorageService {
  private root = resolve(config.STORAGE_DIR);

  private pathFor(schoolId: string, key: string) {
    if (!key.startsWith(`${schoolId}/`) || key.includes('..')) throw forbidden('Invalid file key');
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw forbidden('Invalid file key');
    return p;
  }

  async save(schoolId: string, folder: string, data: Buffer, ext: string): Promise<string> {
    const key = `${schoolId}/${folder}/${randomUUID()}.${ext}`;
    const p = this.pathFor(schoolId, key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data, { mode: 0o600 });
    return key;
  }

  open(schoolId: string, key: string) {
    const p = this.pathFor(schoolId, key);
    if (!existsSync(p)) throw notFound('File');
    return createReadStream(p);
  }

  async remove(schoolId: string, key: string) {
    await unlink(this.pathFor(schoolId, key)).catch(() => undefined);
  }
}
