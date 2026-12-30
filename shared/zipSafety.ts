export const MAX_ZIP_BYTES = 15 * 1024 * 1024; // 15 MB compressed ZIP archive
export const MAX_UNPACKED_BYTES = 20 * 1024 * 1024; // 20 MB total unpacked payload
export const MAX_ENTRY_UNPACKED_BYTES = 5 * 1024 * 1024; // 5 MB max single entry
export const MAX_ZIP_ENTRIES = 1500; // Hard cap on total archive directory entries
export const MAX_SOURCE_FILES = 120; // Max scannable source files retained
export const MAX_FILE_CHARS = 110_000;
export const MAX_TOTAL_CHARS = 2_500_000;

export class ZipSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipSecurityError';
  }
}

/**
 * Checks whether an archive entry path attempts directory traversal, absolute paths,
 * Windows drive escapes, or NUL/control-byte injection.
 */
export function isUnsafeArchivePath(rawPath: string): string | null {
  if (!rawPath) return 'Empty archive entry path.';
  if (/[\x00-\x1f]/.test(rawPath)) {
    return `Rejected archive entry containing control/NUL bytes: ${rawPath.replace(/[\x00-\x1f]/g, '?')}`;
  }
  if (rawPath.startsWith('/') || rawPath.startsWith('\\')) {
    return `Rejected absolute path in ZIP archive: ${rawPath}`;
  }
  const normalized = rawPath.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(normalized)) {
    return `Rejected Windows drive path in ZIP archive: ${rawPath}`;
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      return `Rejected path traversal entry in ZIP archive: ${rawPath}`;
    }
  }
  return null;
}

/**
 * Detects POSIX symbolic links (S_IFLNK = 0o120000 in upper 16 bits of external attributes),
 * other special POSIX file types (FIFO/socket/device), and Windows reparse points (0x0400).
 */
export function isSymlinkExternalAttr(externalAttr: number, versionMadeBy = 0): boolean {
  const attr = externalAttr >>> 0;
  const unixMode = (attr >>> 16) & 0o170000;
  if (unixMode === 0o120000) return true; // POSIX symlink
  if (
    unixMode === 0o010000 || // FIFO
    unixMode === 0o020000 || // Char device
    unixMode === 0o060000 || // Block device
    unixMode === 0o140000    // Socket
  ) {
    return true;
  }
  const madeByOs = (versionMadeBy >>> 8) & 0xff;
  // Windows/DOS/NTFS/VFAT/OS2 reparse point attribute bit (0x0400) when upper Unix bits aren't regular/dir
  if ((madeByOs === 0 || madeByOs === 6 || madeByOs === 10 || madeByOs === 11 || madeByOs === 14) && unixMode === 0) {
    if ((attr & 0x0400) !== 0) return true;
  }
  return false;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Inspects a ZIP archive's Central Directory directly from raw bytes BEFORE decompression.
 * Rejects oversized archives, excessive file counts, zip bombs (declared uncompressed limits),
 * path traversal entries, and symbolic links.
 */
export function inspectZipCentralDirectory(bytes: Uint8Array): {
  entryCount: number;
  fileCount: number;
  totalDeclaredUncompressedBytes: number;
} {
  if (bytes.length === 0) {
    throw new ZipSecurityError('ZIP archive is empty.');
  }
  if (bytes.length > MAX_ZIP_BYTES) {
    throw new ZipSecurityError(`ZIP archive exceeds the ${MAX_ZIP_BYTES / (1024 * 1024)} MB safety limit.`);
  }
  if (bytes.length < 22) {
    throw new Error('Invalid or corrupted ZIP archive.');
  }

  // Locate End of Central Directory (0x06054b50) scanning backwards from tail
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory not found.');
  }

  const totalEntries = readU16(bytes, eocdOffset + 10);
  const cdSize = readU32(bytes, eocdOffset + 12);
  const cdOffset = readU32(bytes, eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new ZipSecurityError(
      `ZIP archive has ${totalEntries} entries, exceeding the ${MAX_ZIP_ENTRIES}-entry safety limit.`,
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: Central Directory offset out of bounds.');
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let cursor = cdOffset;
  let totalDeclaredUncompressedBytes = 0;
  let fileCount = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: truncated Central Directory header.');
    }
    const sig = readU32(bytes, cursor);
    if (sig !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: malformed Central Directory entry signature.');
    }

    const versionMadeBy = readU16(bytes, cursor + 4);
    const compressedSize = readU32(bytes, cursor + 20);
    const uncompressedSize = readU32(bytes, cursor + 24);
    const nameLen = readU16(bytes, cursor + 28);
    const extraLen = readU16(bytes, cursor + 30);
    const commentLen = readU16(bytes, cursor + 32);
    const externalAttr = readU32(bytes, cursor + 38);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen + commentLen > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: entry name extends beyond Central Directory.');
    }

    const entryName = decoder.decode(bytes.subarray(nameStart, nameEnd));
    const unsafeReason = isUnsafeArchivePath(entryName);
    if (unsafeReason) {
      throw new ZipSecurityError(unsafeReason);
    }

    if (isSymlinkExternalAttr(externalAttr, versionMadeBy)) {
      throw new ZipSecurityError(`Rejected symbolic link or special file in ZIP archive: ${entryName}`);
    }

    if (!entryName.endsWith('/')) {
      fileCount += 1;
      if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff) {
        throw new ZipSecurityError(`Rejected ZIP64 oversized entry: ${entryName}`);
      }
      if (uncompressedSize > MAX_ENTRY_UNPACKED_BYTES) {
        throw new ZipSecurityError(
          `ZIP entry "${entryName}" exceeds the ${MAX_ENTRY_UNPACKED_BYTES / (1024 * 1024)} MB per-file unpacked limit.`,
        );
      }
      totalDeclaredUncompressedBytes += uncompressedSize;
      if (totalDeclaredUncompressedBytes > MAX_UNPACKED_BYTES) {
        throw new ZipSecurityError(
          `ZIP unpacked size exceeds the ${MAX_UNPACKED_BYTES / (1024 * 1024)} MB safety limit.`,
        );
      }
    }

    cursor = nameEnd + extraLen + commentLen;
  }

  return {
    entryCount: totalEntries,
    fileCount,
    totalDeclaredUncompressedBytes,
  };
}
