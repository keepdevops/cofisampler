/**
 * The entry names in a zip archive, read from its central directory.
 *
 * Kokoro's voices-v1.0.bin is a numpy .npz — a zip with one `<voice>.npy` per
 * voice — so its voice list is just the archive's file names. Reading them here
 * rather than asking Python means the browser's voice picker costs a 64KB read
 * instead of a 300MB ONNX import, and needs nothing installed to list what is.
 *
 * Only the central directory is read: the archive is ~28MB and every name sits
 * in its last few kilobytes. Zip64 archives are not handled — null, not a
 * guess, so the caller falls back to a free-text voice field.
 */

import { openSync, readSync, fstatSync, closeSync } from 'node:fs';

const EOCD_SIG = 0x06054b50;
const CDIR_SIG = 0x02014b50;
// The end-of-central-directory record is 22 bytes plus a comment of at most 64KB.
const TAIL = 22 + 0xffff;

/** @returns {string[] | null} entry names, or null when this is not a zip we can read */
export function zipNames(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    const tailLen = Math.min(size, TAIL);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);

    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdSize === 0xffffffff || cdOffset === 0xffffffff) return null;   // zip64
    if (cdOffset + cdSize > size) return null;

    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOffset);
    const names = [];
    let p = 0;
    while (p + 46 <= cdSize && cd.readUInt32LE(p) === CDIR_SIG) {
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      names.push(cd.toString('utf8', p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
    }
    return names;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
