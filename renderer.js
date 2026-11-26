(() => {
  'use strict';

  const palettes = {
    midnight: ['#111333', '#272962', '#9f94ff', '#d5efff'],
    peach: ['#4a2331', '#843f4e', '#ffd08e', '#ffead5'],
    paper: ['#203b35', '#346459', '#a3ddad', '#f5fee8'],
  };

  function wrappedText(context, value, width, maxLines) {
    const lines = [];
    let line = '';
    let truncated = false;
    for (const word of String(value || '').trim().split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && context.measureText(next).width > width) {
        lines.push(line);
        line = word;
        if (lines.length === maxLines) {
          truncated = true;
          break;
        }
      } else {
        line = next;
      }
    }
    if (line && !truncated) lines.push(line);
    return lines.map((value, index) => {
      const addEllipsis = truncated && index === maxLines - 1;
      if (!addEllipsis && context.measureText(value).width <= width) return value;
      while (value && context.measureText(`${value}…`).width > width) value = value.slice(0, -1);
      return `${value.trimEnd()}…`;
    });
  }

  const images = new Map();
  const drawRevisions = new WeakMap();

  function loadPicture(source) {
    if (images.has(source)) return images.get(source);
    const picture = new Image();
    const entry = { picture, ready: false, readyPromise: null };
    picture.src = source;
    entry.readyPromise = picture.decode().then(() => { entry.ready = true; });
    // Preview handles failed decoding separately. Export awaits the same promise.
    entry.readyPromise.catch(() => {});
    if (images.size >= 60) images.delete(images.keys().next().value);
    images.set(source, entry);
    return entry;
  }

  function draw(canvas, scene, fraction = 0, style = 'midnight') {
    const revision = {};
    drawRevisions.set(canvas, revision);
    const entry = scene?.image ? loadPicture(scene.image) : null;
    if (entry && !entry.ready) {
      entry.readyPromise.then(() => {
        if (drawRevisions.get(canvas) === revision) draw(canvas, scene, fraction, style);
      }).catch(() => {});
    }
    const context = canvas.getContext('2d');
    const [base, secondary, accent, foreground] = palettes[String(style).toLowerCase()] || palettes.midnight;
    context.save();
    context.scale(canvas.width / 1280, canvas.height / 720);
    const progress = Math.max(0, Math.min(1, Number(fraction) || 0));
    const background = context.createLinearGradient(0, 0, 1280, 720);
    background.addColorStop(0, base);
    background.addColorStop(1, secondary);
    context.fillStyle = background;
    context.fillRect(0, 0, 1280, 720);

    if (entry?.ready) {
      const picture = entry.picture;
      const scale = Math.max(1280 / picture.naturalWidth, 720 / picture.naturalHeight) * (1 + progress * 0.05);
      const width = picture.naturalWidth * scale;
      const height = picture.naturalHeight * scale;
      context.drawImage(picture, (1280 - width) / 2, (720 - height) / 2, width, height);
    } else {
    context.fillStyle = '#ffffff18';
    for (let y = 36; y < 700; y += 30) {
      for (let x = 36; x < 1260; x += 30) context.fillRect(x, y, 2, 2);
    }

    context.save();
    context.translate(975, 306 + Math.sin(progress * 2 * Math.PI) * 20);
    context.rotate(-0.35 + progress * 0.45);
    for (let radius = 80; radius <= 240; radius += 40) {
      context.beginPath();
      context.ellipse(0, 0, radius, radius * 0.61, 0, 0, Math.PI * 2);
      context.strokeStyle = accent;
      context.globalAlpha = 0.22 + (240 - radius) / 550;
      context.lineWidth = 2;
      context.stroke();
    }
    const orbit = progress * Math.PI * 2;
    context.globalAlpha = 1;
    context.fillStyle = accent;
    context.beginPath();
    context.arc(Math.cos(orbit) * 200, Math.sin(orbit) * 122, 11, 0, Math.PI * 2);
    context.fill();
    context.restore();

    context.fillStyle = accent;
    context.fillRect(76, 187, 64, 5);
    context.font = '700 65px system-ui, sans-serif';
    context.fillStyle = foreground;
    wrappedText(context, scene?.visual || scene?.title || 'Your next story', 645, 3).forEach((line, index) => {
      context.fillText(line, 76, 278 + index * 76);
    });
    }

    const caption = scene?.narration || scene?.text;
    if (caption) {
      context.fillStyle = '#080b1d88';
      context.fillRect(76, 540, 1128, 130);
      context.font = '500 28px system-ui, sans-serif';
      context.fillStyle = '#ffffff';
      wrappedText(context, caption, 1055, 3).forEach((line, index) => {
        context.fillText(line, 110, 579 + index * 32);
      });
    }
    context.restore();
  }

  async function exportVideo(scenes, style, onProgress = () => {}) {
    if (document.hidden) throw new Error('Bring this tab to the foreground before exporting.');
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    if (!window.MediaRecorder || typeof canvas.captureStream !== 'function') {
      throw new Error('This browser cannot export WebM. Try a recent desktop Chrome or Edge.');
    }
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      .find((candidate) => MediaRecorder.isTypeSupported(candidate));
    if (!mimeType) throw new Error('This browser has no supported WebM video encoder.');
    if (!scenes.length) throw new Error('Add at least one scene before exporting.');
    try {
      await Promise.all(scenes.filter((scene) => scene.image).map((scene) => loadPicture(scene.image).readyPromise));
    } catch {
      throw new Error('A scene image could not be loaded. Replace it and update the preview.');
    }
    if (document.hidden) throw new Error('Bring this tab to the foreground before exporting.');

    let total = 0;
    const timeline = scenes.map((scene) => {
      const duration = Number(scene.duration);
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('Every scene needs a positive duration.');
      const start = total;
      total += duration * 1000;
      return { scene, start, end: total };
    });
    draw(canvas, timeline[0].scene, 0, style);
    const stream = canvas.captureStream(30);
    let frame;
    let visibilityChanged;
    try {
      return await new Promise((resolve, reject) => {
        const chunks = [];
        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 });
        const fail = (error) => {
          reject(error);
          if (recorder.state !== 'inactive') recorder.stop();
        };
        visibilityChanged = () => {
          if (document.hidden) fail(new Error('Recording paused because this tab was hidden. Return to the tab and export again.'));
        };
        recorder.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder.onerror = (event) => fail(event.error || new Error('WebM encoding failed.'));
        recorder.onstop = () => {
          if (!chunks.length) reject(new Error('The encoder did not produce a video.'));
          else resolve(new Blob(chunks, { type: 'video/webm' }));
        };
        recorder.start();
        document.addEventListener('visibilitychange', visibilityChanged);
        const started = performance.now();
        function tick(now) {
          try {
            const elapsed = Math.max(0, now - started);
            const current = timeline.find((item) => elapsed < item.end);
            if (!current) {
              onProgress(1);
              recorder.stop();
              return;
            }
            draw(canvas, current.scene, (elapsed - current.start) / (current.end - current.start), style);
            onProgress(elapsed / total);
            frame = requestAnimationFrame(tick);
          } catch (error) {
            fail(error);
          }
        }
        frame = requestAnimationFrame(tick);
      });
    } finally {
      if (visibilityChanged) document.removeEventListener('visibilitychange', visibilityChanged);
      cancelAnimationFrame(frame);
      stream.getTracks().forEach((track) => track.stop());
    }
  }

  const clips = new Map();
  const maxClipBytes = 64 * 1024 * 1024;
  let cachedBytes = 0;

  async function render({ scenes, style, onProgress = () => {}, onScene = () => {} }) {
    const result = [];
    for (const [index, scene] of scenes.entries()) {
      const key = JSON.stringify([style, scene]);
      let clip = clips.get(key);
      onScene({ index, count: scenes.length, reused: Boolean(clip) });
      if (clip) {
        clips.delete(key);
        clips.set(key, clip);
      } else {
        try {
          clip = await exportVideo([scene], style, (fraction) => onProgress((index + fraction) / scenes.length));
        } catch (error) {
          throw new Error(`Scene ${index + 1}: ${error.message} Earlier successful scenes are cached for retry.`);
        }
        if (clip.size <= maxClipBytes) {
          while (cachedBytes + clip.size > maxClipBytes || clips.size >= 45) {
            const oldest = clips.keys().next().value;
            cachedBytes -= clips.get(oldest).size;
            clips.delete(oldest);
          }
          clips.set(key, clip);
          cachedBytes += clip.size;
        }
      }
      result.push(clip);
      onProgress((index + 1) / scenes.length);
    }
    return result;
  }

  window.VideoRenderer = { draw, exportVideo, render };
})();
