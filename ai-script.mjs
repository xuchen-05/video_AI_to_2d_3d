const maximumTopicLength = 1000;
const maximumScriptLength = 6000;
const requestTimeoutMs = 30_000;

function getConfig() {
  const address = process.env.YOUTUBE_AI_API_URL?.trim();
  const model = process.env.YOUTUBE_AI_MODEL?.trim();
  const key = process.env.YOUTUBE_AI_API_KEY?.trim();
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

function scriptError(code, message) {
  return Object.assign(new Error(message), { code });
}

export function isAiScriptConfigured() {
  return getConfig() !== null;
}

export async function generateScript(topic) {
  const subject = typeof topic === 'string' ? topic.trim() : '';
  if (!subject || subject.length > maximumTopicLength) {
    throw scriptError('INVALID_TOPIC', `Enter a topic from 1 to ${maximumTopicLength} characters.`);
  }

  const config = getConfig();
  if (!config) throw scriptError('AI_UNAVAILABLE', 'AI script generation is not configured.');

  const headers = { 'Content-Type': 'application/json' };
  if (config.key) headers.Authorization = `Bearer ${config.key}`;

  let content;
  try {
    const response = await fetch(config.url, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeoutMs),
      body: JSON.stringify({
        model: config.model,
        messages: [
          {
            role: 'system',
            content: [
              'Write original spoken narration for a 30–60 second YouTube animation, in English.',
              'Use 3–5 short paragraphs, separated by blank lines, one paragraph per scene.',
              'Return plain narration only. Omit headings, timestamps, visual directions and markdown.',
            ].join(' '),
          },
          { role: 'user', content: subject },
        ],
      }),
    });

    if (!response.ok) {
      await response.body?.cancel();
      throw scriptError('AI_PROVIDER_ERROR', 'The AI provider could not generate a script. Check its configuration and try again.');
    }
    const result = await response.json();
    content = result?.choices?.[0]?.message?.content;
  } catch (error) {
    if (error.code === 'AI_PROVIDER_ERROR') throw error;
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw scriptError('AI_TIMEOUT', 'Script generation timed out. Please try again.');
    }
    throw scriptError('AI_PROVIDER_ERROR', 'The AI provider could not generate a script. Check its configuration and try again.');
  }

  const script = typeof content === 'string' ? content.trim() : '';
  if (!script || script.length > maximumScriptLength) {
    throw scriptError('AI_INVALID_RESPONSE', 'The AI provider returned an unusable script. Please try again.');
  }
  return script;
}
