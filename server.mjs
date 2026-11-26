import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createMp4, readExportPayload } from './export.mjs';

const port = Number(process.env.YOUTUBE_AI_PORT || 4173);
const address = `127.0.0.1:${port}`;
const allowedHosts = new Set([address, `localhost:${port}`]);
const maxUpload = 80 * 1024 * 1024;
let exporting = false;

async function exportVideo(request, response) {
  if (request.headers.origin !== `http://${request.headers.host}` ||
      request.headers['content-type'] !== 'application/octet-stream') {
    response.writeHead(403).end('Use the local workbench to export.');
    return;
  }
  if (exporting) {
    response.writeHead(409).end('Another export is still running.');
    return;
  }
  exporting = true;
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes > maxUpload) {
        response.writeHead(413).end('Video exceeds the 80 MB export limit.');
        return;
      }
      chunks.push(chunk);
    }
    let payload;
    try {
      payload = readExportPayload(Buffer.concat(chunks));
    } catch {
      response.writeHead(400).end('Invalid video or scene data. Check the project duration and narration.');
      return;
    }
    try {
      const video = await createMp4(payload);
      response.writeHead(200, {
        'Content-Type': 'video/mp4', 'Content-Length': video.length, 'Cache-Control': 'no-store',
      }).end(video);
    } catch (error) {
      console.error('MP4 export failed:', error.message);
      response.writeHead(500).end('MP4 export failed. Verify FFmpeg, FFprobe, and an English Windows voice, then retry.');
    }
  } finally {
    exporting = false;
  }
}

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/renderer.js', ['renderer.js', 'text/javascript; charset=utf-8']],
]);

const server = createServer(async (request, response) => {
  if (!allowedHosts.has(request.headers.host)) {
    response.writeHead(403).end('Use the local workbench address.');
    return;
  }
  if (request.method === 'POST' && request.url === '/api/export') {
    try {
      await exportVideo(request, response);
    } catch (error) {
      console.error('Export request failed:', error.message);
      if (!response.headersSent && !response.destroyed) response.writeHead(400).end('The export upload was interrupted.');
    }
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  const asset = assets.get(request.url.split('?')[0]);
  if (!asset) {
    response.writeHead(404).end('Not found');
    return;
  }

  const [file, contentType] = asset;
  try {
    const contents = await readFile(new URL(file, import.meta.url));
    response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : contents);
  } catch (error) {
    console.error(`Failed to serve ${file}:`, error.message);
    response.writeHead(500).end('Unable to load the workbench.');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`YouTube AI workbench: http://${address}`);
});
