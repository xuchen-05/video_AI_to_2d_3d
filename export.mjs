import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const commandOptions = { windowsHide: true, timeout: 180_000, maxBuffer: 1024 * 1024 };
const voiceScript = fileURLToPath(new URL('./voice.ps1', import.meta.url));
const narrationCache = new Map();

export async function getNarration(text) {
  const existing = narrationCache.get(text);
  if (existing) return existing;
  const task = synthesizeNarration(text);
  if (narrationCache.size >= 30) narrationCache.delete(narrationCache.keys().next().value);
  narrationCache.set(text, task);
  try {
    return await task;
  } catch (error) {
    if (narrationCache.get(text) === task) narrationCache.delete(text);
    throw error;
  }
}

async function synthesizeNarration(text) {
  const directory = await mkdtemp(join(tmpdir(), 'youtube-ai-voice-'));
  const metadata = join(directory, 'scenes.json');
  const output = join(directory, 'voice-0.wav');
  try {
    await writeFile(metadata, JSON.stringify([{ text }]));
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', voiceScript, directory], commandOptions);
    const { stdout } = await run('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output,
    ], commandOptions);
    const duration = Number(stdout.trim());
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Narration duration unavailable.');
    return { audio: await readFile(output), duration };
  } finally {
    await Promise.all([metadata, output].map((file) => rm(file, { force: true })));
    await rmdir(directory);
  }
}

export function readExportPayload(body) {
  const magic = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
  if (body.length < 9) throw new Error('Missing export data.');
  const size = body.readUInt32BE();
  if (size === 0 || size > 128_000 || !body.subarray(4 + size, 8 + size).equals(magic)) {
    throw new Error('Invalid scene data or WebM recording.');
  }
  const metadata = JSON.parse(body.toString('utf8', 4, 4 + size));
  const scenes = Array.isArray(metadata) ? metadata : metadata?.scenes;
  if (!Array.isArray(scenes) || scenes.length < 1 || scenes.length > 30 ||
      scenes.some((scene) => !scene || typeof scene.text !== 'string' ||
        !scene.text.trim() || scene.text.length > 2500 || !Number.isFinite(scene.duration) ||
        scene.duration < 1 || scene.duration > 60)) {
    throw new Error('Provide 1–30 scenes with narration and valid durations.');
  }
  if (scenes.reduce((total, scene) => total + scene.duration, 0) > 300) {
    throw new Error('Exports are limited to five minutes.');
  }
  let offset = 4 + size;
  if (Array.isArray(metadata)) return { scenes, video: body.subarray(offset) };
  const { clipSizes } = metadata;
  if (!Array.isArray(clipSizes) || clipSizes.length !== scenes.length) throw new Error('Missing scene clips.');
  const clips = clipSizes.map((length) => {
    if (!Number.isSafeInteger(length) || length < 4 || length > body.length - offset ||
        !body.subarray(offset, offset + 4).equals(magic)) throw new Error('Invalid scene clip.');
    const clip = body.subarray(offset, offset + length);
    offset += length;
    return clip;
  });
  if (offset !== body.length) throw new Error('Unexpected trailing scene data.');
  return { scenes, clips };
}

function tempoFilters(speed) {
  const filters = [];
  while (speed > 2) {
    filters.push('atempo=2');
    speed /= 2;
  }
  if (speed > 1) filters.push(`atempo=${speed.toFixed(5)}`);
  return filters;
}

export async function createMp4({ scenes, video, clips }) {
  const directory = await mkdtemp(join(tmpdir(), 'youtube-ai-'));
  const inputs = (clips ?? [video]).map((_, index) => join(directory, `input-${index}.webm`));
  try {
    const output = join(directory, 'output.mp4');
    await Promise.all(inputs.map((file, index) => writeFile(file, clips?.[index] ?? video)));
    const files = scenes.map((_, index) => join(directory, `voice-${index}.wav`));
    const lengths = [];
    for (const [index, scene] of scenes.entries()) {
      const narration = await getNarration(scene.text);
      await writeFile(files[index], narration.audio);
      lengths.push(narration.duration);
    }

    const audioFilters = scenes.map((scene, index) => {
      const duration = scene.duration.toFixed(3);
      const filters = [
        'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=mono',
        ...tempoFilters(lengths[index] / (scene.duration * 0.96)),
        'apad', `atrim=duration=${duration}`, 'asetpts=PTS-STARTPTS',
      ];
      return `[${index + inputs.length}:a]${filters.join(',')}[a${index}]`;
    });
    const tracks = scenes.map((_, index) => `[a${index}]`).join('');
    audioFilters.push(`${tracks}concat=n=${scenes.length}:v=0:a=1[audio]`);
    const videoFilters = clips ? scenes.map((scene, index) => (
      `[${index}:v]setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=${scene.duration},trim=duration=${scene.duration},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[v${index}]`
    )) : [];
    if (clips) {
      videoFilters.push(`${scenes.map((_, index) => `[v${index}]`).join('')}concat=n=${scenes.length}:v=1:a=0[video]`);
    }
    const duration = scenes.reduce((total, scene) => total + scene.duration, 0).toFixed(3);
    await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', ...inputs.flatMap((file) => ['-threads', '2', '-i', file]),
      ...files.flatMap((file) => ['-i', file]), '-filter_complex', [...videoFilters, ...audioFilters].join(';'),
      '-map', clips ? '[video]' : '0:v:0', '-map', '[audio]',
      ...(clips ? [] : ['-vf', 'tpad=stop_mode=clone:stop_duration=1']),
      '-t', duration, '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-movflags', '+faststart', output,
    ], commandOptions);
    return await readFile(output);
  } finally {
    const files = [...inputs, join(directory, 'output.mp4'), ...scenes.map((_, index) => join(directory, `voice-${index}.wav`))];
    await Promise.all(files.map((file) => rm(file, { force: true })));
    await rmdir(directory);
  }
}
