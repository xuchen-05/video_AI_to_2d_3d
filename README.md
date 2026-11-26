# YouTube AI Animation Workbench

Local prototype for converting a script into an editable 16:9 animated storyboard. Paste a script, review individual scenes, generate a preview, then export a silent WebM and a companion SRT file. The workspace stores the draft in the current browser.

## Run on Windows

From the repository directory, run `node server.mjs` with Node.js installed. Open `http://127.0.0.1:4173` in Chrome or Edge. No dependencies, API keys, or external services are required.

## Pilot acceptance

1. Load the example or paste an original script and split it into scenes.
2. Generate a preview, edit the narration or duration of one scene, and update the preview.
3. Export WebM and SRT. Play the resulting clip and check that the subtitles follow the scene timings.
4. Start a second project from a different script and repeat without assistance.

The local prototype uses illustrated motion graphics and rule-based script splitting. The export is silent WebM. Model-generated visuals, narration, MP4, user accounts, and hosted deployment are outside this first increment.
