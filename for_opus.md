# UltraCut V5 — Pełny Audyt Kodu i Instrukcje dla Claude Opus

> **Cel dokumentu**: Szczegółowa analiza techniczna całej wtyczki UltraCut V5 (`bolt-cep-master-v3`, wersja 5.0.0), identyfikacja błędów, ryzyk, wąskich gardeł wydajnościowych, edge-case'ów oraz sformułowanie pytań i zadań weryfikacyjnych dla Claude Opus przed przystąpieniem do refaktoryzacji i implementacji modułu MultiCut.

---

## 1. Architektura Systemu i Przepływ Danych

UltraCut V5 jest hybrydowym rozszerzeniem Adobe Premiere Pro opartym o framework **Bolt-CEP** (Vite + React 19 + TypeScript + ExtendScript).

### 1.1. Trzy Warstwy Architektury

```
┌────────────────────────────────────────────────────────────────────────┐
│ 1. WARSTWA UI / REACT (CEP Panel - Chromium CEF)                       │
│    - React 19.1.0, SCSS, HTML5 Canvas (Waveform)                       │
│    - Stan: Sections (zakres), Settings (progi, pacing, presety)        │
│    - Web Audio API (AudioContext) do odsłuchu preview                  │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ evalTS() / listenTS()
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 2. WARSTWA NODE.JS / SILNIK ANALIZY (CEP Runtime)                      │
│    - fs, child_process (spawnowanie ffmpeg.exe)                        │
│    - Ekstrakcja audio z klipów wideo do mono WAV (22050 Hz)            │
│    - Dekodowanie PCM przez AudioContext.decodeAudioData()              │
│    - Obliczanie peaków w oknach 50ms, profile dB, pacing, marginesy    │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ evalTS("runSilenceOperation", ...)
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 3. WARSTWA TIMELINE ENGINE (ExtendScript - Premiere Pro DOM / QE DOM) │
│    - Środowisko ES3 (brak forEach, map, filter, Object.keys)          │
│    - Introspekcja sekwencji i klipów (standard DOM)                    │
│    - Kalibracja formatu cięcia (razor calibration)                     │
│    - Dwufazowa modyfikacja timeline'u:                                 │
│        Faza 1: qeTrack.razor() na granicach ciszy                      │
│        Faza 2a (mute): TrackItem.disabled = true (standard DOM)        │
│        Faza 2b (lift): qeItem.remove(false, false)                     │
│        Faza 2c (remove): TrackItem.move() - sweep domykający luki      │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Kluczowe Komponenty i Odpowiedzialności

| Plik / Moduł | Środowisko | Rola w systemie |
| :--- | :--- | :--- |
| `src/shared/types.ts` | Wspólne | Interfejsy danych przekazywanych pomiędzy UI, Node i ExtendScript. |
| `src/jsx/ppro/ppro.ts` (2415 linii) | ExtendScript (ES3) | Cała komunikacja z Premiere Pro: skanowanie klipów, odczyt timecode/zeroPoint, kalibracja cięcia, razor przez QE DOM, lift/mute, przesunięcia klipów (`move()`). |
| `src/jsx/ppro/ppro-utils.ts` | ExtendScript (ES3) | Narzędzia pomocnicze operacji na `ProjectItem`, drzewie projektu i binach. |
| `src/js/main/lib/audioAnalysis.ts` | Node + Browser | Orkiestracja pobierania audio, wywoływanie ffmpeg dla wideo / dużych plików, dekompresja Web Audio, generowanie tablic peaków. |
| `src/js/main/lib/ffmpegExtract.ts` | Node.js | Spawnowanie sidecara `ffmpeg.exe` (Windows/macOS), obsługa potoków stdout/stderr, formaty wav/mp3, AbortSignal. |
| `src/js/main/lib/decodeBudget.ts` | JS | Estymacja rozmiaru pliku po dekompresji (limit 256MB) i kierowanie do ffmpeg. |
| `src/js/main/lib/audioProfile.ts` | JS (czysty) | `detectSilences`, `applyPacing`, `suggestThresholdDb`, konwersja dB/amplituda. |
| `src/js/main/lib/ranges.ts` | JS (czysty) | Operacje na przedziałach czasowych (`intersectRanges`, `mergeRanges`, `invertRanges`). |
| `src/js/main/lib/timelineAudio.ts` | Web Audio | Odtwarzacz audio w panelu zsynchronizowany z playheadem canvasu. |
| `src/js/main/main.tsx` (980 linii) | React 19 | Główny stan aplikacji, orkiestracja kroków 1 (Sections) i 2 (Settings/Execute). |
| `src/js/main/components/Waveform.tsx`| React / Canvas | Rysowanie fali audio, progów dB, zaznaczonych marginesów (zielony) i cięć (pomarańczowy). |

---

## 3. Zidentyfikowane Błędy, Wąskie Gardła i Edge-Case'y

Podczas drobiazgowej inspekcji kodu źródłowego zidentyfikowano następujące krytyczne problemy techniczne:

### 3.1. [KRYTYCZNE WYDAJNOŚCIOWO] Pętla cięcia w `ppro.ts` porusza playheadem $T \times B$ razy zamiast $B$ razy
- **Lokalizacja**: `src/jsx/ppro/ppro.ts`, linie 1495–1559 (`runSilenceOperation`).
- **Mechanizm błędu**:
  W Premiere Pro format cięcia `"qeTime"` wymaga ustawienia CTI (playheada) na klatce cięcia:
  `sequence.setPlayerPosition(secondsToTicks(sec));`
  `qeTrack.razor(cti.timecode);`
  Obecna pętla jest zorganizowana następująco:
  ```ts
  for (let t = 0; t < targets.length; t++) { // ZEWNĘTRZNA: po ścieżkach
    for (let b = 0; b < boundaries.length; b++) { // WEWNĘTRZNA: po cięciach
      razorTrack(qeSequence, qeTrack, sequence, time, razorFormat);
    }
  }
  ```
  Jeśli na osi czasu mamy 5 ścieżek (np. 1 wideo + 4 audio) i 300 granic cięć:
  $5 \times 300 = \mathbf{1500}$ **fizycznych przesunięć CTI i odczytów DOM!**
  Przesuwanie CTI w Premiere Pro zmusza UI aplikacji do odświeżania podglądu programu. Powoduje to drastyczne spowolnienie (kilka minut zawieszenia), migotanie i ryzyko desynchronizacji z QE.
- **Rekomendacja dla Opus**:
  Odwrócić pętle! Zewnętrzna pętla powinna iterować po `boundaries`. W danym punkcie czasu `time` playhead jest ustawiany **tylko RAZ**, a następnie wszystkie ścieżki (`targets`) są razorowane przy tej samej pozycji CTI.
  Redukcja liczby wywołań `setPlayerPosition`: z $T \times B$ do $B$ (o 75-85% szybciej!).

---

### 3.2. [KRYTYCZNE PAMIĘCIOWO] Wyciek RAM przez buforowanie nieskompresowanego audio (`playbackClips`)
- **Lokalizacja**: `src/js/main/lib/audioAnalysis.ts` (linie 343–350) oraz `src/js/main/main.tsx` (linie 268, 383).
- **Mechanizm błędu**:
  Każdy zdekodowany klip tworzy obiekt `AudioBuffer` (float32, 22050 Hz lub 48000 Hz).
  Wszystkie te bufory są zachowywane w pamięci w tablicy `playbackClips` i trzymane w stanie Reacta (`analysis.playbackClips`) **wyłącznie** na potrzeby wewnętrznego odsłuchu audio w panelu (`timelineAudio.ts`).
  - 1 godzina audio 48kHz stereo = ~1.38 GB RAM.
  - W projekcie z 3 ścieżkami po 2 godziny nagrania zajmuje to ponad **3–4 GB RAM** w procesie Chromium CEP!
  - Domyślny limit pamięci V8 w CEP to ok. 1.4 GB. Przy dłuższych sesjach panel ulega natychmiastowemu crashowi (`Out of Memory`).
- **Rekomendacja dla Opus**:
  Odsłuch audio wewnątrz panelu powinien być opcjonalny lub buforowany w małym oknie wokół widocznego zakresu canvasu (LRU cache / streaming), albo całkowicie zastąpiony natywnym transportem Premiere (`sequence.setPlayerPosition()`). Tablica `playbackClips` nie powinna przetrzymywać gigabajtów danych w stanie Reacta przez cały czas trwania sesji montażowej.

---

### 3.3. [LOGICZNY / HEURYSTYKA] Ryzyko błędnego wykrycia `clipsAbsolute` przy późnym pierwszym klipie
- **Lokalizacja**: `src/jsx/ppro/ppro.ts`, linie 100–111 (`getTimeBase`).
- **Kod**:
  ```ts
  const extents = getClipExtents(sequence);
  const clipsAbsolute = extents.first >= zeroPointSec - 0.5;
  ```
- **Problem**:
  Gdy sekwencja w Premiere zaczyna się od timecode'u np. `01:00:00:00` (`zeroPointSec = 3600s`), a montażysta usunie początek materiału i pierwszy klip na sekwencji znajduje się na 65. minucie (`relative = 3900s`):
  `extents.first` w relatywnym DOM wynosi 3900s.
  Warunek `extents.first >= 3600 - 0.5` staje się **PRAWZIWY**, mimo że pozycje w DOM są relatywne (0-based)!
  W efekcie `getTimeBase` uznaje, że klipy raportują czas absolutny i odejmuje 3600s od wszystkich pozycji, przesuwając cięcia o godzinę w lewo na osi czasu!
- **Rekomendacja dla Opus**:
  Sprawdzić spójność z `sequence.end` oraz różnicą `extents.last - extents.first`. Jeśli `extents.first - zeroPointSec > extents.last - zeroPointSec`, timebase jest niespójny. Lepszą metodą jest sprawdzenie właściwości konkretnego `TrackItem.start` vs `TrackItem.start.ticks` lub użycie `sequence.getSettings().videoDisplayFormat`.

---

### 3.4. [DOKŁADNOŚĆ CIĘCIA] Zaokrąglenia zmiennoprzecinkowe przy klatkach Drop-Frame (29.97 / 59.94 fps)
- **Lokalizacja**: `src/jsx/ppro/ppro.ts`, linie 1212–1220 (`snapRangesToFrames`).
- **Kod**:
  ```ts
  const start = Math.ceil(ranges[i].startSec / frameSec - 0.001) * frameSec;
  const end = Math.floor(ranges[i].endSec / frameSec + 0.001) * frameSec;
  ```
- **Problem**:
  Dla 29.97 fps `frameSec = 1001 / 30000 = 0.0333666666...`. Mnożenie i dzielenie liczb zmiennoprzecinkowych IEEE 754 kumuluje błędy precyzji w ExtendScript (np. `0.03336666666666668`). Gdy `time` trafia do `splitsAClip`:
  ```ts
  sec > clipRanges[i].startSec + marginSec && sec < clipRanges[i].endSec - marginSec
  ```
  gdzie `marginSec = frameSec * 0.5`, błąd zaokrąglenia na granicy klatki może sprawić, że cięcie zostanie uznane za leżące poza klipem lub odwrotnie. Skutkuje to błędem `safety abort: Razoring did not match the prediction`.
- **Rekomendacja dla Opus**:
  Operować na całkowitych numerach klatek (`frameIndex = Math.round(sec / frameSec)`) lub bezpośrednio na tickach (`TICKS_PER_SECOND = 254016000000`), a dopiero na samym końcu konwertować na sekundy.

---

### 3.5. [EDGE-CASE] Klipy z odwróconą prędkością (Reverse Speed)
- **Lokalizacja**: `src/jsx/ppro/ppro.ts`, linia 438 (`getGuidanceClips`):
  ```ts
  speed = clip.getSpeed();
  if (!speed || isNaN(speed) || speed <= 0) speed = 1;
  ```
- **Problem**:
  W Premiere Pro odwrócony klip zwraca `speed = -1` (lub wartość ujemną).
  Kod traktuje każdą prędkość $\le 0$ jako `speed = 1`. W rezultacie FFmpeg ekstrahuje dźwięk w przód, podczas gdy na timeline wideo/audio leci wstecz! Wykryte punkty mowy i ciszy są lustrzanym odbiciem rzeczywistości.
- **Rekomendacja dla Opus**:
  Obsłużyć flagę `reverse` w `ClipAudioSource` i przekazać filtr `-af areverse` do ffmpeg lub odwrócić tablicę próbek w buforze.

---

### 3.6. [EDGE-CASE] Brak obsługi zagnieżdżonych sekwencji i klipów wielokamerowych (Nested / Multicam Sequences)
- **Lokalizacja**: `src/jsx/ppro/ppro.ts`, linia 432 (`item.getMediaPath()`).
- **Problem**:
  Jeśli na ścieżce guidance editor umieści Nested Sequence lub Multi-Camera Source Sequence, wywołanie `item.getMediaPath()` zwraca pusty ciąg `""`.
  Klip jest cicho pomijany (`no media path (offline or synthetic clip)`). Użytkownik widzi błąd `No audio could be decoded`, mimo że na timeline jest dźwięk.
- **Rekomendacja dla Opus**:
  Dodać wykrywanie zagnieżdżonych sekwencji (`projectItem.isSequence()`) i jasny komunikat dla użytkownika: „Zagnieżdżone sekwencje muszą być rozbite (Render and Replace lub wstawione jako surowe ścieżki audio)”.

---

### 3.7. [BRAK NATYWNEGO UNDO GROUP] Wielokrotne naciskanie Ctrl+Z
- **Lokalizacja**: `src/jsx/ppro/ppro.ts`, linie 1072–1114 (`beginUndoGroup`).
- **Fakt techniczny**:
  ExtendScript w Premiere Pro **nie posiada** działającego `app.beginUndoGroup()` (metoda ta istnieje w After Effects, ale w Premiere rzuca błąd lub nie grupuje operacji QE DOM).
  Każde wywołanie `qeTrack.razor()` i `item.remove()` tworzy oddzielny wpis w historii cofania Premiere Pro. Po usunięciu 100 fragmentów użytkownik musi nacisnąć `Ctrl+Z` 100 razy!
- **Rekomendacja dla Opus**:
  Przetestować czy w najnowszych wersjach Premiere (2024/2025) działa `app.project.pauseAutoSave()` / API transakcyjne, lub zaimplementować funkcję panelową „UltraCut Undo” (zapamiętanie stanu klipów przed cięciem i przywrócenie w ExtendScript jednym kliknięciem).

---

## 4. Testy Jednostkowe i Stan Builda

W UltraCut V5 (`bolt-cep-master-v3`):
- Wszystkie **89 testów jednostkowych** w Vitest przechodzą pomyślnie (`npm test`):
  - `ranges.test.ts` (32 testy)
  - `audioProfile.test.ts` (26 testów)
  - `presets.test.ts` (10 testów)
  - `decodeBudget.test.ts` (8 testów)
  - `format.test.ts` (6 testów)
  - `bolt.test.ts`, `node.test.ts`, `audioAnalysis.test.ts`.
- Build produkcyjny (`npm run build`) przechodzi w 1.1s generując poprawny bundle w `dist/cep`.

---

## 5. Zadania i Instrukcje dla Claude Opus

Przekazując ten audyt do Claude Opus, zleć mu wykonanie następujących kroków:

1. **Weryfikacja Inwersji Pętli Razora w `ppro.ts`**:
   - Przeanalizować refaktoryzację linii 1495–1559: zamiana kolejności pętli z `targets -> boundaries` na `boundaries -> targets`.
   - Upewnić się, że `calibration.calibratedLabel` i `strayCuts` są prawidłowo pomijane przy nowym układzie.
2. **Optymalizacja Zużycia Pamięci Web Audio**:
   - Zaproponować architekturę, w której `playbackClips` nie przechowuje pełnych obiektów `AudioBuffer` w pamięci heap Reacta, lecz zwalnia je po wyliczeniu peaków i odczytuje fragmenty on-demand (lub rezygnuje z in-panel playbacku na rzecz transportu natywnego Premiere Pro).
3. **Zaostrzenie Heurystyki TimeBase (`getTimeBase`)**:
   - Zastąpić naiwny warunek `extents.first >= zeroPointSec - 0.5` odpornym algorytmem porównującym rozpiętość klatek z `sequence.end` i formatem klatkażu sekwencji.
4. **Wycena Architektoniczna Modułu MultiCut**:
   - Zapoznać się z raportem `multicut_analysis.md` i ocenić proponowany schemat modułowy (zintegrowana zakładka w UltraCut V5 vs osobna wtyczka).
