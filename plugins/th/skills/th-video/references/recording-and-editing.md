# Recording the screen and editing the video

A path proven on Linux. The scripts are in this skill's `scripts/` and take everything as arguments: copy the folder into the video project and do not edit the skill's copy because of a single app.

## Tools

| For | What | Note |
|---|---|---|
| Recording the screen | Playwright (`playwright-core`) with `chrome-headless-shell` | The recorder is `scripts/record.mjs` |
| Editing and rendering | HyperFrames, version pinned in the video folder | Free license for companies. Remotion requires a paid license above 3 people |
| Editing on a machine without a graphics card | `scripts/canvas-film/` | Draws on canvas, as a pure function of time ("Editing on canvas") |
| Cutting, measuring, checking | `ffmpeg` and `ffprobe` | |

- **Nothing leaves the machine:** export `DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1` before any HyperFrames command, including help and sound analysis. Do not log in to its service or install its skills or plugins, which ask to send usage reports.
- **Durable project:** `videos/<name>` next to the repositories, never in a temporary folder. Keep `VIDEO.md`, scenes, composition, music, and licenses there.

## Step by step

```bash
export DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1
(cd scripts && bun install)                                   # playwright-core
(cd film && bun install)                                      # hyperframes, version pinned in package.json
node scripts/record.mjs --scenario scenes/<scene>.mjs --out captures/<scene>
node scripts/take-to-js.mjs --take captures/<scene> --film film
(cd film && ./node_modules/.bin/hyperframes audio audio/<track>.mp3 --only bpm,downbeats --json)
node scripts/fit-music.mjs --in film/audio/<track>.mp3 --out film/assets/music.wav --start <strong beat> --seconds <length>
(cd film && ./node_modules/.bin/hyperframes check)
scripts/render.sh film <output>.mp4 60 2
scripts/inspect.sh <output>.mp4 review <instants of the cuts, comma-separated>
```

First record and edit **one 10-second scene from start to end**. Almost every problem shows up in it. Then come the two verdict stops (`creating.md`, section 9): the final-quality render is only the last one, with everything approved. The draft also comes out at 60 frames.

## Prepare the app

- Built as in production, on a copy and a database used only by the video, with invented data that looks like real use.
- **If you switched or recreated the database, restart the server and prove the old one is dead:** port free before starting, and the new one's log with no port-in-use error. A leftover server answers reads normally, but keeps the event count of the previous database and stops delivering some of the live changes: the screen shows an item with no group or out of order, and the recorded click lands on the wrong item.
- **Look at the frame sheet of the recording, not only the rehearsal's:** compare the two scene by scene (grouping, order, open item) before editing. The recording can finish without error and show something else.
- Sign in through the API, in the scene's `signIn` function, before opening the page. Environment badge, quick login, and version notice must not appear: solve it through the copy's configuration, never by editing the screen.
- **The day of the story is chosen.** A business day, in the middle of working hours, the same in every take. The page, the server, and the database need to live on the same day, otherwise the screen says one thing and the data another:
  - page: `export const laterSeconds = <seconds>` in the scenario. The browser does not open with the system clock changed, so it goes through the page;
  - server: `libfaketime`, with `FAKETIME="+<seconds>"` and `FAKETIME_DONT_FAKE_MONOTONIC=1`;
  - Postgres: in the video-only database, `now()` and `clock_timestamp()` recreated in `public` with the offset, and `search_path = public, pg_catalog`.
- Every take starts from the same state: the scene resets its data and drafts before recording.

## Recording

- **Frame by frame, with the page clock under control** (the recorder's default mode). The live screencast and the virtual screen lost most of the frames of a drag; the controlled clock loses none and does not depend on how busy the machine is.
- **The network stays honest:** since one second of video takes several seconds to record, a response would seem instant. `network-gate.mjs` measures the real time of each response and delivers it with that same delay on the video clock. Check the arrival of the change against normal browsers.
- **The scene is declared** (`scenario.example.mjs`): windows, accounts, gestures, and waits. Wait for what the screen shows (`see`), never for a guessed time. Put gestures on the beat with `until(seconds)`.
- **What is drawn on top leaves only when the one on screen has arrived.** A photo that flies to the row, a caption that becomes text, a window that gives way to another: the instant of the swap is the one seen in the recording (`see`), never the request plus a fixed time. The response varies from one item to another, and the difference becomes an empty spot. Check every item, not just the first.
- **Screen changes with no blank page and no text over text.** Dissolving a screen full of text into another shows both at the same time and looks like a defect. The old one fades to the app's own plain background (about 0.14 s) and only then the new one appears (about 0.22 s), without touching what is the same in both, such as the sidebar. When something opens in the middle of the page, what was already there slides whole to its new place and only what is new appears. Check the middle frame of each change at full size: no word may sit on top of another.
- **A label in the same spot waits for the previous one to leave.** The new one starts when the old one ends; the two together, even for a few frames, mix the letters.
- **A step that the screen lists and the video does not show gets a short caption,** with the list held still for more than a second. Without that, the viewer concludes the step does not exist.
- **A sequence of steps is a single take.** Menu, setting, button, confirmation: the same window with the camera following, with no hard cut between one step and the next. Another page's window comes in on top of the first and leaves; there is only one cursor and it goes from one to the other. Leave at least one second between one click and the next, because the viewer needs to find the cursor, read, and understand; "fast" in the request means having no spare step, not a sped-up gesture.
- **Changed the film's engine, not a scene?** All the signatures change. Run with `ADOPT=1`: the script opens the page that generated what is stored and the current one in the same browser, compares the same instants byte for byte, reuses only what is identical, and logs it in `adopted.log`. Never link an old file to a new signature by hand. Compare page with page, never with the finished video: the renderer's browser breaks lines and paints differently.
- **Two people:** two windows in the same scene, each with its own account, on the same clock.
- **Ready-made gestures:** besides moving, clicking, dragging, and typing, the recorder drops files coming from outside (`dropFiles`), scrolls (`wheel`), uses a shortcut with a held key (`key("k", { with: ["Control"] })`), and runs the page clock forward to show time passing (`hurry`, with `hasBendableClock` on the window). `app` with `tls` in the scenario records an app that calls itself https.
- **The recorder notes** where the cursor was on each frame, each gesture, and the boxes the camera will aim at. That is what keeps the drawn cursor on top of the hover effect.
- **Record above the largest zoom** (`--scale`), never at 2x out of habit: the rule is in "Sharpness at zoom".

## Editing

- `scripts/stage.js` gives the camera, the cursor, and the position of each window as pure functions of time: a frame is always the same, whoever asks for it.
- App fonts from local files, with the weights used. A library never from a CDN.
- Only `transform` and `opacity` in the animation. No `setTimeout`, `Date.now`, `requestAnimationFrame`, or unseeded randomness; search for them before the final render.
- Split screen: show one column or one panel of each window, not the whole screen, otherwise nothing can be read on a phone.

## Editing on canvas

The path for a machine without a graphics card, like that of a cloud session, where animating the whole page in the browser comes out slow and with dropped frames. With 4 cores, it does about 40 frames per second at 1080p, and the whole two-minute film takes under four minutes.

```bash
cp -r scripts/canvas-film film && cp film/plan.example.js film/plan.js && (cd film && bun add playwright-core)
film/frames.sh captures film <scene> <scene>      # frames, timings and the jumps of the product itself
(cd film && node render.mjs stills <scene> 12)    # sheet of one scene, before generating anything
(cd film && node render.mjs times > times.json)   # when each scene begins, for the music
uv run scripts/tropical-track.py film/times.json music.wav
(cd film && node render.mjs all) && film/encode.sh film music.wav draft.mp4
uv run --with numpy python scripts/smooth.py draft.mp4 108
```

- **Browser:** Playwright uses the one it downloaded itself. If the machine already ships one, as in the cloud, point to it with `CHROME=<path>` before `node render.mjs`.
- **Only `plan.js` changes from one video to another:** scenes, sentences, camera, colors, and brand. `film.js` knows how things move and does not know the product. It expects next to it the font (`brand.woff2`), the symbol, the logo, and `faces/<name>.jpg`.
- **Camera and transitions are tied to the recording's marks** (`mark` and `see`), never to hand-written seconds: record again and the edit adjusts itself.
- **Only one scene changed:** record that one again. If the film keeps the same length, generate only its frames (`render.mjs all <from> <to>`) and join again; if the length changed, generate from that point on and remake the music, which follows the timings.
- **A caption** is `notes` on the chapter, with the text and the instants; the keyboard shortcut (`keys`) accepts `also`, to name the key on the other system.
- **A scene not recorded yet is left out without breaking the film,** and the one that arrives last slots into its place.
- **Check with a frame sheet and generate once.** Generating the film to see whether an adjustment turned out well costs twenty times the sheet.
- **Frames stored as high-quality JPG,** never PNG: the difference is invisible and the disk is grateful. Large shadows and blurs are drawn once, at a quarter of the size, and stretched.

## Another program's window

When the story goes through a program you cannot record (it requires a real account, blocks bots, shows someone's data), draw its window in a simple HTML page, served on your own machine, and record it with the same recorder.

- Draw only what the scene uses, with the video's invented data, in the manner and colors that make the program recognizable. A third party's logo only if its brand usage rules allow it; when in doubt, the name written out.
- It never shows a feature the real program does not have, and **whoever receives the video is told that the window is a drawing.** What happens inside your product because of it is real: the request made there calls the real API.
- **Account authorization** is recorded with your product's real page. The return to the other service is intercepted in the recording browser and answered right there, so nothing leaves the machine.

## Music

- Download from the source site and read the license there. Mixkit's free license covers web, social networks, and company ads; it does not cover TV, radio, games, or CDs. Pixabay allows commercial use but refuses automated downloads: a person does the downloading. Do not get around a block.
- Keep the license text, the address, and the date you read it in `film/licenses`.
- The peak rises in the compression of the final file: leave the soundtrack at -2 dBTP so the video comes out at -1. Adjusting the volume alone does not hold the peak; a limiter is needed afterward, which `encode.sh` already has.

## Pitfalls

| Symptom | Cause and way out |
|---|---|
| Blurry video in the zoom | Recording: `deviceScaleFactor` alone records at 1x, it also needs `--force-device-scale-factor`. Editing: the window is being drawn small and stretched ("Sharpness at zoom") |
| The previous scene reappears at a cut | HyperFrames controls the video's `visibility`: hide with `opacity` on a wrapping element |
| A process that does not end after `check` | It leaves a browser warm: kill it by PID |
| Text from a previous take in the field | The app saved the draft: reset before each take |
| Negative argument ignored | Use `=`: `--lufs=-15` |
| A counter computed by the server does not advance with the film clock | The controlled clock is only the page's. Set the start time in the database, with slack so the take always gives the same number, and check for the same number in all scenes |
| A click that does nothing the first time | A first-use tip on top of the button: mark it as seen when preparing the data |
| Empty PDF viewer | The headless browser does not open PDF: show the document as an image |
| The page change leaves the screen empty for a few frames | The new page was still loading. In `tl/<scene>.json`, make the jump go from the last full frame of the old one to the first full frame of the new one |
| The machine rebooted midway | The video's database and servers went down, and what is left looks like a scene error. Check the services before hunting for a defect |
| The published file has a different checksum from the original | Storage may write a tag into it. Compare the content: `ffmpeg -i <file> -map 0 -c copy -f md5 -` |
| One scene failed and so did the following ones | Run each scene at 1x and 30 frames before the real recording, in film order: one leaves data for the next |
| `check` is green and a frame is wrong | It does not see everything. Open the sheets |

## Sharpness at zoom

Every frame has to hold up when viewed at 100%, and the zoom is where the flaw shows: soft letters, jagged edges. Sharpness is lost in three places, and solving one does not solve the others. Checking only the size of the recorded file is misleading.

1. **Recording:** dots per pixel ≥ largest camera zoom × (film height ÷ 1080). A 2.5 zoom in a 1080p film calls for recording at 3x. An image placed inside the screen (PDF, photo, avatar) follows the same math.
2. **Editing:** under `perspective`, the browser draws the layer at its own size and stretches the result, so a 4x recording comes out as soft as a 1x one, and rendering the film in 4K does not fix it. Build the window already at the size of the largest zoom (CSS `zoom: Z` on the element the camera moves) and give it back in the transform: `new DOMMatrix().scale(1 / Z, 1 / Z, 1 / Z).multiply(camera)`. The camera and the geometry do not change. Do not use `will-change: transform` on that element.
3. **Encoding:** x264 on the processor, `--crf 10` or lower for the original. The light copy that goes with it (`creating.md`, section 11) comes from the original, never from an already compressed one, and its small text is checked on a frame.

- **How to prove it:** for each zoom in the script, take a frame of the generated film, cut out a piece with text and a slanted edge, enlarge it 3x with `flags=neighbor`, and look at it next to the same frame without the fix. Do this on the first 10-second scene, before recording the rest, and again on the final file and the light version.
- **Text, icons, and logos** drawn in editing are vector or real text, never an image.
- **Memory:** at 3x or 4x, x264 with the normal options holds dozens of frames and goes over 3 GB per window. Limit it with `-threads 3 -rc-lookahead 8`. Two windows at the same time double the bill.
- **Disk:** the renderer extracts all the scene's frames as PNG (about 1 GB for every 15 s of window at 3x). Point `--frames-cache-dir` to a disk with room, and delete what an interrupted test left behind: it is not reused.

## Graphics card and processor: both, each for what it does best

- **Recording, rendering, and joining show the percentage in the panel** (`th-visible-progress`): total in frames (length times frames per second), counted by the frames already drawn or by ffmpeg's `-progress`. A film rendered in stretches counts the whole film, not each stretch.
- **A fix redoes only the scene that changed.** Never render the whole film because of one request. `scripts/render-changed.sh` builds the page, splits the film at the cut points, gives each stretch a signature made of what the renderer will read (`scripts/stretches.mjs`: the built page, each of its files, the recordings, the times counted from its own start, the quality, and the renderer version), and renders only the one that does not exist yet. A scene that only moved is the same, and reverting a change costs nothing. `LIST=1` says what would be rendered: run it first and tell the person how many seconds of the film will be redone.
  - The script only prepares the recordings of the scene it is going to draw (`scripts/only-stretch.mjs`), because the renderer extracts the frames of every video on the page before the first frame, and it already shows the bar by frames.
  - Build the cut with this in mind: each stretch starts and ends on a frame where only one side appears (scenes that overlap stay in the same stretch), those instants go in `cuts` in `cut.js` (without it, the script cuts at the start of each sentence), `cut.js` says in `code` which file is read only by some scenes, and nothing drawn depends on the scene's position in the list. Whatever nobody declared applies to all: when in doubt the script redoes it, because redoing costs minutes and a stale scene goes on the air. After touching `code`, change one file of each type (photo, text, icon, code) in a copy and check that the signature of its scenes changes.
  - The stretch store lives outside `/tmp` and survives the delivery: deleting it makes the next adjustment cost the whole film. Clean up the extracted frames (`frames`), not the stretches.
  - Continuous music goes in only at the join. A new scene lasts a whole number of bars, so that what comes after stays in time.
  - A recording that the edit processes (hold, skipped stretch, screen swap) is also stored by what composes it. Processing it again on every edit costs minutes and changes nothing.
- **Compress only once.** Each stretch is stored already at the final file's quality, and joining is copying. With x264, `-preset faster -crf 16` used about a third of the processor of `slow` for the same measured quality (SSIM); measure on three seconds of the film before choosing another. A step that only joins or compresses must not take longer than the rendering.

It is not a queue, one after the other. The stages run together, and each has its right place:

| Stage | Where | How |
|---|---|---|
| Drawing the frames (page, zoom, WebGL) | Graphics card, if there is one | HyperFrames detects it on its own (`--browser-gpu` automatic). Do not turn it off |
| Encoding the drafts | Graphics card, if it can encode | `--gpu` |
| Encoding the final file | **Processor** | No `--gpu`: x264 gives more sharpness at the same size, and screen text is where the loss shows |
| Recording the screen frame by frame | Processor | This skill's recorder, with a controlled clock, does not use the card |
| Several frames at the same time | Processor and memory | `--workers 2`. More than that only on a test stretch, never straight into the final file: each one takes card memory, and when it runs out the video comes out finished, with no error, with images missing |

- **Having a card does not guarantee encoding.** Entry-level models draw but have no encoder, and then `--gpu` is no use. Test first: `ffmpeg -v error -f lavfi -i testsrc2=s=1920x1080:d=1 -c:v h264_nvenc -f null -` (NVIDIA). If it fails: encode on the processor, without insisting.
- **A finished video is not a correct video.** A card out of memory erases drawing done on canvas and scrambles pieces of a single frame, which slip through a spaced-out frame sheet. Every final file goes through two checks, with `uv run --with numpy python`: `scripts/lone-frames.py <final>` (one to six frames in which part of the image jumps and goes back to what it was; it shows the first frame and how many there are) and `scripts/same-as-draft.py <final> <draft>` (what the draft shows and the final lost). Run the first one on the draft too: a sheet with one frame per second almost never catches this defect. If you find something: render again, with one worker, the whole stretch between two cut points (`--start` and `--end`, in the same mode as the rest) and splice at them; never patch the frame.
- **A weak card or one with little memory** may only tie with the processor, and it also draws the desktop of whoever is using the machine. With less than 1 GB free on it (`nvidia-smi`), use 1 worker, and do not record or render anything else at the same time. The scene with large, stacked, blurred windows is the first to come out broken.
- **Measure, do not assume:** render the same short stretch with `--browser-gpu` and with `--no-browser-gpu`, twice each, and compare the `capture` time in the command's summary.
- **From the first frame to the last, the same mode.** Do not join stretches rendered one way with stretches rendered the other: edge smoothing may change.

## Cost

Per pass, on a 12-core machine: recording takes about 10 times the scene's length, and rendering about 8 times the video's, with around 1.5 GB. Record scenes separately, so you redo only the one that changed. Delete raw frames and old takes when you finish.
