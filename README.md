# YouTube Animation Workbench

Windows workbench for producing a narrated, 16:9 motion-graphics video from an English script. Projects are stored in the browser. Video processing, narration, and intermediate files stay on the local machine.

## Start

On Windows, double-click `Start-Studio.cmd` and keep its console window open. Open the app from the localhost address shown in that window. Opening `index.html` directly shows launch instructions.

Install Node.js 22 or newer, FFmpeg (with H.264 encoding) and FFprobe on PATH, and an English Windows text-to-speech voice. Use a recent desktop Edge or Chrome. See [Operations](OPERATIONS.md) for preflight and troubleshooting.

```powershell
node server.mjs
```

Open http://127.0.0.1:4173/. To use another port, set `$env:YOUTUBE_AI_PORT = '4187'` before starting and use that port in the browser.

## Produce a video

1. Use **New project** to create a draft or choose a saved project. Paste an English script and select **Generate preview**. To explore first, select **Try an example** for a three-scene illustrated Moon phases video. You can copy the example into your projects.
2. Select a scene and adjust its title, visual text, narration, or duration. Attach a local PNG, JPEG, or WebP to use it as the scene background with slow zoom and captions. Changes save locally as you edit. Choose a style and use the move buttons to reorder scenes.
3. Select **Preview voice** to hear a scene's English narration using the same Windows voice as export. Select **Fit scene to voice** to use the natural narration length and refresh the timeline and subtitle timing. The full visual preview remains silent. Select **Update preview** after other edits.
4. Click **Export narrated MP4** and keep the active tab open until the file downloads. Export takes roughly the running time of the video plus encoding. The MP4 has H.264 video, embedded captions, and AAC narration. Use **Export subtitles** to download a separate SRT file.

There is one export at a time. Each export supports up to 30 scenes, five minutes, and an 80 MB intermediate video. Narration is sped up as necessary to fit the scene. Increase the scene duration or shorten its narration if the result sounds rushed.

Exports record individual scene clips. Re-exporting in the same tab reuses unchanged clips still in memory. If a scene recording fails, completed clips remain available for the next attempt. Updating the global style changes all clip keys, and refreshing the tab clears the clip cache. FFmpeg assembles a new MP4 for each export.

## Verify installation

Run `node verify.mjs --http` to generate and inspect a two-scene MP4 and exercise the export API over a temporary local port (4187). This test uses an FFmpeg video fixture. In the browser, use the sample, modify a scene, generate a new preview, and open the exported MP4 to check the visual and audio together.

An operator can enable **Draft script with AI** by configuring `YOUTUBE_AI_API_URL`, `YOUTUBE_AI_MODEL` and, for remote providers, `YOUTUBE_AI_API_KEY` on the server. The topic is sent to the selected provider when the user clicks the draft button. The HTTP test uses a simulated provider. Follow [the pilot checklist](PILOT.md) before offering customer access.

To enable **Generate scene image**, set server-side `YOUTUBE_AI_IMAGE_URL` (the full compatible image-generations URL), `YOUTUBE_AI_IMAGE_MODEL`, and `YOUTUBE_AI_IMAGE_KEY` for a remote provider. The provider must return image bytes in `data[0].b64_json`. The selected scene's prompt is sent only when you click Generate. Review and update the preview before exporting.

Projects and the active selection are scoped to the same browser profile and localhost URL, including its port. Reopen at the same address to see them. The first project-library session can import the previous single draft from that same address. Browser storage has a shared size limit.

To adapt a video, open the reference section, save a YouTube video link and import an SRT or WebVTT file you have permission to use. Review the resulting narration before generating a preview. The link is stored as a reference and does not fetch the video or captions. Subtitle timestamps are used to parse the file; scene duration is estimated from narration.

Script splitting uses local rules. Scene images are stills with 2D camera motion. Generative video shots, 3D, a fully narrated preview, and hosted multi-user operation are outside this release.
