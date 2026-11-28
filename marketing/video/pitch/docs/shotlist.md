# N-Health pitch: shot list
60 s · 120 bpm · 120 beats (b = 0.5 s) · formats: 9x16 (primary), 16x9 · languages: EN, HA
Music: audio/score.py pitch (A-minor tension b0-40 -> impact b40 -> D-major drive b44-104 -> end chord b104) · VO: none

Look: act 1 on night navy `#07111F`, white Inter Display Black, emergency red `#E53935` for the problem words,
an ECG line that runs through every problem shot. Act 2/3 on white/paper with brand blue `#1A73E8` / `#0B4FB3`.
Phones are a drawn device frame (bezel + glass sheen) holding the REAL screenshots in `assets/shots/`.

| # | beats | time | shot | on screen (asset) | motion | out | sound |
|---|-------|------|------|-------------------|--------|-----|-------|
| 1 | 0-4 | 0-2 | Hook: "3:07 AM" | type + ECG line | digits slam in per glyph, ECG draws L->R and spikes on each heartbeat | ECG carries | stab @0, heartbeat |
| 2 | 4-8 | 2-4 | "Someone you love can't breathe." | type | words rise in on springs; camera push 4% | ECG carries | stab @4 |
| 3 | 8-12 | 4-6 | "Who do you call?" / "No ambulance comes." | type, red siren ring shape fading out | 2 lines, 2nd lands b10 in red | wipe by ECG spike | stab @8 |
| 4 | 12-16 | 6-8 | "Which hospital is open?" | 7 map pins (shapes) that blink off one by one | pins drop on springs, then go grey | pin -> drop | stab @12 |
| 5 | 16-20 | 8-10 | "Blood needed. None in the bank." | a blood drop shape that drains | drop fills then drains | drop -> clock | stab @16 |
| 6 | 20-28 | 10-14 | "4 hours in a queue" -> "...for 10 minutes with a doctor." | queue of 12 figures inching, clock hands spinning | queue steps on each beat | clock -> pill | stabs @20 @24 |
| 7 | 28-32 | 14-16 | "Is this drug even real?" | pill capsule splitting, question mark | capsule tilts, splits | split -> card | stab @28 |
| 8 | 32-36 | 16-18 | "Health insurance? Where do you even start?" | type | words scatter in from the edges | - | stab @32 |
| 9 | 36-40 | 18-20 | "Too slow. Too far. Too hard." | type, 3 words accelerate, ECG goes erratic | shake grows, riser | ECG flatlines b39.5 | riser |
| 10 | 40-44 | 20-22 | THE TURN: flatline becomes the N-Health logo's heartbeat stroke; blue floods; "There's a better way." + logo + "N-Health" | `assets/logo.svg` (drawn as vector) | match cut: the ECG line morphs into the logo's pulse line | blue flood (structural flash #1) | impact @40, bell @41 |
| 11 | 44-50 | 22-25 | Emergency | `emergency.png` in phone | phone swings in from right, 3-D tilt settles; headline + sub | whip: phone exits left while next enters | whoosh, thud |
| 12 | 50-56 | 25-28 | Blood | `donations.png` | phone from left; screen scrolls to Donation centers | whip | |
| 13 | 56-62 | 28-31 | Skip the queue: appointments | `book.png` + `providers.png` second phone behind | two phones fan out | whip | |
| 14 | 62-68 | 31-34 | Genuine medicines | `pharmacy.png` + `orders.png` | phone + order card pops | whip | |
| 15 | 68-74 | 34-37 | Lab tests & results | `labs.png` + `records.png` crop | lift at b72: camera dolly in | whip | crash @72 |
| 16 | 74-80 | 37-40 | Records & reminders | `records.png` | screen scroll | whip | |
| 17 | 80-86 | 40-43 | Health insurance via HMOs | `insurance.png` (scroll to "Accredited HMOs") | phone + "via NHIA-accredited HMOs" chip | whip | |
| 18 | 86-92 | 43-46 | Help a patient · pledge to donate | `donations_fund.png`, `donations_organ.png` | two phones swap | whip | |
| 19 | 92-98 | 46-49 | Free reward coins + health jobs | `wallet.png`, `jobs.png` | coin chip counts 0->125 | whip | |
| 20 | 98-104 | 49-52 | Verified · private · secure | `tfa_app.png`, `support.png` | shield badge stamps | phones fly up into the wall | |
| 21 | 104-110 | 52-55 | "Everything health. One app." | wall of 12 real screens, slow pan | log-zoom out | wall shrinks into the logo | crash @104 |
| 22 | 110-120 | 55-60 | End card: logo, "N-Health", "Join free · www.nhealth.com.ng", who it's for | logo | logo settles, URL types on; holds 4 s | - | bell @108 |

Copy (EN / HA): see `copy` in film.js. Hausa to be proofread by a native speaker before publishing.

Formats:
- 9x16: type in the top 45% of the safe area, phone in the lower part, one phone at a time; the wall is 3 columns.
- 16x9: type left third, phone right (alternating sides per feature); the wall is 6 columns.

Longest gap without a new event: none over 3 s (each act-2 feature changes every 6 beats, with a mid-shot beat at +3).
