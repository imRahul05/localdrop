interface ZipSourceEntry {
  path: string;
  file: File;
}

const CRC_TABLE = buildCrcTable();

function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function buildZipBlob(entries: ZipSourceEntry[]): Promise<Blob> {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path);
    const dataBytes = new Uint8Array(await entry.file.arrayBuffer());
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + size;
  }

  let centralSize = 0;
  for (const c of centralChunks) {
    centralSize += c.length;
  }

  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const parts = [...localChunks, ...centralChunks, endRecord].map(
    (part) => part.buffer as ArrayBuffer,
  );
  return new Blob(parts, { type: 'application/zip' });
}

function readDirectoryEntries(
  dirEntry: FileSystemDirectoryEntry,
  prefix: string,
): Promise<ZipSourceEntry[]> {
  return new Promise((resolve) => {
    const reader = dirEntry.createReader();
    const collected: ZipSourceEntry[] = [];

    function readBatch(): void {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(collected);
            return;
          }
          void Promise.all(
            batch.map(async (item) => {
              if (item.isFile) {
                const file = await new Promise<File>((res, rej) => {
                  (item as FileSystemFileEntry).file(res, rej);
                });
                collected.push({ path: `${prefix}${item.name}`, file });
              } else if (item.isDirectory) {
                const subEntries = await readDirectoryEntries(
                  item as FileSystemDirectoryEntry,
                  `${prefix}${item.name}/`,
                );
                collected.push(...subEntries);
              }
            }),
          ).then(readBatch);
        },
        () => resolve(collected),
      );
    }

    readBatch();
  });
}

export async function extractFilesFromDrop(
  dataTransfer: DataTransfer,
): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const hasEntryApi = items.some(
    (item) => typeof item.webkitGetAsEntry === 'function',
  );

  if (!hasEntryApi) {
    return Array.from(dataTransfer.files);
  }

  const output: File[] = [];

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry();
    if (!entry) {
      const file = item.getAsFile();
      if (file) output.push(file);
      continue;
    }

    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => {
        (entry as FileSystemFileEntry).file(res, rej);
      });
      output.push(file);
    } else if (entry.isDirectory) {
      const folderEntries = await readDirectoryEntries(
        entry as FileSystemDirectoryEntry,
        `${entry.name}/`,
      );
      if (folderEntries.length > 0) {
        const zipBlob = await buildZipBlob(folderEntries);
        output.push(
          new File([zipBlob], `${entry.name}.zip`, { type: 'application/zip' }),
        );
      }
    }
  }

  return output;
}
