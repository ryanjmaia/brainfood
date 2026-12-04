# Brainfood

A daily encyclopedic quiz for your phone: history, science, vocabulary, idioms, geography, literature, religion, global politics and current events.

**Open the app:** https://ryanjmaia.github.io/brainfood/
**Browse every question:** [browse/](browse/README.md)

## How it works

- **Today's set.** New questions first (10 or 15, spread across subjects), then review questions that are due (5, 10 or 15). Both numbers are in Settings. It saves after every answer, so you can split it up over the day.
- **Spaced repetition.** Miss a question and it comes back tomorrow. Get it right and it comes back in 3 days, then 7, then 21, then longer.
- **Too easy.** Retires a question for good. You can restore it from Progress.
- **Keep going and Deep dive.** Extra sessions for the train or before bed. Every question you answer joins your reviews. If reviews pile up past your daily setting, each extra session clears up to 5 of the most overdue.
- **Weekly review.** Questions from the past seven days, misses first, with your score tracked week to week.
- **Question types.** Four-option single answer, four-option select all that apply (the number of correct answers is hidden), tap-the-map, and ten interactive types: matching, put in order, place on a timeline, sort into groups, label the map, tap every country, estimate with a slider, fill in the blank, label the diagram and mini crosswords. Some select-all questions draw a fresh mix of four options from a larger pool each time, with anywhere from one to four correct. Each history ordering question has a timeline follow-up that only appears after you've answered it. Interactive questions are mixed in at about one every five or six questions, with at most one crossword per session. They give partial credit; 80% or better counts as correct for reviews.
- **Answers.** Every question starts with a statement of fact and ends with an explanation, a source link and Learn More (the Wikipedia article, saved for offline reading). Vocabulary and idioms show the definition, connotation and an example sentence. Hard science questions have an ELI5. Many answers and Learn More pages include a map, timeline, step diagram or chart, all drawn in code so they load instantly and work offline.
- **Points.** 1 for a right answer, 0.2 for trying, a small bonus for 3+ right in a row (up to +1.5), and a daily bonus when a day counts toward your streak (1, plus 0.5 for each extra day, up to 3). You start at 0. Spend them on a hint (★10) or a 50:50 (★20). Answers you got help on earn half points.
- **Browse.** Every question you've answered, by subject. A toggle at the top chooses whether tapping a question shows its answer or lets you practice it again; practice doesn't change your review schedule or points.
- **Saved for later.** Tap “☆ Save for later” on any answer to add it to your Saved list (on the Home screen), where you can add notes, reopen the answer, source and Learn More, and share or copy the whole list.
- **Offline.** After the first visit, the app, the questions and the maps work without a connection.

Your progress is stored only on your phone, in two places (the main copy plus a backup copy the app restores from automatically). App updates never touch it. On iPhone, Safari and the home-screen app keep separate storage, so stick to one of them. Use **Progress → Export progress** for an extra backup.

## Install on your phone

- **iPhone:** open the link in Safari, tap Share, then **Add to Home Screen**.
- **Android:** open the link in Chrome, tap the menu, then **Add to Home screen**.

## Adding questions

Questions live in [`questions/`](questions), one JSON file per subject. After editing:

```
node scripts/validate.mjs      # checks every question
node scripts/build-browse.mjs  # regenerates the readable pages in browse/
```

Question format:

```json
{
  "id": "hist-002", "subject": "history", "topic": "Early modern Europe", "type": "single", "added": "2026-11-27",
  "intro": "A statement of fact that sets up the question.",
  "prompt": "Which agreement ended the war in 1648?",
  "options": ["...", "...", "...", "..."],
  "answer": 1,
  "explanation": "One to three sentences.",
  "eli5": "Optional, for complex science.",
  "source": { "label": "Wikipedia: Peace of Westphalia", "url": "https://..." },
  "learnMore": { "wiki": "Peace of Westphalia" }
}
```

- `type: "multi"` takes an `answer` array with 2 or 3 correct indexes out of 4 options.
- `type: "map"` takes `map: { bounds: [[west, south], [east, north]], target: { kind: "country", name } }` or a point target `{ kind: "point", lat, lon, radiusKm, label }`.
- Vocabulary and idioms use a `vocab` object (`word`, `definition`, `connotation`, `example`, `etymology`) instead of `explanation`.
- Current-events questions need an `expires` date.
- Vocabulary and idiom review questions (matching, sorting, fill in the blank, crosswords) automatically wait until you've answered the question that teaches each word they use. Add `requires: [question ids]` for any link the app can't detect from the wording.
- Interactive types (see `interactive.js` and existing examples in each subject file):
  - `match`: `pairs` [[left, right], ...], optional `leftLabel`/`rightLabel`
  - `order`: `items` [{text, detail}] in the correct order, `orderLabel` {first, last}
  - `sort`: `groups` [names], `items` [{text, group}]
  - `labelmap`: `map` {bounds, aspect, merge}, `targets` [{name, label}]
  - `multimap`: `map` {...}, `answer` [country names]
  - `estimate`: `min`, `max`, `step`, `answer`, `tolerance` (full credit), optional `scale: "log"`, `unit`, `format: "year"`
  - `blank`: `text` with `___` for each blank, `blanks` [answers], `extra` [decoys]
  - `multi` with `pool`: {correct: [...], wrong: [...], notes: {option: note}}; `options`/`answer` stay as a default set drawn from the pool
  - `timeline`: `items` [{text, year (number, negative for BCE), when (optional display text), about}] in date order; usually `requires` the matching `order` question
  - `diagram`: `diagram` {shape: "stack" or "rings", regions [{label, detail}], topLabel, bottomLabel}
  - `crossword`: `size` [rows, cols], `entries` [{r, c, dir, answer, clue}]

Found a mistake? Every answer screen has a "Something wrong with this question?" link that opens an issue here.

## Credits

Map data: [Natural Earth](https://www.naturalearthdata.com/) via [world-atlas](https://github.com/topojson/world-atlas) (public domain). Map rendering: [d3-geo](https://github.com/d3/d3-geo) and [topojson-client](https://github.com/topojson/topojson-client) (ISC). Learn More text comes from Wikipedia under CC BY-SA 4.0.
