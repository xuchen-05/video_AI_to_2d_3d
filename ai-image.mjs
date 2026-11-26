const maxPromptLength = 2500;
const maxImageBytes = 12 * 1024 * 1024;
const maxResponseBytes = Math.ceil(maxImageBytes / 3) * 4 + 65_536;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function config() {
  const address = process.env.YOUTUBE_AI_IMAGE_URL?.trim();
  const model = process.env.YOUTUBE_AI_IMAGE_MODEL?.trim();
  const key = process.env.YOUTUBE_AI_IMAGE_KEY?.trim();
  if (!address || !model) return null;
  try {
    const url = new URL(address);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.hash ||
        (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        (!local && !key)) return null;
    return { url, model, key };
  } catch {
    return null;
  }
}

export function isAiImageConfigured() {
  return config() !== null;
}

function imageError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidImage() {
  return imageError('AI_INVALID_RESPONSE', 'The provider must return one PNG, JPEG, or WebP image as b64_json.');
}

async function readImageResponse(response) {
  if (!response.body) throw invalidImage();
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        await reader.cancel();
        throw invalidImage();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  let result;
  try {
    result = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } catch {
    throw invalidImage();
  }
  const base64 = result?.data?.[0]?.b64_json;
  if (typeof base64 !== 'string' || !base64 || base64.length % 4 ||
      base64.length > Math.ceil(maxImageBytes / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw invalidImage();
  const image = Buffer.from(base64, 'base64');
  if (image.length > maxImageBytes) throw invalidImage();
  let contentType;
  if (image.subarray(0, 8).equals(pngSignature)) contentType = 'image/png';
  else if (image[0] === 255 && image[1] === 216 && image[2] === 255) contentType = 'image/jpeg';
  else if (image.length >= 16 && image.toString('ascii', 0, 4) === 'RIFF' &&
           image.toString('ascii', 8, 12) === 'WEBP') contentType = 'image/webp';
  else throw invalidImage();
  return { image, contentType };
}

export async function generateImage(prompt) {
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text || text.length > maxPromptLength) {
    throw imageError('INVALID_PROMPT', `Enter an image prompt from 1 to ${maxPromptLength} characters.`);
  }
  const options = config();
  if (!options) throw imageError('AI_UNAVAILABLE', 'AI image generation is not configured.');
  const headers = { 'Content-Type': 'application/json' };
  if (options.key) headers.Authorization = `Bearer ${options.key}`;
  try {
    const response = await fetch(options.url, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({ model: options.model, prompt: text, n: 1 }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw imageError('AI_PROVIDER_ERROR', 'The image provider rejected the request. Check its configuration and try again.');
    }
    return await readImageResponse(response);
  } catch (error) {
    if (['AI_PROVIDER_ERROR', 'AI_INVALID_RESPONSE'].includes(error.code)) throw error;
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw imageError('AI_TIMEOUT', 'Image generation timed out. Please try again.');
    }
    throw imageError('AI_PROVIDER_ERROR', 'Could not reach the image provider. Check its configuration and try again.');
  }
}
