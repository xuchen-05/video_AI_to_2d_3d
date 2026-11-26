import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createMp4, getNarration, readExportPayload } from './export.mjs';
import { generateScript, isAiScriptConfigured } from './ai-script.mjs';
import { generateImage, isAiImageConfigured } from './ai-image.mjs';

const port = Number(process.env.YOUTUBE_AI_PORT || 4173);
const openOnStart = process.argv.includes('--open');
const allowedHosts = new Set();
const maxUpload = 80 * 1024 * 1024;
let exporting = false;
let drafting = false;
let generatingImage = false;
let previewingVoice = false;

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
  }).end(JSON.stringify(data));
}

async function renderSceneImage(request, response) {
  if (request.headers.origin !== `http://${request.headers.host}` ||
      request.headers['content-type'] !== 'application/json') {
    return sendJson(response, 403, { error: 'Use the local workbench to generate an image.' });
  }
  if (!isAiImageConfigured()) return sendJson(response, 503, { error: 'AI image generation is not configured.' });
  if (generatingImage) return sendJson(response, 409, { error: 'An image is already being generated.' });
  generatingImage = true;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 8192) return sendJson(response, 413, { error: 'Image prompt is too large.' });
      chunks.push(chunk);
    }
    let prompt;
    try {
      prompt = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.prompt;
    } catch {
      return sendJson(response, 400, { error: 'Invalid image request.' });
    }
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000) {
      return sendJson(response, 400, { error: 'Enter a scene description of 1–1,000 characters.' });
    }
    const { image, contentType } = await generateImage(prompt.trim());
    response.writeHead(200, {
      'Content-Type': contentType, 'Content-Length': image.length, 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }).end(image);
  } catch {
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 502, { error: 'The configured provider could not generate this image. Retry or attach a local image.' });
    }
  } finally {
    generatingImage = false;
  }
}

async function draftScript(request, response) {
  if (request.headers.origin !== `http://${request.headers.host}` ||
      request.headers['content-type'] !== 'application/json') {
    return sendJson(response, 403, { error: 'Use the local workbench to draft a script.' });
  }
  if (!isAiScriptConfigured()) return sendJson(response, 503, { error: 'AI script drafting is not configured.' });
  if (drafting) return sendJson(response, 409, { error: 'A script is already being drafted.' });
  drafting = true;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 4096) return sendJson(response, 413, { error: 'Topic request is too large.' });
      chunks.push(chunk);
    }
    let topic;
    try {
      topic = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.topic;
    } catch {
      return sendJson(response, 400, { error: 'Invalid request.' });
    }
    if (typeof topic !== 'string' || !topic.trim() || topic.length > 500) {
      return sendJson(response, 400, { error: 'Enter a topic of 1–500 characters.' });
    }
    const script = await generateScript(topic.trim());
    sendJson(response, 200, { script });
  } catch {
    if (!response.destroyed) sendJson(response, 502, { error: 'The configured AI provider could not generate a script.' });
  } finally {
    drafting = false;
  }
}

async function previewVoice(request, response) {
  if (request.headers.origin !== `http://${request.headers.host}` ||
      request.headers['content-type'] !== 'application/json') {
    return sendJson(response, 403, { error: 'Use the local workbench to preview narration.' });
  }
  if (previewingVoice) return sendJson(response, 409, { error: 'A voice preview is already running.' });
  previewingVoice = true;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 20_000) return sendJson(response, 413, { error: 'Narration request is too large.' });
      chunks.push(chunk);
    }
    let text;
    try {
      text = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.text?.trim();
    } catch {
      return sendJson(response, 400, { error: 'Invalid narration request.' });
    }
    if (!text || text.length > 2500) return sendJson(response, 400, { error: 'Enter 1–2,500 characters of narration.' });
    const { audio, duration } = await getNarration(text);
    response.writeHead(200, {
      'Content-Type': 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'no-store',
      'X-Narration-Duration': duration.toFixed(3),
    }).end(audio);
  } catch {
    if (!response.destroyed) sendJson(response, 500, { error: 'Voice preview failed. Check the Windows English voice and retry.' });
  } finally {
    previewingVoice = false;
  }
}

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
  ['/project-library.js', ['project-library.js', 'text/javascript; charset=utf-8']],
  ['/moon-sample.js', ['moon-sample.js', 'text/javascript; charset=utf-8']],
  ['/reference-input.js', ['reference-input.js', 'text/javascript; charset=utf-8']],
  ['/character-fixture.svg', ['character-fixture.svg', 'image/svg+xml']],
]);

const server = createServer(async (request, response) => {
  if (!allowedHosts.has(request.headers.host)) {
    response.writeHead(403).end('Use the local workbench address.');
    return;
  }
  if (request.method === 'GET' && request.url === '/api/capabilities') {
    sendJson(response, 200, { aiScript: isAiScriptConfigured(), aiImage: isAiImageConfigured() });
    return;
  }
  if (request.method === 'POST' && request.url === '/api/script') {
    await draftScript(request, response);
    return;
  }
  if (request.method === 'POST' && request.url === '/api/image') {
    await renderSceneImage(request, response);
    return;
  }
  if (request.method === 'POST' && request.url === '/api/voice') {
    await previewVoice(request, response);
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

server.on('listening', () => {
  const activePort = server.address().port;
  const address = `127.0.0.1:${activePort}`;
  allowedHosts.add(address);
  allowedHosts.add(`localhost:${activePort}`);
  console.log(`YouTube AI workbench: http://${address}`);
  if (openOnStart && process.platform === 'win32') {
    execFile('explorer.exe', [`http://${address}/`], { windowsHide: true }, (error) => {
      if (error && error.code === 'ENOENT') console.error(`Open http://${address}/ in your browser.`);
    });
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    if (openOnStart) {
      console.log(`Port ${port} is occupied. Starting Studio on a free local port.`);
      server.listen(0, '127.0.0.1');
      return;
    }
    console.error(`Port ${port} is already in use. Close the existing Studio window or set YOUTUBE_AI_PORT to another port.`);
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1');
