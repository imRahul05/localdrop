export interface OpfsFileWriter {
  writeAt: (position: number, bytes: Uint8Array) => Promise<void>;
  finalize: (mimeType: string, fileName: string) => Promise<File>;
  abort: () => Promise<void>;
}

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function'
  );
}

export async function cleanupStaleOpfsFiles(): Promise<void> {
  if (!isOpfsSupported()) return;
  try {
    const root = await navigator.storage.getDirectory();
    const dirWithIter = root as FileSystemDirectoryHandle & {
      keys?: () => AsyncIterable<string>;
    };
    if (typeof dirWithIter.keys !== 'function') return;
    for await (const name of dirWithIter.keys()) {
      if (name.startsWith('localdrop-') && name.endsWith('.part')) {
        await root.removeEntry(name).catch(() => undefined);
      }
    }
  } catch {
    // Ignore storage access errors in private browsing modes
  }
}

export async function createOpfsWriter(
  transferId: string,
): Promise<OpfsFileWriter | null> {
  if (!isOpfsSupported()) return null;

  try {
    const root = await navigator.storage.getDirectory();
    const tempName = `localdrop-${transferId}.part`;
    const handle = await root.getFileHandle(tempName, { create: true });
    const writable = await handle.createWritable();

    let writeQueue: Promise<void> = Promise.resolve();
    let isClosed = false;

    return {
      writeAt: (position: number, bytes: Uint8Array): Promise<void> => {
        writeQueue = writeQueue.then(async () => {
          if (isClosed) return;
          await writable.write({
            type: 'write',
            position,
            data: bytes.buffer as ArrayBuffer,
          });
        });
        return writeQueue;
      },

      finalize: async (mimeType: string, fileName: string): Promise<File> => {
        await writeQueue;
        if (!isClosed) {
          isClosed = true;
          await writable.close();
        }
        const storedFile = await handle.getFile();
        return new File([storedFile], fileName, { type: mimeType });
      },

      abort: async (): Promise<void> => {
        try {
          await writeQueue.catch(() => undefined);
          if (!isClosed) {
            isClosed = true;
            await writable.abort();
          }
          await root.removeEntry(tempName);
        } catch {
          // Ignore cleanup errors for already-removed temp files
        }
      },
    };
  } catch {
    return null;
  }
}
