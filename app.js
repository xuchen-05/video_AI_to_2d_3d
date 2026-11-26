import "./renderer.js";
import { createProjectLibrary } from "./project-library.js";
import { createMoonSample } from "./moon-sample.js";
import { normalizeYoutubeUrl, subtitlesToScript } from "./reference-input.js";

(() => {
  "use strict";

  const library = createProjectLibrary();
  const byId = (id) => document.getElementById(id);
  const ui = Object.fromEntries([
    "project-name", "script", "split", "sample", "style", "scenes", "canvas",
    "play", "timeline", "time", "scene-number", "scene-title", "narration", "visual",
    "duration", "up", "down", "render", "export-video", "export-srt", "preview-empty", "preview-version",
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

  function emptyProject() {
    return { name: "Untitled project", style: "midnight", script: "", scenes: [] };
  }

  let projectId = library.activeId;
  let project = library.read(projectId) ?? emptyProject();
  let personalProject = null;
  let selected = 0;
  let preview = project.preview ?? null;
  let recording = false;
  let frame = 0;
  let playbackTime = 0;
  let playbackStart = 0;
  let voiceRequest = null;
  let voiceUrl = null;
  let voiceDuration = null;
  const voiceButton = byId("preview-voice");
  const voiceAudio = byId("voice-audio");
  const fitNarration = byId("fit-narration");
  const projectList = byId("project-list");
  const newProject = byId("new-project");
  const saveExample = byId("save-example");
  const referenceInput = byId("youtube-reference");
  const referenceLink = byId("reference-link");
  const subtitleFile = byId("subtitle-file");
  const referenceStatus = byId("reference-status");
  const presenterExample = byId("presenter-example");
  const imageInput = byId("scene-image-input");
  const imageThumb = byId("scene-image-thumb");
  const removeImage = byId("scene-image-remove");
  const imageStatus = byId("scene-image-status");
  const imageTools = byId("scene-image-tools");
  const imagePrompt = byId("scene-image-prompt");
  const generateImage = byId("generate-scene-image");
  let imageImport = null;
  let imageRequest = null;

  const renderer = window.VideoRenderer;
  const total = (scenes) => scenes.reduce((seconds, scene) => seconds + scene.duration, 0);
  const version = () => JSON.stringify({ style: project.style, scenes: project.scenes });
  const scriptChanged = () => ui.script.value.trim() !== project.script.trim();
  const validScene = (scene) => scene.text.trim() && Number.isFinite(scene.duration) &&
    scene.duration >= 1 && scene.duration <= 60;
  const isCurrent = () => preview?.version === version() && !scriptChanged();
  const say = (message) => { ui.status.textContent = message; };
  const fieldValue = (field) => field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;

  function setField(field, value) {
    if (!field) return;
    if (fieldValue(field)) field.value = value;
    else field.textContent = value;
  }

  function refreshProjectList() {
    const list = library.list();
    const options = list.map(({ id, name }) => new Option(name || "Untitled project", id));
    if (!projectId) options.unshift(new Option("Unsaved project", ""));
    projectList.replaceChildren(...options);
    projectList.value = projectId ?? "";
  }

  function save() {
    if (personalProject) return true;
    try {
      if (!projectId) projectId = library.create(project);
      else library.save(projectId, project);
      refreshProjectList();
      setField(ui["save-status"], "Draft saved locally");
      return true;
    } catch (error) {
      setField(ui["save-status"], error.code === "STORAGE_LIMIT" ? "Storage full · changes not saved" : "Changes could not be saved");
      return false;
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
    presenterExample.disabled = recording || Boolean(personalProject);
    projectList.disabled = recording || Boolean(personalProject);
    newProject.disabled = recording || Boolean(personalProject);
    saveExample.disabled = recording;
    saveExample.hidden = !personalProject;
    imageInput.disabled = recording || !project.scenes[selected];
    removeImage.disabled = recording;
    imagePrompt.disabled = recording || !project.scenes[selected];
    generateImage.disabled = imagePrompt.disabled || !imagePrompt.value.trim() || Boolean(imageRequest);
    ui.play.disabled = !preview || recording;
    ui.split.disabled = recording || !ui.script.value.trim();
    ui.render.disabled = recording || !project.scenes.length || scriptChanged() || current ||
      !project.scenes.every(validScene);
    ui["export-video"].disabled = recording || !current;
    ui["export-srt"].disabled = recording || !current;
    voiceButton.disabled = recording || Boolean(voiceRequest) || !project.scenes[selected]?.text.trim();
    fitNarration.disabled = recording || scriptChanged() || project.scenes.some(
      (scene, index) => index !== selected && !validScene(scene),
    );
    ui["preview-empty"].hidden = Boolean(preview);
    ui["preview-version"].textContent = preview && !current ? "Previous preview" : "16:9 · 720p";
    for (const field of [ui["scene-title"], ui.narration, ui.visual, ui.duration]) {
      field.disabled = !project.scenes.length;
    }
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
      button.dataset.changed = String(Boolean(preview && JSON.stringify(scene) !== JSON.stringify(preview.scenes[index])));
      const title = document.createElement("strong");
      title.textContent = scene.title || `Scene ${index + 1}`;
      const synopsis = document.createElement("span");
      synopsis.textContent = scene.text;
      const duration = document.createElement("small");
      duration.textContent = `${scene.duration}s`;
      button.append(title, synopsis, duration);
      button.addEventListener("click", () => {
        if (index !== selected) {
          selectScene(index);
          project.lastScene = index;
          save();
        }
      });
      ui.scenes.append(button);
    });
  }

  function selectScene(index) {
    cancelImageRequest();
    imageImport = null;
    imageInput.value = "";
    clearVoice();
    stopPlayback();
    selected = index;
    const scene = project.scenes[selected];
    imagePrompt.value = (scene?.visual || scene?.text || "").slice(0, 1000);
    showSceneImage(scene);
    if (!scene) {
      for (const field of [ui["scene-number"], ui["scene-title"], ui.narration, ui.visual, ui.duration]) setField(field, "");
      listScenes();
      syncButtons();
      return;
    }
    setField(ui["scene-number"], String(selected + 1).padStart(2, "0"));
    setField(ui["scene-title"], scene.title);
    setField(ui.narration, scene.text);
    setField(ui.visual, scene.visual);
    setField(ui.duration, scene.duration);
    listScenes();
    syncButtons();
    drawSelected();
  }

  function showSceneImage(scene) {
    imageThumb.hidden = !scene?.image;
    removeImage.hidden = !scene?.image;
    if (scene?.image) imageThumb.src = scene.image;
    else imageThumb.removeAttribute("src");
    imageStatus.textContent = scene?.image ? "Image attached to this scene." : "PNG, JPEG, or WebP. Up to 12 MB per file.";
  }

  async function importSceneImage() {
    const file = imageInput.files[0];
    imageInput.value = "";
    const scene = project.scenes[selected];
    if (!file || !scene || recording) return;
    cancelImageRequest();
    syncButtons();
    await attachSceneImage(file, scene);
  }

  async function attachSceneImage(file, scene) {
    const token = {};
    imageImport = token;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024) {
      imageStatus.textContent = "Choose a PNG, JPEG, or WebP under 12 MB.";
      return;
    }
    imageStatus.textContent = "Preparing image…";
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      if (imageImport !== token || scene !== project.scenes[selected] || recording) return;
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 1280 / bitmap.width, 720 / bitmap.height);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let image = canvas.toDataURL("image/jpeg", 0.8);
      if (image.length > 260_000) image = canvas.toDataURL("image/jpeg", 0.62);
      const otherImages = project.scenes.reduce((sum, item) => sum + (item === scene ? 0 : item.image?.length ?? 0), 0);
      if (image.length + otherImages > 1_200_000) {
        imageStatus.textContent = "This project reached its local image limit. Use a smaller image or remove another.";
        return;
      }
      scene.image = image;
      showSceneImage(scene);
      markDraft();
      listScenes();
    } catch {
      if (imageImport === token) imageStatus.textContent = "Could not open this image. Try a different file.";
    } finally {
      bitmap?.close();
      if (imageImport === token) imageImport = null;
    }
  }

  function cancelImageRequest() {
    imageRequest?.abort();
    imageRequest = null;
  }

  async function generateSceneImage() {
    const scene = project.scenes[selected];
    const prompt = imagePrompt.value.trim();
    if (!scene || !prompt || recording || imageRequest) return;
    const request = new AbortController();
    imageImport = null;
    imageRequest = request;
    syncButtons();
    imageStatus.textContent = "Generating an image for this scene…";
    try {
      const response = await fetch("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(100_000)]),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || "The image provider request failed.");
      }
      const image = await response.blob();
      if (imageRequest !== request || scene !== project.scenes[selected] || recording) return;
      await attachSceneImage(image, scene);
    } catch (error) {
      if (imageRequest === request && !request.signal.aborted) {
        imageStatus.textContent = `Could not generate an image: ${error.message} Try again.`;
      }
    } finally {
      if (imageRequest === request) {
        imageRequest = null;
        syncButtons();
      }
    }
  }

  function markDraft() {
    stopPlayback();
    save();
    syncButtons();
    if (!isCurrent()) say(scriptChanged() ? "Script changed. Generate a preview to use this script." :
      preview ? "Draft changed. Update the preview before exporting." : "Generate a preview when ready.");
  }

  function buildFromScript() {
    try {
      const scenes = splitScript(ui.script.value);
      if (scenes.length === 0) {
        say("Enter a script before splitting it into scenes.");
        return;
      }
      if (!renderer) throw new Error("The preview renderer could not be loaded.");
      if (scriptChanged() && project.scenes.length &&
          JSON.stringify(project.scenes) !== JSON.stringify(splitScript(project.script)) &&
          !window.confirm("Replace the current storyboard with scenes from this script?")) return;
      if (scriptChanged() || !project.scenes.length) {
        project.script = ui.script.value;
        project.scenes = scenes;
      }
      project.scriptDraft = ui.script.value;
      markDraft();
      selectScene(0);
      generatePreview();
    } catch (error) {
      say(error.message);
    }
  }

  function saveScene() {
    const scene = project.scenes[selected];
    const duration = Number(ui.duration.value);
    const text = ui.narration.value.trim();
    if (!scene) return;
    if (imageRequest) {
      cancelImageRequest();
      imageImport = null;
      showSceneImage(scene);
    }
    if (text !== scene.text) clearVoice();
    const title = fieldValue(ui["scene-title"]) ? ui["scene-title"].value.trim() : "";
    Object.assign(scene, {
      title, text, visual: ui.visual.value.trim(),
      duration: Number.isFinite(duration) ? duration : 0,
    });
    markDraft();
    listScenes();
    if (!validScene(scene)) say(`Scene ${selected + 1} needs narration and a duration from 1 to 60 seconds.`);
  }

  function moveScene(step) {
    const target = selected + step;
    if (!project.scenes[target]) return;
    [project.scenes[selected], project.scenes[target]] = [project.scenes[target], project.scenes[selected]];
    markDraft();
    selectScene(target);
  }

  function clearVoice() {
    voiceRequest?.abort();
    voiceRequest = null;
    voiceAudio.pause();
    voiceAudio.removeAttribute("src");
    if (voiceUrl) URL.revokeObjectURL(voiceUrl);
    voiceUrl = null;
    voiceDuration = null;
    voiceAudio.hidden = true;
    fitNarration.hidden = true;
  }

  async function previewVoice() {
    const scene = project.scenes[selected];
    if (!scene?.text.trim() || recording) return;
    clearVoice();
    const controller = new AbortController();
    voiceRequest = controller;
    syncButtons();
    say("Preparing this scene’s narration…");
    try {
      const response = await fetch("/api/voice", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: scene.text }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      const duration = Number(response.headers.get("X-Narration-Duration"));
      const audio = await response.blob();
      if (voiceRequest !== controller) return;
      if (!Number.isFinite(duration) || duration <= 0) throw new Error("Narration duration unavailable.");
      voiceDuration = Math.max(1, Math.ceil(duration / 0.96 * 10) / 10);
      voiceUrl = URL.createObjectURL(audio);
      voiceAudio.src = voiceUrl;
      voiceAudio.hidden = false;
      fitNarration.hidden = voiceDuration > 60;
      fitNarration.textContent = `Fit scene to voice · ${voiceDuration}s`;
      syncButtons();
      say(voiceDuration > 60 ? "Voice ready. Split this narration to fit the 60-second scene limit." :
        "Voice ready. Play it here or fit this scene to its narration.");
    } catch (error) {
      if (voiceRequest === controller) say(`Could not preview voice: ${error.message}`);
    } finally {
      if (voiceRequest === controller) {
        voiceRequest = null;
        syncButtons();
      }
    }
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
    if (!project.scenes.length || scriptChanged() || !project.scenes.every(validScene)) {
      say("Generate from the current script or fix incomplete scenes before updating the preview.");
      return;
    }
    stopPlayback();
    preview = { scenes: structuredClone(project.scenes), style: project.style, version: version() };
    project.preview = preview;
    save();
    playbackTime = 0;
    drawAt(preview, 0);
    syncButtons();
    listScenes();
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
      let reused = 0;
      const clips = await renderer.render({
        ...snapshot, onProgress: progress, onScene: (event) => { if (event.reused) reused++; },
      });
      const metadata = new TextEncoder().encode(JSON.stringify({
        scenes: snapshot.scenes.map(({ text, duration }) => ({ text, duration })),
        clipSizes: clips.map((clip) => clip.size),
      }));
      const length = new DataView(new ArrayBuffer(4));
      length.setUint32(0, metadata.byteLength);
      say("Adding narration and encoding MP4…");
      if (ui.progress instanceof HTMLProgressElement) ui.progress.removeAttribute("value");
      const response = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Blob([length.buffer, metadata, ...clips]),
      });
      if (!response.ok) throw new Error(await response.text());
      download(await response.blob(), "mp4");
      const cacheSummary = `Reused ${reused} of ${clips.length} scene clips.`;
      say(isCurrent() ? `MP4 with narration exported. ${cacheSummary}` : `Previous preview exported. ${cacheSummary}`);
    } catch (error) {
      say(`Could not export video: ${error.message}`);
    } finally {
      recording = false;
      if (ui.progress) ui.progress.hidden = true;
      syncButtons();
    }
  }

  setField(ui["project-name"], project.name);
  ui.script.value = project.scriptDraft ?? project.script;
  ui.script.addEventListener("input", () => {
    project.scriptDraft = ui.script.value;
    markDraft();
  });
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
  function displayProject() {
    stopPlayback();
    preview = project.preview ?? null;
    ui.sample.textContent = personalProject ? "Return to my project" : "Try an example";
    setField(ui["project-name"], project.name);
    ui.script.value = project.scriptDraft ?? project.script;
    showReference();
    ui.style.value = project.style;
    playbackTime = 0;
    const index = Math.max(0, Math.min(project.lastScene ?? 0, project.scenes.length - 1));
    selectScene(index);
    if (preview) say(isCurrent() ? "Preview ready." : "Previous preview restored. Update it before exporting.");
    else if (!personalProject) say("");
    refreshProjectList();
  }

  function showReference() {
    referenceInput.value = project.youtubeReference ?? "";
    referenceStatus.textContent = "";
    showReferenceLink();
  }

  function showReferenceLink() {
    referenceLink.hidden = !project.youtubeReference;
    if (project.youtubeReference) referenceLink.href = project.youtubeReference;
    else referenceLink.removeAttribute("href");
  }

  function saveReference() {
    try {
      const value = referenceInput.value.trim();
      project.youtubeReference = value ? normalizeYoutubeUrl(value) : "";
      referenceInput.value = project.youtubeReference;
      showReferenceLink();
      if (save()) referenceStatus.textContent = value ? "Reference saved. Add subtitles or an original script to continue." : "";
    } catch (error) {
      referenceStatus.textContent = error.message;
    }
  }

  byId("save-reference").addEventListener("click", saveReference);
  referenceInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    saveReference();
  });

  subtitleFile.addEventListener("change", async () => {
    const file = subtitleFile.files[0];
    subtitleFile.value = "";
    if (!file) return;
    const currentProject = project;
    const previousScript = ui.script.value;
    try {
      if (!/\.(srt|vtt)$/i.test(file.name) || file.size > 512_000) {
        throw new Error("Choose an SRT or WebVTT file under 512 KB.");
      }
      const script = subtitlesToScript(await file.text());
      if (project !== currentProject || previousScript !== ui.script.value) return;
      if (previousScript.trim() && !window.confirm("Replace the narration draft with the imported subtitles? The storyboard will stay until you generate a new preview.")) return;
      ui.script.value = script;
      project.scriptDraft = script;
      markDraft();
      referenceStatus.textContent = "Subtitles imported. Review and edit the narration before generating a preview.";
      ui.script.focus();
    } catch (error) {
      if (project === currentProject) referenceStatus.textContent = error.message;
    }
  });

  projectList.addEventListener("change", () => {
    const nextId = projectList.value;
    if (!nextId || nextId === projectId || !save()) {
      refreshProjectList();
      return;
    }
    try {
      project = library.open(nextId);
      projectId = nextId;
      setField(ui["save-status"], "Draft saved locally");
      displayProject();
    } catch {
      refreshProjectList();
      say("Could not open that project.");
    }
  });

  newProject.addEventListener("click", () => {
    if (projectId && !save()) return;
    try {
      const next = emptyProject();
      const id = library.create(next);
      project = next;
      projectId = id;
      setField(ui["save-status"], "Draft saved locally");
      displayProject();
      ui.script.focus();
    } catch (error) {
      say(error.message);
    }
  });

  saveExample.addEventListener("click", () => {
    if (!personalProject || recording) return;
    try {
      const id = library.create(project);
      projectId = id;
      personalProject = null;
      displayProject();
      setField(ui["save-status"], "Example copied to projects");
    } catch (error) {
      say(error.message);
    }
  });

  ui.sample?.addEventListener("click", () => {
    if (recording) return;
    if (personalProject) {
      project = personalProject;
      personalProject = null;
      displayProject();
      save();
    } else {
      const example = createMoonSample();
      personalProject = project;
      project = example;
      displayProject();
      setField(ui["save-status"], "Example · changes are temporary");
      generatePreview();
    }
  });
  presenterExample.addEventListener("click", () => {
    if (recording || personalProject) return;
    const script = [
      "Hi, I am Alex. Today we will see how sunlight becomes electricity.",
      "Solar cells generate power when light reaches their surface.",
      "A battery can store extra electricity for when the sun goes down.",
    ].join("\n\n");
    personalProject = project;
    project = {
      ...emptyProject(), name: "Alex · Presenter example", script,
      scenes: splitScript(script).map((scene) => ({ ...scene, image: "./character-fixture.svg" })),
    };
    displayProject();
    setField(ui["save-status"], "Example · changes are temporary");
    generatePreview();
  });
  ui.up?.addEventListener("click", () => moveScene(-1));
  ui.down?.addEventListener("click", () => moveScene(1));
  for (const field of [ui["scene-title"], ui.narration, ui.visual, ui.duration]) {
    field.addEventListener("input", saveScene);
  }
  ui.play.addEventListener("click", togglePlayback);
  ui.render.addEventListener("click", generatePreview);
  imageInput.addEventListener("change", importSceneImage);
  imagePrompt.addEventListener("input", () => {
    if (imageRequest) {
      cancelImageRequest();
      imageImport = null;
      showSceneImage(project.scenes[selected]);
    }
    syncButtons();
  });
  generateImage.addEventListener("click", generateSceneImage);
  removeImage.addEventListener("click", () => {
    const scene = project.scenes[selected];
    if (!scene || recording) return;
    cancelImageRequest();
    imageImport = null;
    delete scene.image;
    showSceneImage(scene);
    markDraft();
    listScenes();
  });
  voiceButton.addEventListener("click", previewVoice);
  fitNarration.addEventListener("click", () => {
    if (!voiceDuration || voiceDuration > 60 || fitNarration.disabled) return;
    ui.duration.value = voiceDuration;
    saveScene();
    generatePreview();
    playbackTime = total(project.scenes.slice(0, selected));
    drawAt(preview, playbackTime);
    say("Scene fitted to its narration. Later scenes and subtitles have been retimed.");
  });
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
    const draftProject = project;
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
      if (project !== draftProject || ui.script.value !== existingScript) {
        say("The script was edited while AI was drafting. Your edit was kept.");
        return;
      }
      ui.script.value = data.script;
      project.scriptDraft = data.script;
      markDraft();
      ui.script.focus();
      say("AI draft ready. Review it, then generate a preview.");
    } catch (error) {
      say(`Could not draft script: ${error.message}`);
    } finally {
      generateScript.disabled = false;
    }
  });

  fetch("/api/capabilities").then((response) => response.json()).then(({ aiScript, aiImage }) => {
    topicTools.hidden = !aiScript;
    imageTools.hidden = !aiImage;
  }).catch(() => {});
  ui.timeline?.addEventListener("input", () => {
    if (!preview) return;
    stopPlayback();
    playbackTime = Number(ui.timeline.value);
    drawAt(preview, playbackTime);
  });
  if (renderer && project.scenes.length) {
    displayProject();
    if (!preview && !scriptChanged() && project.scenes.every(validScene)) generatePreview();
    else if (preview) {
      drawAt(preview, 0);
      say(isCurrent() ? "Preview ready." : "Previous preview restored. Update it before exporting.");
    }
  } else {
    selectScene(0);
    showReference();
    refreshProjectList();
    say(renderer ? "" : "The preview renderer could not be loaded.");
  }
})();
