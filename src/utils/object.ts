import { R2_RETRY_LIMIT, S3_MAX_KEYS } from '../../lib/limits.mjs';
import type { File, ReadDirectoryResult } from '../providers/provider';
import { retryWrapper } from './provider';

const byteUnits = ['B', 'KB', 'MB', 'GB', 'TB'];

/**
 * Checks whether or not an R2 object or R2ObjectBody has a body
 */
export function objectHasBody(
  object: R2Object | R2ObjectBody
): object is R2ObjectBody {
  return (object as R2ObjectBody).body !== undefined;
}

/**
 * Converts raw size into human readable bytes
 * @returns Something like `4.5 KB` or `8.7 MB`
 */
export function toReadableBytes(bytes: number): string {
  let l = 0;
  let n = parseInt(bytes.toString(), 10) || 0;

  while (n >= 1000 && ++l) {
    n = n / 1000;
  }

  return n.toFixed(n < 10 && l > 0 ? 1 : 0) + ' ' + byteUnits[l];
}

export async function listR2Directory(
  bucket: R2Bucket,
  directory?: string,
  retryCount = R2_RETRY_LIMIT
): Promise<ReadDirectoryResult | undefined> {
  const subdirectories = new Array<string>();
  const files = new Array<File>();

  let hasIndexHtmlFile = false;
  let directoryLastModified = new Date(0);

  let isTruncated: boolean;
  let cursor: string;

  do {
    const data = await retryWrapper(() => {
      return bucket.list({
        delimiter: '/',
        prefix: directory,
        limit: S3_MAX_KEYS,
        cursor,
      });
    }, retryCount);

    if (data.truncated) {
      isTruncated = true;
      cursor = data.cursor;
    } else {
      isTruncated = false;
    }

    const subdirectoriesOffset = subdirectories.length;
    subdirectories.length += data.delimitedPrefixes.length;
    for (let i = 0; i < data.delimitedPrefixes.length; i++) {
      subdirectories[subdirectoriesOffset + i] = data.delimitedPrefixes[
        i
      ].substring(directory?.length ?? 0);
    }

    const filesOffset = files.length;
    files.length += data.objects.length;
    for (let i = 0; i < data.objects.length; i++) {
      const object = data.objects[i];
      const fileName = object.key.substring(directory?.length ?? 0);

      if (!hasIndexHtmlFile && fileName.match(/index.htm(?:l)$/)) {
        hasIndexHtmlFile = true;
      }

      // Set the directory's last modified date to be the same as the most
      // recently updated file
      if (object.uploaded > directoryLastModified) {
        directoryLastModified = object.uploaded;
      }

      files[filesOffset + i] = {
        name: object.key.substring(directory?.length ?? 0),
        size: object.size,
        lastModified: object.uploaded,
      };
    }
  } while (isTruncated);

  if (subdirectories.length === 0 && files.length === 0) {
    return undefined;
  }

  return {
    subdirectories,
    hasIndexHtmlFile,
    files,
    lastModified: directoryLastModified,
  };
}
