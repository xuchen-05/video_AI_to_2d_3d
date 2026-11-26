const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const videoId = /^[A-Za-z0-9_-]{11}$/;
const cueTiming = /^\s*(?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3}(?:\s+.*)?$/;

export function normalizeYoutubeUrl(value) {
  const input = typeof value === "string" ? value.trim() : "";
  const invalid = () => new Error("Enter a YouTube watch, Shorts, or youtu.be link.");
  if (!input || input.length > 2048) throw invalid();
  let url;
  try {
    url = new URL(input);
  } catch {
    throw invalid();
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) throw invalid();
  let id;
  if (url.hostname === "youtu.be") {
    id = url.pathname.match(/^\/([^/]+)\/?$/)?.[1];
  } else if (youtubeHosts.has(url.hostname)) {
    if (url.pathname === "/watch" && url.searchParams.getAll("v").length === 1) id = url.searchParams.get("v");
    else id = url.pathname.match(/^\/shorts\/([^/]+)\/?$/)?.[1];
  }
  if (!id || !videoId.test(id)) throw invalid();
  return `https://www.youtube.com/watch?v=${id}`;
}

function cleanLine(line) {
  return line.replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (entity) => (
    { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " " }[entity]
  )).replace(/\s+/g, " ").trim();
}

export function subtitlesToScript(text) {
  if (typeof text !== "string" || text.length > 256_000) {
    throw new Error("Choose an SRT or WebVTT subtitle file under 256 KB.");
  }
  const blocks = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n+/);
  const paragraphs = [];
  let previousLines = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    if (/^(?:NOTE(?:\s|$)|STYLE\s*$|REGION\s*$)/.test(lines[0])) continue;
    const timingIndex = lines.findIndex((line) => cueTiming.test(line));
    if (timingIndex < 0 || timingIndex > 1) continue;
    const caption = lines.slice(timingIndex + 1).map(cleanLine).filter(Boolean);
    if (!caption.length) continue;
    // Rolling captions often repeat the previous cue's last line at the top.
    let overlap = Math.min(caption.length, previousLines.length);
    while (overlap > 0 && !caption.slice(0, overlap).every(
      (line, index) => line === previousLines[previousLines.length - overlap + index],
    )) overlap--;
    const fresh = caption.slice(overlap).join(" ");
    if (fresh) paragraphs.push(fresh);
    previousLines = caption;
  }
  if (!paragraphs.length) throw new Error("No readable subtitles found. Choose a valid SRT or WebVTT file.");
  // Keep normal-length imports usable with the editor's scene count limit.
  const scenes = [];
  let scene = "";
  for (const paragraph of paragraphs) {
    if (scene && (scene + " " + paragraph).split(/\s+/).length > 28) {
      scenes.push(scene);
      scene = "";
    }
    scene = scene ? `${scene} ${paragraph}` : paragraph;
  }
  if (scene) scenes.push(scene);
  return scenes.join("\n\n");
}
