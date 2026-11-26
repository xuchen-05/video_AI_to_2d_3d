import "./renderer.js";

(() => {
  "use strict";

  const storageKey = "youtube-ai-workbench-v1";
  const sampleScript = [
    "Imagine a city where every rooftop catches sunlight. The buildings make part of the power they need.",
    "Solar panels turn sunlight into electricity. A battery can store extra power for when the sun goes down.",
    "The hardest part is deciding where solar helps most. Start with rooftops that get long hours of direct sun.",
  ].join("\n\n");
  const byId = (id) => document.getElementById(id);
  const ui = Object.fromEntries([
    "project-name", "script", "split", "sample", "style", "scenes", "canvas",
    "play", "timeline", "time", "scene-number", "scene-title", "narration", "visual",
    "duration", "up", "down", "update", "render", "export-video", "export-srt",
    "status", "save-status", "progress",
  ].map((id) => [id, byId(id)]));

  function splitScript(script) {
    const paragraphs = script.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const parts = paragraphs.flatMap((paragraph) => {
      const words = paragraph.split(/\s+/);
      const scenes = [];
      while (words.length > 0) scenes.push(words.splice(0, 35).join(" "));
      return scenes;
    });
    if (parts.length > 30) throw new Error("Use up to 30 scenes. Split a longer script into multiple projects.");
    return parts.map((part, index) => ({
      title: `Scene ${String(index + 1).padStart(2, "0")}`,
      text: part,
      visual: part.split(/[.!?]/)[0].slice(0, 90),
      duration: Math.min(15, Math.max(4, Math.ceil(part.split(/\s+/).length / 2.6))),
    }));
  }

  function readProject() {
    try {
      const result = JSON.parse(localStorage.getItem(storageKey));
      if (result && Array.isArray(result.scenes) && typeof result.script === "string") return result;
    } catch {
      // A browser may deny access to storage or contain an old project.
    }
    return { name: "Solar Cities", style: "midnight", script: sampleScript, scenes: splitScript(sampleScript) };
  }

  let project = readProject();
  let selected = 0;
  let preview = null;
  let recording = false;
  let frame = 0;
  let playbackTime = 0;
  let playbackStart = 0;

  const renderer = window.VideoRenderer;
  const total = (scenes) => scenes.reduce((seconds, scene) => seconds + scene.duration, 0);
  const version = () => JSON.stringify({ style: project.style, scenes: project.scenes });
  const hasUnsavedScene = () => {
    const scene = project.scenes[selected];
    return Boolean(scene && (
      ui["scene-title"].value.trim() !== scene.title || ui.narration.value.trim() !== scene.text ||
      ui.visual.value.trim() !== scene.visual || Number(ui.duration.value) !== scene.duration
    ));
  };
  const isCurrent = () => preview?.version === version() && !hasUnsavedScene();
  const say = (message) => { ui.status.textContent = message; };
  const fieldValue = (field) => field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;

  function setField(field, value) {
    if (!field) return;
    if (fieldValue(field)) field.value = value;
    else field.textContent = value;
  }

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(project));
      setField(ui["save-status"], "Applied changes saved locally");
    } catch {
      setField(ui["save-status"], "Local storage unavailable");
    }
  }

  function clock(seconds) {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  }

  function setTimeline(seconds, duration) {
    setField(ui.time, `${clock(seconds)} / ${clock(duration)}`);
    if (ui.timeline instanceof HTMLInputElement) {
      ui.timeline.max = duration;
      ui.timeline.value = seconds;
    } else if (ui.timeline) {
      ui.timeline.style.setProperty("--progress", `${duration ? seconds / duration * 100 : 0}%`);
    }
  }

  function drawAt(snapshot, seconds) {
    let offset = 0;
    for (let index = 0; index < snapshot.scenes.length; index++) {
      const scene = snapshot.scenes[index];
      if (seconds < offset + scene.duration || index === snapshot.scenes.length - 1) {
        renderer.draw(ui.canvas, scene, Math.min(1, (seconds - offset) / scene.duration), snapshot.style);
        break;
      }
      offset += scene.duration;
    }
    setTimeline(seconds, total(snapshot.scenes));
  }

  function stopPlayback() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    ui.play.textContent = "Play preview";
  }

  function drawSelected() {
    if (!project.scenes[selected]) return;
    if (preview && !isCurrent()) {
      drawAt(preview, playbackTime);
      return;
    }
    renderer.draw(ui.canvas, project.scenes[selected], 0, project.style);
    const start = total(project.scenes.slice(0, selected));
    setTimeline(start, total(project.scenes));
  }

  function syncButtons() {
    const current = isCurrent();
    ui.play.disabled = !preview || recording;
    ui.render.disabled = recording || project.scenes.length === 0 || hasUnsavedScene();
    ui["export-video"].disabled = recording || !current;
    ui["export-srt"].disabled = recording || !current;
    if (ui.up) ui.up.disabled = selected <= 0;
    if (ui.down) ui.down.disabled = selected >= project.scenes.length - 1;
  }

  function listScenes() {
    ui.scenes.replaceChildren();
    project.scenes.forEach((scene, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "scene-card";
      button.classList.toggle("active", index === selected);
      button.setAttribute("aria-pressed", String(index === selected));
      const title = document.createElement("strong");
      title.textContent = scene.title;
      const synopsis = document.createElement("span");
      synopsis.textContent = scene.text;
      const duration = document.createElement("small");
      duration.textContent = `${scene.duration}s`;
      button.append(title, synopsis, duration);
      button.addEventListener("click", () => {
        if (index !== selected && mayDiscardSceneEdit()) selectScene(index);
      });
      ui.scenes.append(button);
    });
  }

  function selectScene(index) {
    stopPlayback();
    selected = index;
    const scene = project.scenes[selected];
    setField(ui["scene-number"], String(selected + 1).padStart(2, "0"));
    setField(ui["scene-title"], scene.title);
    setField(ui.narration, scene.text);
    setField(ui.visual, scene.visual);
    setField(ui.duration, scene.duration);
    listScenes();
    syncButtons();
    drawSelected();
  }

  function markDraft() {
    stopPlayback();
    save();
    syncButtons();
    if (!isCurrent()) say(preview ? "Draft changed · last preview is still playable" : "Draft · generate a preview when ready");
  }

  function mayDiscardSceneEdit() {
    return !hasUnsavedScene() || window.confirm("Discard the unapplied scene edits? Choose Cancel to return and click Update scene.");
  }

  function buildFromScript() {
    try {
      const scenes = splitScript(ui.script.value);
      if (scenes.length === 0) {
        say("Enter a script before splitting it into scenes.");
        return;
      }
      if (!renderer) throw new Error("The preview renderer could not be loaded.");
      if (project.scenes.length &&
          !window.confirm("Replace the current storyboard with scenes from this script?")) return;
      project.script = ui.script.value;
      project.scenes = scenes;
      markDraft();
      selectScene(0);
    } catch (error) {
      say(error.message);
    }
  }

  function saveScene() {
    const scene = project.scenes[selected];
    const duration = Number(ui.duration.value);
    const text = ui.narration.value.trim();
    if (!text || !Number.isFinite(duration) || duration < 1 || duration > 60) {
      say("Provide narration and a duration from 1 to 60 seconds.");
      return;
    }
    const title = fieldValue(ui["scene-title"]) ? ui["scene-title"].value.trim() : "";
    Object.assign(scene, { title: title || scene.title, text, visual: ui.visual.value.trim(), duration });
    markDraft();
    selectScene(selected);
  }

  function moveScene(step) {
    if (hasUnsavedScene()) {
      say("Click Update scene before reordering.");
      return;
    }
    const target = selected + step;
    if (!project.scenes[target]) return;
    [project.scenes[selected], project.scenes[target]] = [project.scenes[target], project.scenes[selected]];
    markDraft();
    selectScene(target);
  }

  function tick(timestamp) {
    const duration = total(preview.scenes);
    playbackTime = Math.min((timestamp - playbackStart) / 1000, duration);
    drawAt(preview, playbackTime);
    if (playbackTime < duration) frame = requestAnimationFrame(tick);
    else stopPlayback();
  }

  function togglePlayback() {
    if (frame) {
      stopPlayback();
      return;
    }
    if (playbackTime >= total(preview.scenes)) playbackTime = 0;
    playbackStart = performance.now() - playbackTime * 1000;
    ui.play.textContent = "Pause preview";
    frame = requestAnimationFrame(tick);
  }

  function download(blob, extension) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${project.name.trim().replace(/[^a-z0-9_-]+/gi, "-") || "animation"}.${extension}`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function srtTime(seconds) {
    const millis = Math.round(seconds * 1000);
    const part = (value) => String(value).padStart(2, "0");
    return `${part(Math.floor(millis / 3600000))}:${part(Math.floor(millis / 60000) % 60)}:${part(Math.floor(millis / 1000) % 60)},${String(millis % 1000).padStart(3, "0")}`;
  }

  function exportSrt() {
    if (!isCurrent()) return;
    let start = 0;
    const captions = preview.scenes.map((scene, index) => {
      const end = start + scene.duration;
      const block = `${index + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${scene.text}\n`;
      start = end;
      return block;
    });
    download(new Blob([captions.join("\n")], { type: "text/plain;charset=utf-8" }), "srt");
  }

  function generatePreview() {
    stopPlayback();
    preview = { scenes: structuredClone(project.scenes), style: project.style, version: version() };
    playbackTime = 0;
    drawAt(preview, 0);
    syncButtons();
    say("Visual preview ready. Narration is added during MP4 export.");
  }

  async function exportVideo() {
    if (!isCurrent() || recording) return;
    if (total(preview.scenes) > 300) {
      say("MP4 exports are limited to five minutes. Shorten the storyboard and update the preview.");
      return;
    }
    recording = true;
    const snapshot = preview;
    syncButtons();
    const progress = (fraction) => {
      if (ui.progress instanceof HTMLProgressElement) {
        ui.progress.hidden = false;
        ui.progress.value = fraction * ui.progress.max;
      }
      say(`Rendering video… ${Math.round(fraction * 100)}%. Keep this tab open.`);
    };
    progress(0);
    try {
      const video = await renderer.render({ ...snapshot, onProgress: progress });
      const metadata = new TextEncoder().encode(JSON.stringify(snapshot.scenes.map(({ text, duration }) => ({ text, duration }))));
      const length = new DataView(new ArrayBuffer(4));
      length.setUint32(0, metadata.byteLength);
      say("Adding narration and encoding MP4…");
      if (ui.progress instanceof HTMLProgressElement) ui.progress.removeAttribute("value");
      const response = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Blob([length.buffer, metadata, video]),
      });
      if (!response.ok) throw new Error(await response.text());
      download(await response.blob(), "mp4");
      say(isCurrent() ? "MP4 with narration exported" : "Previous preview exported · current draft has changes");
    } catch (error) {
      say(`Could not export video: ${error.message}`);
    } finally {
      recording = false;
      if (ui.progress) ui.progress.hidden = true;
      syncButtons();
    }
  }

  setField(ui["project-name"], project.name);
  ui.script.value = project.script;
  if (ui.style) ui.style.value = project.style;
  ui["project-name"]?.addEventListener("input", () => {
    project.name = ui["project-name"].value;
    save();
  });
  ui.style?.addEventListener("change", () => {
    project.style = ui.style.value;
    markDraft();
    drawSelected();
  });
  ui.split.addEventListener("click", buildFromScript);
  ui.sample?.addEventListener("click", () => {
    ui.script.value = sampleScript;
    buildFromScript();
  });
  ui.up?.addEventListener("click", () => moveScene(-1));
  ui.down?.addEventListener("click", () => moveScene(1));
  ui.update.addEventListener("click", saveScene);
  for (const field of [ui["scene-title"], ui.narration, ui.visual, ui.duration]) {
    field.addEventListener("input", () => {
      syncButtons();
      if (hasUnsavedScene()) say("Click Update scene to apply these edits before exporting.");
    });
  }
  ui.play.addEventListener("click", togglePlayback);
  ui.render.addEventListener("click", generatePreview);
  ui["export-srt"].addEventListener("click", exportSrt);
  ui["export-video"].addEventListener("click", exportVideo);
  const topicTools = byId("topic-tools");
  const topicField = byId("topic");
  const generateScript = byId("generate-script");

  generateScript.addEventListener("click", async () => {
    const topic = topicField.value.trim();
    if (!topic) {
      say("Enter a video topic first.");
      topicField.focus();
      return;
    }
    const existingScript = ui.script.value;
    if (existingScript.trim() && !window.confirm("Replace the script input with a new AI draft? The storyboard will stay as it is.")) return;
    generateScript.disabled = true;
    say("Drafting an English script…");
    try {
      const response = await fetch("/api/script", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic }), signal: AbortSignal.timeout(65_000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (ui.script.value !== existingScript) {
        say("The script was edited while AI was drafting. Your edit was kept.");
        return;
      }
      ui.script.value = data.script;
      ui.script.focus();
      say("AI draft ready. Review it before creating a storyboard.");
    } catch (error) {
      say(`Could not draft script: ${error.message}`);
    } finally {
      generateScript.disabled = false;
    }
  });

  fetch("/api/capabilities").then((response) => response.json()).then(({ aiScript }) => {
    topicTools.hidden = !aiScript;
  }).catch(() => {});
  ui.timeline?.addEventListener("input", () => {
    if (!preview) return;
    stopPlayback();
    playbackTime = Number(ui.timeline.value);
    drawAt(preview, playbackTime);
  });
  if (renderer && project.scenes.length) {
    selectScene(0);
    generatePreview();
  } else {
    say("The preview renderer could not be loaded.");
  }
})();
