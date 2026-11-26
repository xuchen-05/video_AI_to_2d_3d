import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createMp4, readExportPayload } from './export.mjs';

const run = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'youtube-ai-test-'));
const input = join(directory, 'sample.webm');
const output = join(directory, 'sample.mp4');
try {
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=4', '-c:v', 'libvpx-vp9', input]);
  const scenes = [{ text: 'Hello from the animation workbench.', duration: 2 }, { text: 'The second scene has its own narration.', duration: 2 }];
  const metadata = Buffer.from(JSON.stringify(scenes));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(metadata.length);
  const payload = Buffer.concat([prefix, metadata, await readFile(input)]);
  const fixture = await readFile(input);
  const segmentedMetadata = Buffer.from(JSON.stringify({ scenes, clipSizes: [fixture.length, fixture.length] }));
  const segmentedPrefix = Buffer.alloc(4);
  segmentedPrefix.writeUInt32BE(segmentedMetadata.length);
  const segmentedPayload = Buffer.concat([segmentedPrefix, segmentedMetadata, fixture, fixture]);
  assert.throws(() => readExportPayload(Buffer.alloc(8)));
  assert.throws(() => readExportPayload(segmentedPayload.subarray(0, -1)));
  assert.equal(readExportPayload(segmentedPayload).clips.length, 2);
  const result = await createMp4(readExportPayload(payload));
  await writeFile(output, result);
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output]);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.streams.map((stream) => stream.codec_name), ['h264', 'aac']);
  assert.ok(Math.abs(Number(report.format.duration) - 4) < 0.15);
  console.log('Verified H.264 video, AAC narration and 4-second duration.');

  if (process.argv.includes('--http')) {
    const port = '4187';
    const origin = `http://127.0.0.1:${port}`;
    const imageFixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0XkAAAAASUVORK5CYII=', 'base64');
    let imageCalls = 0;
    let providerCalls = 0;
    const provider = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      if (request.url === '/v1/images/generations') {
        imageCalls++;
        assert.equal(body.model, 'test-image-model');
        assert.equal(body.prompt, 'A lit rooftop with solar panels');
        if (imageCalls === 1) {
          response.writeHead(503).end('Temporary simulated provider failure');
        } else {
          response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            data: [{ b64_json: imageFixture.toString('base64') }],
          }));
        }
        return;
      }
      providerCalls++;
      assert.equal(body.model, 'test-model');
      assert.equal(body.messages.at(-1).content, 'Solar panels');
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        choices: [{ message: { content: 'Sunlight can power buildings.' } }],
      }));
    });
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    const server = spawn(process.execPath, ['server.mjs'], {
      env: {
        ...process.env, YOUTUBE_AI_PORT: port, YOUTUBE_AI_MODEL: 'test-model', YOUTUBE_AI_API_KEY: '',
        YOUTUBE_AI_API_URL: `http://127.0.0.1:${provider.address().port}/v1/chat/completions`,
        YOUTUBE_AI_IMAGE_URL: `http://127.0.0.1:${provider.address().port}/v1/images/generations`,
        YOUTUBE_AI_IMAGE_KEY: 'test-image-key',
        YOUTUBE_AI_IMAGE_MODEL: 'test-image-model',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
      await Promise.race([
        once(server.stdout, 'data'),
        once(server, 'exit').then(() => { throw new Error('Test server exited before listening.'); }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Test server did not start.')), 5000).unref()),
      ]);
      const route = await fetch(origin, { signal: AbortSignal.timeout(3000) });
      assert.equal(route.status, 200);
      const html = await route.text();
      assert.match(html, /Scene inspector/);
      for (const [tag, mime] of [['studio-style', 'text/css'], ['studio-app', 'text/javascript']]) {
        const asset = html.match(new RegExp(`id="${tag}"[^>]+(?:href|src)="([^"]+)"`))?.[1];
        assert.ok(asset, `Missing ${tag} URL`);
        const resource = await fetch(new URL(asset, origin), { signal: AbortSignal.timeout(3000) });
        assert.equal(resource.status, 200);
        assert.ok(resource.headers.get('content-type').startsWith(mime));
        assert.ok((await resource.text()).length > 100);
      }
      const capabilities = await fetch(`${origin}/api/capabilities`, { signal: AbortSignal.timeout(3000) });
      assert.deepEqual(await capabilities.json(), { aiScript: true, aiImage: true });
      const script = await fetch(`${origin}/api/script`, {
        method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: 'Solar panels' }), signal: AbortSignal.timeout(3000),
      });
      assert.equal(script.status, 200);
      assert.deepEqual(await script.json(), { script: 'Sunlight can power buildings.' });
      assert.equal(providerCalls, 1);
      const requestImage = (prompt) => fetch(`${origin}/api/image`, {
        method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }), signal: AbortSignal.timeout(3000),
      });
      const missingPrompt = await requestImage(' ');
      assert.equal(missingPrompt.status, 400);
      assert.equal(imageCalls, 0);
      const failedImage = await requestImage('A lit rooftop with solar panels');
      assert.equal(failedImage.status, 502);
      assert.ok((await failedImage.json()).error);
      const retriedImage = await requestImage('A lit rooftop with solar panels');
      if (!retriedImage.ok) assert.fail(`HTTP ${retriedImage.status}: ${await retriedImage.text()}`);
      assert.equal(retriedImage.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await retriedImage.arrayBuffer()), imageFixture);
      assert.equal(imageCalls, 2);
      const voice = await fetch(`${origin}/api/voice`, {
        method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: scenes[0].text }), signal: AbortSignal.timeout(30_000),
      });
      if (!voice.ok) assert.fail(`HTTP ${voice.status}: ${await voice.text()}`);
      assert.equal(voice.headers.get('content-type'), 'audio/wav');
      assert.ok(Number(voice.headers.get('x-narration-duration')) > 0);
      assert.equal(Buffer.from(await voice.arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
      const response = await fetch(`${origin}/api/export`, {
        method: 'POST', headers: { origin, 'Content-Type': 'application/octet-stream' },
        body: segmentedPayload, signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) assert.fail(`HTTP ${response.status}: ${await response.text()}`);
      assert.equal(response.headers.get('content-type'), 'video/mp4');
      const assembled = Buffer.from(await response.arrayBuffer());
      assert.ok(assembled.length > 1000);
      await writeFile(output, assembled);
      const { stdout: assembledProbe } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output]);
      assert.ok(Math.abs(Number(assembledProbe.trim()) - 4) < 0.15);
      console.log('Verified home page, simulated AI script and image providers (validation, failure and retry), narration WAV and narrated MP4 over HTTP.');
    } finally {
      server.kill();
      provider.close();
    }
  }
} finally {
  await Promise.all([input, output].map((file) => rm(file, { force: true })));
  await rmdir(directory);
}
