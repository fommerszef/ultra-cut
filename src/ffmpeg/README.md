# ffmpeg sidecar (Phase 3 — §4.2 point 2)

UltraCut shells out to a per-platform ffmpeg binary to extract audio from video
clips. The binary is optional: if it is missing, video clips are skipped and
audio-only sources still analyze normally.

## Layout

```
src/ffmpeg/
  win/ffmpeg.exe   # Windows
  mac/ffmpeg       # macOS (no extension, must be executable)
```

`cep.config.ts` copies this folder into the built extension via `copyAssets`
and into distribution zips via `copyZipAssets`.

## Dropping in binaries

1. Download a static ffmpeg build for each platform you ship
   (e.g. https://www.gyan.dev/ffmpeg/builds/ or https://evermeet.cx/ffmpeg/).
2. Place the executable at the paths above.
3. On macOS: `chmod +x src/ffmpeg/mac/ffmpeg`
4. Rebuild (`npm run build`).

At runtime the panel resolves the binary under
`CSInterface.getSystemPath("extension")/ffmpeg/<platform>/…`.
