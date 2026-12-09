# UltraCut MultiCut — Analiza Wykonalności i Projekt Architektoniczny

> **Dokument projektowy**: Analiza koncepcji automatycznego montażu materiałów wielokamerowych (Minecraft POV / Gaming Multicam), analiza mechaniki „rozpychania” nałożonych wypowiedzi (dialogue staggering/ripple), porównanie wariantów architektonicznych (wbudowany moduł vs osobna wtyczka) oraz bilans starego projektu `ULTRA MULTI CUT`.

---

## 1. Wizja i Wymagania Użytkownika

Materiały gamingowe z gier wieloosobowych (np. Minecraft w 2 lub więcej osób) posiadają specyficzną specyfikę montażową:
1. **Wiele równoległych perspektyw (POV)**: Każdy gracz nagrywa swój ekran (wideo) oraz dźwięk z gry (game audio).
2. **Ścieżki głosowe (Voice Audio)**:
   - Głosy graczy mogą być nagrywane lokalnie (każdy swój mikrofon w osobnym pliku/ścieżce OBS) lub przez Discord/TeamSpeak.
   - Głosy **mogą się nakładać** – gdy gracze wchodzą sobie w słowo, śmieją się lub krzyczą, obie ścieżki głosowe powinny być słyszalne jednocześnie.
3. **Ścieżki gry (Game Audio)**:
   - Dźwięk z gry **MECZONY JEST ZAWSZE 1:1 Z AKTYWNYM EKRANEM**.
   - **Nigdy nie mogą grać 2 ścieżki dźwięku gry naraz** – nałożenie dwóch odgłosów kroków, bicia potworów czy tła gry stworzy kakofonię i nieznośny pogłos fazowy.
   - Kiedy na ekranie widać POV Gracza 1 $\rightarrow$ słychać dźwięk gry Gracza 1, a dźwięk gry Gracza 2 jest wyciszony/usunięty.
4. **Przełączanie POV w każdym cięciu**:
   - Algorytm ustala, kto w danym zachowanym fragmencie **zaczął mówić pierwszy** (first-to-speak) lub kto **mówił dłużej/głośniej** (talk-time dominance) i na tego gracza przełącza widok wideo oraz dźwięk z gry.
5. **Metoda cięcia**:
   - `Enable/Disable` (`TrackItem.disabled = true/false`) vs `Delete` (fizyczne usunięcie nieaktywnych klipów).
6. **Dwa tryby montażowe**:
   - **Tryb A (Klasyczny / Czas Rzeczywisty)**: Osie czasu pozostają zsynchronizowane w czasie rzeczywistym. Jeśli Gracz 1 mówi, a Gracz 2 mu przerywa, widz ogląda Gracz 1, a głos Gracza 2 słychać w tle.
   - **Tryb B (Zaawansowany / „Rozpychanie POV-ów”)**: Dodatkowa faza, w której nałożone wypowiedzi są rozdzielane w czasie – kwestia Gracza 2 zostaje przesunięta w prawo na osi czasu tak, aby wybrzmiała **po** zakończeniu kwestii Gracza 1!

---

## 2. Głęboka Analiza Mechaniki „Rozpychania” (Staggering / Ripple POV)

Pomysł użytkownika:
> *„...lub dodatkowa faza ktora jakbyy rozpycha povy i jak np pov 1 zaczyna mowic i podczas trwania pov 1 wkracza pov 2 to one sie nie nakladaja tylko pov 2 jest caly przesuwany, co ymslisz?”*

To rozwiązanie jest powszechnie stosowane przez czołowych montażystów Minecrafta na polskim i zagranicznym YouTube (np. w seriach fabularnych, wyzwaniach 100 dni itp.), aby stworzyć dynamiczny, komiksowy ping-pong dialogowy. Jednak z punktu widzenia automatyzacji w Premiere Pro rodzi ono **bardzo poważne wyzwania fizyczne i matematyczne**.

### 2.1. Problem Ciągłości Świata Gry (Game Time vs Timeline Time)

Wyobraźmy sobie konkretną sytuację w grze:
- $t = 10.0\text{s}$: Kuba mówi: *„Patrz, znalazłem diamenty!”* (kwestia trwa do $t = 14.0\text{s}$). W grze Kuba kopie rudę.
- $t = 12.0\text{s}$: Ola przerywa: *„O kurde, zostaw mi jednego!”* (kwestia trwa do $t = 15.0\text{s}$). W grze Ola podbiega do Kuby.

W surowym materiale obie akcje dzieją się symultanicznie między 12s a 14s.

#### Co się dzieje, gdy „rozepchniemy” POV Oli?
1. Odcinek Kuby [$10.0\text{s} \dots 14.0\text{s}$] zostaje na swoim miejscu. Widzimy POV Kuby, słyszymy Kubę i grę Kuby.
2. Odcinek Oli [$12.0\text{s} \dots 15.0\text{s}$] zostaje **przesunięty o 2 sekundy w prawo**, aby zacząć się w $14.0\text{s}$ timeline'u i trwać do $17.0\text{s}$!
3. **Konsekwencja wizualna**:
   - Od 14.0s do 17.0s widzimy POV Oli z przeszłości (z realnego czasu 12s–15s).
   - Widz widzi, jak Ola podbiega do Kuby, który... kopie diamenty, które przed chwilą już wykopał w swoim POV!
   - W dynamicznych scenach walki (PVP) lub ucieczki przed creeperem cofnięcie czasu jednego gracza może zdezorientować widza.
   - **Wniosek**: Rozpychanie działa świetnie przy dialogach statycznych (gdy gracze stoją, budują, podróżują), ale gubi spójność w dynamicznej akcji.

### 2.2. Problem Dalszego Ciągu Osi Czasu (Downstream Drift)

Jeśli przesuniemy wypowiedź Oli o 2 sekundy w prawo, co dzieje się z materiałem **po 15. sekundzie**?
- **Wariant Ripple (Pełne przesunięcie)**:
  Wszystkie kolejne klipy obu graczy po 15. sekundzie muszą zostać przesunięte w prawo o 2 sekundy.
  Cały film wydłuża się o czas nałożenia.
- **Wariant Jump-Cut (Wyrównanie do czasu rzeczywistego)**:
  Kwestia Oli trwa do 17.0s timeline'u (będąc realnym czasem 15.0s). Kiedy o 17.0s wracamy do Kuby – czy pokazujemy Kubę od realnego czasu 15.0s (wtedy Kuba ma 2-sekundową dziurę w materiale), czy od 17.0s (skok w czasie / jump-cut o 2 sekundy)?
  W montażu YouTube stosuje się **Jump-Cut na nieaktywnym graczu**: gdy Ola mówi, Kuba „przepada” na te 2 sekundy, a powrót do Kuby następuje w czasie rzeczywistym!

### 2.3. Warunek Konieczny: Czysta Izolacja Ścieżek Audio (Brak Przesłuchów)

Rozpychanie jest **matematycznie niemożliwe**, jeśli gracze rozmawiali na jednym kanale Discorda i ten sam dźwięk nagrał się na obu ścieżkach wideo!
- Jeśli głos Oli nagrał się w tle na mikrofonie Kuby (lub na nagraniu z Discorda z pulpitu Kuby):
  Podczas wypowiedzi Kuby (10s–14s) widz usłyszy głos Oli w tle (12s–14s), a potem w 14s–17s usłyszy ten sam głos Oli **drugi raz** z jej przesuniętej ścieżki! Powstaje fatalne podwójne echo.
- **Wymóg wstępny**: Moduł MultiCut musi zakładać, że:
  - Albo każdy gracz ma **całkowicie odizolowaną ścieżkę mikrofonową** (np. nagrywanie każdego mikrofonu na osobną ścieżkę w OBS / Discord Bot Craig / osobne ścieżki audio w Premiere),
  - Albo w przypadku wykrycia nakładki algorytm wycisza głos drugiego gracza na ścieżce pierwszego gracza.

### 2.4. Pułapka Algorytmiczna: Śmiech, Okrzyki i Wtrącenia

Jeśli algorytm będzie automatycznie „rozpychał” każde nałożenie dźwięku:
- Gdy obaj gracze zaczną się nagle śmiać (śmiech trwa 3 sekundy symultanicznie):
  Algorytm rozetnie śmiech na pół, przesunie śmiech drugiego gracza i widz dostanie 3 sekundy śmiechu Gracza 1, a potem 3 sekundy śmiechu Gracza 2! Brzmi to sztucznie i niszczy naturalną chemię między twórcami.
- Krótkie potakiwania: *„mhm”*, *„tak”*, *„aha”* (200ms) spowodowałyby bezsensowne przesunięcie głównej wypowiedzi o 200ms i skok kamery.
- **Zasada algorytmiczna dla Trybu B**:
  Rozpychanie może aktywować się **WYŁĄCZNIE wtedy**, gdy:
  1. Wypowiedź wkraczająca (Gracza 2) trwa **dłużej niż próg minimalny** (np. $\ge 1500\text{ms}$ – pełne zdanie, a nie okrzyk czy potaknięcie).
  2. Poziom głośności Gracza 2 przekracza próg dominacji ($+10\text{dB}$ ponad próg ciszy).
  3. Jeśli wypowiedź jest krótka ($\le 1200\text{ms}$), algorytm **nie rozpycha**, lecz stosuje Tryb A (zostawia nakładkę głosów, zachowując POV gracza mówiącego dłużej).

---

## 3. Metody Cięcia: Delete vs Enable/Disable

Użytkownik zapytał:
> *„...i bym zrobil metode taka ze jest delete lub enable/disable...”*

W Premiere Pro różnica w zachowaniu osi czasu jest fundamentalna:

| Cecha | `Enable / Disable` (`TrackItem.disabled`) | `Delete` (`qeItem.remove` / Lift / Ripple) |
| :--- | :--- | :--- |
| **Mechanizm DOM** | Standard Premiere DOM (stabilny, oficjalny od v15.4). | QE DOM (`getItemAt().remove(false, false)`). |
| **Destrukcyjność** | **Całkowicie niedestrukcyjna**. Klipy zostają na timeline, są tylko wyszarzone (`Shift+E`). | **Destrukcyjna**. Usunięte klipy znikają z osi czasu. |
| **Hierarchia ścieżek wideo** | W Premiere wyższa ścieżka wideo przykrywa niższą! Jeśli V2 jest włączone, V1 pod spodem jest niewidoczne. | Na osi zostaje tylko zwycięski klip, brak problemów z kolejnością warstw. |
| **Korekta ręczna przez montażystę** | **Błyskawiczna**: montażysta zaznacza klip i klika `Shift+E`, żeby zmienić perspektywę na drugiego gracza. | **Uciążliwa**: montażysta musi szukać drugiego ujęcia w Project Panelu i dogrywać je na nowo. |
| **Obsługa ścieżki gry (Game Audio)** | Klip audio gry nieaktywnego gracza otrzymuje `.disabled = true` $\rightarrow$ zapada idealna cisza na tej ścieżce. | Klip audio gry zostaje skasowany. |
| **Złożoność implementacji** | Niska (ta sama stabilna pętla co dzisiejszy `muteSilences`). | Średnia/Wysoka (wymaga zarządzania obiektami QE przed usunięciem). |

### Rekomendacja dla Implementacji:
Zaimplementować **oba tryby w ustawieniach jako opcję**:
1. Domyślnie: **`Enable / Disable`** – jest to złoty standard profesjonalnego montażu wielokamerowego, ponieważ pozwala montażyście na pełną kontrolę i szybkie poprawki w podglądzie bez niszczenia surówki.
2. Opcjonalnie: **`Delete (Clean Timeline)`** – dla montażystów, którzy chcą mieć na osi czasu czysty, pojedynczy strumień bez zbędnych wyłączonych klipów.

---

## 4. Analiza Poprzedniego Projektu (`ULTRA MULTI CUT`)

W katalogu `C:\Users\Mati\Documents\PREMIERE VIBE CODE\ULTRA MULTI CUT\bolt-cep-master`:

### 4.1. Co zostało zrobione:
- Zdefiniowano interfejs `Player`:
  ```ts
  interface Player {
    id: string;
    name: string;
    videoTrackIndex: number;
    voiceTrackIndex: number;
    gameTrackIndex: number | null;
    color?: string;
  }
  ```
- Stworzono komponent `PlayersPage.tsx` z walidacją dwóch niezależnych pul (pula video vs wspólna pula audio dla głosu i gry).
- Zaimplementowano `playerNormalize.ts`: 95. percentyl normalizacji peaków audio per-gracz przed analizą dominacji (żeby głośniejszy mikrofon nie wygrywał nieuczciwie).
- Zaimplementowano `povPriority.ts`: dwa algorytmy wyboru dominującego gracza (`longer_talk_time` oraz `first_to_speak`) z histerezą (utrzymaniem poprzedniego POV przy remisie).
- Rozszerzono `ppro.ts` o `pov?: PovApplyPayload` i funkcję `applyPovDisables`.

### 4.2. Dlaczego projekt był „rozjebany i niedokończony”:
1. **Brak trybu rozpychania**: Projekt w ogóle nie posiadał koncepcji rozsuwania nakładających się kwestii.
2. **Brak trybu Delete**: Posiadał wyłącznie `enable/disable`.
3. **Problem z synchronizacją cięcia**: W trybie `remove` (ripple delete) luki ciszy były domykane przez `applyMove()`, ale decyzje POV były aplikowane na oryginalnych timecode'ach, co przy przesuniętych klipach powodowało trafianie w niewłaściwe fragmenty lub desynchronizację.
4. **Baza kodu była przestarzała**: Fork bazował na wczesnej wersji UltraCut (brakowało 89 testów jednostkowych, brakowało kontroli budżetu pamięci `decodeBudget.ts`, brakowało singletonu `audioContext.ts`).

---

## 5. Dylemat Architektoniczny: Ten Sam Moduł w UltraCut V5 czy Osobna Wtyczka?

Użytkownik postawił kluczowe pytanie:
> *„...mam tez rozkmine bo chce zrobic multicut i mam w glowie juz plan ale nie wiem czy robic go tu czy jako osobny moduł...”*

### 5.1. Analiza Porównawcza

| Kryterium | Opcja A: Zintegrowany Moduł w UltraCut V5 | Opcja B: Osobna Wtyczka („Ultra MultiCut”) |
| :--- | :--- | :--- |
| **Powielanie Kodu (DRY)** | **Zero duplikacji**. Silnik ffmpeg, introspekcja sekwencji, kalibracja QE DOM, obsługa timecode'ów, `Waveform` i `ranges` są współdzielone. | **Ogromna duplikacja**. Wszelkie poprawki błędów w `ppro.ts` (np. inwersja pętli CTI) trzeba przenosić ręcznie między dwoma repozytoriami. |
| **Instalacja i UX** | **Jeden panel CEP w Premiere**. Montażysta ma w jednym oknie przełącznik: `Tryb Standardowy (Podcast/1 POV)` vs `Tryb Multi-POV (Gaming)`. | Dwa osobne rozszerzenia w menu `Window -> Extensions`, konieczność instalacji dwóch paczek ZXP. |
| **Złożoność UI** | Wymaga czystego podziału na zakładki / widoki, aby opcje wieloosobowe nie zaśmiecały prostego montażu pojedynczego mówcy. | Interfejs dedykowany tylko graczom, brak zbędnych opcji guidance tracks z podcastów. |
| **Ryzyko Regresji** | Średnie – zmiany w typach współdzielonych wymagają dbałości o to, by nie zepsuć bazowego trybu cięcia ciszy. | Zerowe dla bazowego UltraCuta – wtyczki są od siebie całkowicie odizolowane. |

### 5.2. Jednoznaczna Rekomendacja

**REKOMENDACJA: ZINTEGROWANY MODUŁ W RAMACH ULTRACUT V5 (Z CZYSTYM ROZDZIAŁEM MODUŁOWYM).**

Tworzenie osobnego projektu CEP to pułapka utrzymaniowa (co doskonale widać po stanie `ULTRA MULTI CUT`, który natychmiast zestarzał się względem wersji V5).
Ponad 80% silnika (dekodowanie ffmpeg, buforowanie, introspekcja klipów w Premiere, kalibracja QE DOM, cięcie i przesuwanie klipów) jest **identyczne** w obu przypadkach.

#### Proponowana Architektura Wnętrza UltraCut V5:
W nagłówku panelu UltraCut V5 dodajemy przełącznik trybu:
```
┌────────────────────────────────────────────────────────┐
│  UltraCut V5        [ ● Standard ]  [ Multi-POV Beta ] │
└────────────────────────────────────────────────────────┘
```
1. W trybie **Standard (Podcast / Single POV)**:
   - Krok 1: Sections (wybór ścieżek guidance A1–A4).
   - Krok 2: Settings (Noise threshold, Pacing, Silence management).
2. W trybie **Multi-POV (Minecraft / Gaming)**:
   - Krok 1: Scope (zakres osi czasu).
   - Krok 2: Players (konfiguracja graczy: V1 + A1 Voice + A2 Game).
   - Krok 3: MultiCut Settings (próg dominacji, tryb: Talk-Time / First-to-speak, metoda: Enable/Disable vs Delete, opcja: Rozpychanie nałożonych kwestii).

---

## 6. Blueprint Implementacji Modułu MultiCut

### 6.1. Nowe Struktury Danych (`src/shared/types.ts`)

```ts
export type MultiCutMode = "standard_switching" | "ripple_stagger"; // Tryb A vs Tryb B

export interface Player {
  id: string;
  name: string;
  label?: string; // np. "P1"
  videoTrackIndex: number;
  voiceTrackIndex: number;
  gameTrackIndex: number | null; // null jeśli brak osobnego dźwięku gry
  color?: string;
}

export interface MultiCutSettings {
  enabled: boolean;
  players: Player[];
  priorityMode: "first_to_speak" | "longer_talk_time";
  cutStyle: "enable_disable" | "delete";
  dominanceOffsetDb: number; // domyślnie +10 dB ponad próg ciszy
  staggerOverlaps: boolean; // Tryb B: rozpychanie nakładek
  minStaggerDurationMs: number; // min. 1500ms żeby nie rozpychać śmiechu/okrzyków
}
```

### 6.2. Algorytm Wyznaczania Dominacji i Rozpychania

```
                                [ Analiza Audio Wszystkich Graczy ]
                                                 │
                                                 ▼
                             [ Wykrycie Wspólnych Przedziałów Mowy ]
                                                 │
                    ┌────────────────────────────┴───────────────────────────┐
                    ▼                                                        ▼
        [ Tylko 1 Gracz mówi ]                                   [ 2 Graczy mówi naraz ]
                    │                                                        │
                    ▼                                                        ▼
       POV = Ten gracz (Wideo + Gra)                        Czy włączone Rozpychanie (Tryb B)
       Gra drugiego gracza wyciszona                         oraz długość kwestii >= 1500ms?
                                                                      │              │
                                                                 NIE  │              │ TAK
                                                                      ▼              ▼
                                                          [ Tryb A: Bez Rozpychania ]  [ Tryb B: Rozpychanie ]
                                                          POV = Kto zaczął pierwszy.   Gracz 1 wybrzmiewa do końca.
                                                          Oba głosy słyszalne.         Kwestia Gracza 2 przesuwana
                                                          Gra = Tylko zwycięzca.       na timeline za Gracza 1.
```

### 6.3. Wdrożenie w Warstwie ExtendScript (`ppro.ts`)

W `ppro.ts` dodajemy dedykowany przebieg `applyMultiCutPass`:
1. **Faza Cięcia**: Granice ciszy oraz punkty przełączenia mówców są razorowane na wszystkich zdefiniowanych ścieżkach wideo i audio.
2. **Faza Izolacji Audio Gry**:
   - Dla każdego zachowanego segmentu:
     - `domTrack.clips[c]` na ścieżce gry gracza aktywnego $\rightarrow$ `disabled = false`.
     - `domTrack.clips[c]` na ścieżkach gry graczy nieaktywnych $\rightarrow$ `disabled = true` (lub usunięcie w trybie `delete`).
     - Ścieżki mikrofonów (Voice) pozostają nienaruszone (obie aktywne).
3. **Faza Przełączania Wideo**:
   - W trybie `enable_disable`: wideo aktywnego gracza `disabled = false`, pozostałych `disabled = true`.
   - W trybie `delete`: wideo nieaktywnych graczy jest usuwane (`item.remove(false, false)`).
4. **Faza Rozpychania (jeśli aktywna)**:
   - Wykorzystanie istniejącego silnika `attemptMove()` / `TrackItem.move()` do przesunięcia rozciętego pakietu klipów (wideo + głos + gra) drugiego gracza w prawo za punkt końcowy pierwszego gracza.

---

## 7. Podsumowanie i Rekomendacja Działań dla Koordynatora

1. **Nie zaczynać od zera w osobnym projekcie**: Wykorzystać stabilną bazę UltraCut V5 z jej testami i mechanizmami ochronnymi.
2. **Naprawić najpierw krytyczne wąskie gardło w V5**: Odwrócić pętlę przesuwania CTI w `ppro.ts` (sekcja 3.1 z `for_opus.md`), co przyspieszy cięcie wielościeżkowe o ponad 75%.
3. **Wdrożyć architekturę modułową**: Dodać przełącznik trybów w panelu UltraCut V5 i przenieść logikę `PlayersPage`, `playerNormalize` oraz `povPriority` z forka do nowego modułu `src/js/main/multicam/`.
4. **Rozpychanie (Tryb B) wdrożyć z bezpiecznym progiem czasowym**: Wymusić minimalny czas trwania nakładki (np. $\ge 1.5\text{s}$), aby nie niszczyć naturalnych interakcji i śmiechu graczy.
