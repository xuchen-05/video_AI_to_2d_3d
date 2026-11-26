import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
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
  assert.throws(() => readExportPayload(Buffer.alloc(8)));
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
    const server = spawn(process.execPath, ['server.mjs'], {
      env: { ...process.env, YOUTUBE_AI_PORT: port }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
      await Promise.race([
        once(server.stdout, 'data'),
        once(server, 'exit').then(() => { throw new Error('Test server exited before listening.'); }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Test server did not start.')), 5000).unref()),
      ]);
      const route = await fetch(origin, { signal: AbortSignal.timeout(3000) });
      assert.equal(route.status, 200);
      const response = await fetch(`${origin}/api/export`, {
        method: 'POST', headers: { origin, 'Content-Type': 'application/octet-stream' },
        body: payload, signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) assert.fail(`HTTP ${response.status}: ${await response.text()}`);
      assert.equal(response.headers.get('content-type'), 'video/mp4');
      assert.ok((await response.arrayBuffer()).byteLength > 1000);
      console.log('Verified home page and narrated MP4 export over HTTP.');
    } finally {
      server.kill();
    }
  }
} finally {
  await Promise.all([input, output].map((file) => rm(file, { force: true })));
  await rmdir(directory);
}
