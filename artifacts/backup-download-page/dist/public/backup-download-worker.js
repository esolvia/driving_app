const TRANSFER_FILE = 'shotgun-navigator-full-backup-2026-08-21.bin';
const ARCHIVE_FILE = 'shotgun-navigator-full-backup-2026-08-21.tar.gz';
const CHUNK_SIZE = 8 * 1024 * 1024;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);
  if (!requestUrl.pathname.endsWith('/backup-download-stream')) return;

  event.respondWith(streamBackup(requestUrl));
});

async function streamBackup(streamUrl) {
  const sourceUrl = new URL(streamUrl.href);
  sourceUrl.pathname = sourceUrl.pathname.replace(
    /backup-download-stream$/,
    TRANSFER_FILE,
  );
  sourceUrl.search = '';

  const probe = await fetch(sourceUrl, {
    cache: 'no-store',
    headers: { Range: 'bytes=0-0' },
  });
  const contentRange = probe.headers.get('content-range');
  const totalMatch = contentRange?.match(/\/(\d+)$/);
  const totalBytes = totalMatch ? Number(totalMatch[1]) : 0;

  if (probe.status !== 206 || !totalBytes) {
    throw new Error('The backup server did not provide a resumable response.');
  }

  const firstByte = await probe.arrayBuffer();
  const responseStream = new ReadableStream({
    async start(controller) {
      let downloadedBytes = firstByte.byteLength;

      try {
        controller.enqueue(new Uint8Array(firstByte));

        while (downloadedBytes < totalBytes) {
          const endByte = Math.min(
            downloadedBytes + CHUNK_SIZE - 1,
            totalBytes - 1,
          );
          const chunk = await fetch(sourceUrl, {
            cache: 'no-store',
            headers: { Range: `bytes=${downloadedBytes}-${endByte}` },
          });

          if (chunk.status !== 206) {
            throw new Error('A backup segment did not complete successfully.');
          }

          const bytes = new Uint8Array(await chunk.arrayBuffer());
          const expectedBytes = endByte - downloadedBytes + 1;
          if (bytes.byteLength !== expectedBytes) {
            throw new Error('A backup segment was incomplete.');
          }

          controller.enqueue(bytes);
          downloadedBytes += bytes.byteLength;
        }

        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });

  return new Response(responseStream, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${ARCHIVE_FILE}"`,
      'Content-Length': String(totalBytes),
      'Content-Type': 'application/octet-stream',
    },
  });
}