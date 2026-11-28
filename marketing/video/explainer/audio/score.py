# /// script
# requires-python = ">=3.10"
# dependencies = ["librosa>=0.10", "numpy", "scipy", "soundfile"]
# ///
"""N-Health original scores (both films), 120 BPM, 120 beats = 60 s.

    MOTION_REEL_SKILL=<skill> uv run <film>/audio/score.py [pitch|explainer]

pitch:     b0-40   THE PROBLEM - A minor. Heartbeat sub, ticking clock, low string drone that swells,
                   a stab on every problem card; a riser into b40.
           b40-44  THE TURN - impact + sub drop, a breath of silence, the logo bell.
           b44-104 THE SOLUTION - D major, I-V-vi-IV. Four-on-the-floor, claps, pluck arpeggio,
                   pad, bass; a lift at b72 (open hats, octave lead).
           b104-120 THE END CARD - the full chord rings out, a last bell at b108.
explainer: bright F major lofi-house the whole way, gentle kick from b8, keys + plucks, a breath at
           b56 (how it works -> for providers), end chord at b104.

Writes <film>/audio/music.wav and <film>/beats.json (grid measured on the drums alone).
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal


def _skill_dir():
    if os.environ.get("MOTION_REEL_SKILL"):
        return Path(os.environ["MOTION_REEL_SKILL"])
    found = sorted((Path.home() / ".claude/plugins").glob("**/skills/motion-reel/scripts/dsp.py"))
    if found:
        return found[-1].parent.parent
    sys.exit("set MOTION_REEL_SKILL to the folder that holds the motion-reel SKILL.md")


sys.path.insert(0, str(_skill_dir() / "scripts"))
from dsp import *  # noqa: E402,F403

HERE = Path(__file__).resolve().parent
FILM = HERE.parent
MODE = sys.argv[1] if len(sys.argv) > 1 else ("explainer" if "explainer" in FILM.name else "pitch")
BPM = 120
BEAT = 60 / BPM
NB = 120
DUR = NB * BEAT
N = int(SR * DUR)
seed(20261128 if MODE == "pitch" else 20261129)


def T(b):
    return b * BEAT


# ---------------------------------------------------------------- instruments

def heartbeat(gain=1.0):
    """Lub-dub: two soft sub thumps."""
    def thump(f0, dur, g):
        n = int(dur * SR)
        t = tvec(n)
        f = f0 * (1 + 0.6 * np.exp(-t / 0.02))
        return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (dur / 3)) * (1 - np.exp(-t / 0.002)) * g
    a = thump(58, 0.32, 1.0)
    b = thump(52, 0.28, 0.7)
    out = np.zeros(int(0.7 * SR))
    out[: len(a)] += a
    i = int(0.24 * SR)
    out[i:i + len(b)] += b
    return np.tanh(1.4 * out) * gain


def tick():
    n = int(0.04 * SR)
    t = tvec(n)
    return filt(rng.standard_normal(n), "bandpass", [2500, 7000]) * np.exp(-t / 0.004)


def strings(notes, length, cutoff=(500, 2400), attack=1.2):
    """Slow-bowed ensemble: detuned saws, gentle vibrato, swelling filter."""
    n = int(length * SR)
    t = tvec(n)
    L, R = np.zeros(n), np.zeros(n)
    for k, nt in enumerate(notes):
        f0 = hz(nt)
        for v in range(4):
            vib = 1 + 0.0035 * np.sin(2 * np.pi * (5.1 + 0.3 * v) * t + v)
            det = 2 ** (((v - 1.5) * 7) / 1200)
            x = saw(f0 * det * vib, n, phase0=rng.uniform())
            p = 0.5 + 0.4 * (((v + k) % 2) * 2 - 1) * 0.6
            L += x * np.sqrt(1 - p)
            R += x * np.sqrt(p)
    fc = np.geomspace(cutoff[0], cutoff[1], n)
    L, R = sweep_filter(L, fc, "lowpass", 0.7), sweep_filter(R, fc, "lowpass", 0.7)
    return np.stack([L, R]) * adsr(n, attack, 0.5, 0.9, 0.6) / (len(notes) * 4) ** 0.5


def stab(notes, length=0.9):
    """Low brass-ish hit for each problem card."""
    n = int(length * SR)
    t = tvec(n)
    x = sum(saw(hz(nt), n, phase0=rng.uniform()) + saw(hz(nt) * 1.006, n) for nt in notes)
    x = sweep_filter(x, 200 + 1800 * np.exp(-t / 0.12), "lowpass", 1.2)
    x += 0.8 * np.sin(2 * np.pi * hz(notes[0]) / 2 * t) * np.exp(-t / 0.3)
    return np.tanh(1.3 * x / len(notes)) * adsr(n, 0.004, 0.25, 0.5, 0.3)


def bell(note, length=2.4):
    n = int(length * SR)
    t = tvec(n)
    f = hz(note)
    x = sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / d)
            for r, a, d in ((1, 1, 1.6), (2.76, 0.5, 0.7), (5.4, 0.25, 0.35), (8.9, 0.12, 0.18)))
    return x * (1 - np.exp(-t / 0.001)) * 0.5


def impact():
    n = int(2.2 * SR)
    t = tvec(n)
    body = sub_drop(2.2, 90, 32)[:n] * 0.9
    crack = filt(rng.standard_normal(n), "bandpass", [300, 5000]) * np.exp(-t / 0.05) * 0.7
    tail = filt(rng.standard_normal(n), "lowpass", 900) * np.exp(-t / 0.6) * 0.25
    return np.tanh(1.5 * (body + crack + tail))


def soft_kick():
    return kick(soft=True)


# ---------------------------------------------------------------- pitch

def score_pitch():
    drums, perc, bass, music, fx = (Bus(DUR, BPM) for _ in range(5))
    # --- act 1, the problem (b0-40): A minor, Am - F - Dm - E
    prog1 = [(0, ["A2", "E3", "C4"]), (8, ["F2", "C3", "A3"]), (16, ["D2", "A2", "F3"]), (24, ["E2", "B2", "G#3"]),
             (32, ["A2", "E3", "C4"])]
    for i, (b, ch) in enumerate(prog1):
        ln = (prog1[i + 1][0] if i + 1 < len(prog1) else 40) - b
        music.add(strings(ch, T(ln) + 0.6, cutoff=(350 + i * 120, 1400 + i * 500), attack=0.9 if b else 0.05), b, 0.55 + i * 0.07)
    music.add(strings(["A4", "C5", "E5"], T(16) + 0.5, cutoff=(700, 3200), attack=4.0), 24, 0.22)  # high tension layer
    for b in range(0, 40, 2):                              # heartbeat every bar-half, speeding feel at the end
        drums.add(heartbeat(0.9), b, 0.75 + 0.2 * (b / 40))
    for b in np.arange(32, 40, 1):
        drums.add(heartbeat(0.9), b + 1, 0.85)
    for b in np.arange(0, 40, 0.5):                        # clock
        perc.add(tick(), b, 0.10 if b % 1 else 0.16, pan=0.35)
    for b in (0, 4, 8, 12, 16, 20, 24, 28, 32, 36):        # problem-card stabs
        root = [ch for pb, ch in prog1 if pb <= b][-1]
        fx.add(stab(root, 1.1), b, 0.55)
    fx.add(riser(T(6)), 34, 0.45)
    # --- the turn (b40): impact, half-beat silence handled in the mix, the logo bell
    fx.add(impact(), 40, 1.0)
    fx.add(bell("D6", 3.0), 41, 0.45, pan=0.1)
    fx.add(bell("A6", 2.4), 41.5, 0.25, pan=-0.2)
    # --- act 2, the solution (b44-104): D major, D - A - Bm - G, 2 bars each
    prog2 = [["D3", "A3", "F#4"], ["A2", "E3", "C#4"], ["B2", "F#3", "D4"], ["G2", "D3", "B3"]]
    roots = ["D2", "A1", "B1", "G1"]

    def chord_at(b):
        k = int((b - 44) // 8) % 4
        return prog2[k], roots[k]

    for b in range(44, 104, 8):
        ch, _ = chord_at(b)
        music.add(pad_chord(ch + [ch[0][:-1] + str(int(ch[0][-1]) + 2)], T(8) + 0.3, (900, 2600) if b < 72 else (1600, 4200), 0.05, 0.3), b, 0.38)
    for b in range(44, 104):
        drums.add(kick(), b, 0.95)
        if b % 2 == 1:
            drums.add(clap(), b, 0.45, pan=0.05)
        drums.add(hat(), b + 0.5, 0.22, pan=0.25)
        if b >= 72:
            drums.add(hat(open_=True), b + 0.5, 0.12, pan=-0.25)
            drums.add(hat(), b + 0.75, 0.07, pan=0.3)
    for b2 in range(88, 208):                              # bass eighths
        beat = b2 / 2
        _, root = chord_at(beat)
        note = root[:-1] + str(int(root[-1]) + (1 if b2 % 2 else 0))
        bass.add(bass_note(note, BEAT / 2 * 0.85, 1000), beat, 0.5 if b2 % 2 else 0.62)
    for b4 in range(176, 416):                             # pluck arpeggio in 16ths
        beat = b4 / 4
        ch, _ = chord_at(beat)
        seq = [ch[0], ch[1], ch[2], ch[1]]
        nt = seq[b4 % 4]
        nt = nt[:-1] + str(int(nt[-1]) + 1)
        music.add(pluck([nt], 0.2, 2600 if beat < 72 else 3600), beat, 0.12 if b4 % 4 else 0.16, pan=0.2 if b4 % 2 else -0.2)
    lead = [("F#5", 72), ("A5", 73), ("D6", 74), ("C#6", 76), ("A5", 77), ("B5", 80), ("D6", 81), ("F#6", 82), ("E6", 84),
            ("D6", 86), ("F#6", 88), ("A6", 89), ("F#6", 92), ("E6", 94), ("D6", 96), ("E6", 98), ("F#6", 100), ("A6", 101)]
    for nt, b in lead:
        music.add(bell(nt, 1.4), b, 0.16, pan=0.15)
    for b in (56, 64, 72, 80, 88, 96):
        fx.add(whoosh(T(1), 400, 6000, 0.7), b - 1, 0.18)
    fx.add(crash(2.0), 72, 0.35)
    # --- end card (b104-120)
    fx.add(crash(3.0), 104, 0.4)
    drums.add(kick(), 104, 1.0)
    music.add(strings(["D3", "A3", "D4", "F#4", "A4"], T(16), (2400, 900), 0.02), 104, 0.7)
    music.add(pad_chord(["D3", "A3", "F#4", "D5"], T(16), (3000, 800), 0.02, 1.5), 104, 0.4)
    bass.add(bass_note("D2", T(6), 600), 104, 0.7)
    fx.add(bell("D6", 4.0), 108, 0.4)
    fx.add(bell("A5", 4.0), 108.5, 0.22)
    sections = {"problem": [0, 40], "turn": [40, 44], "solution": [44, 104], "lift": [72, 104], "end": [104, 120]}
    kicks = [T(b) for b in range(44, 105)]
    return drums, perc, bass, music, fx, sections, kicks, [(T(40.0) + 0.02, T(40.5))]


# ---------------------------------------------------------------- explainer

def score_explainer():
    drums, perc, bass, music, fx = (Bus(DUR, BPM) for _ in range(5))
    prog = [["F3", "A3", "C4", "E4"], ["D3", "F3", "A3", "C4"], ["A#2", "D3", "F3", "A3"], ["C3", "E3", "G3", "A#3"]]
    roots = ["F2", "D2", "A#1", "C2"]

    def chord_at(b):
        k = int(b // 8) % 4
        return prog[k], roots[k]

    for b in range(0, 104, 4):
        ch, _ = chord_at(b)
        music.add(keys(ch, T(4) + 0.4), b, 0.45)
    for b in range(8, 104):
        if 56 <= b < 58:
            continue
        drums.add(soft_kick() if b < 24 else kick(), b, 0.7 if b < 24 else 0.85)
        if b % 2 == 1 and b >= 16:
            drums.add(clap(tight=True), b, 0.35, pan=0.05)
        drums.add(hat(), b + 0.5, 0.18, pan=0.25)
        if b >= 64:
            drums.add(hat(), b + 0.75, 0.07, pan=-0.3)
    for b2 in range(32, 208):
        beat = b2 / 2
        if 56 <= beat < 58:
            continue
        _, root = chord_at(beat)
        if b2 % 4 in (0, 3):
            bass.add(bass_note(root, BEAT * 0.45, 800), beat, 0.55)
    for b4 in range(64, 416):
        beat = b4 / 4
        if 56 <= beat < 58 or b4 % 2:
            continue
        ch, _ = chord_at(beat)
        nt = ch[(b4 // 2) % 4]
        nt = nt[:-1] + str(int(nt[-1]) + 1)
        music.add(pluck([nt], 0.18, 2200), beat, 0.1, pan=0.25 if b4 % 4 else -0.25)
    for b in (0, 8, 24, 40, 56, 58, 72, 88):
        fx.add(bell("F6" if b % 16 == 0 else "C6", 2.0), b, 0.22, pan=0.1)
    for b in (7, 23, 39, 55, 71, 87, 103):
        fx.add(whoosh(T(1), 500, 7000, 0.75), b, 0.15)
    fx.add(riser(T(4)), 52, 0.25)
    fx.add(crash(2.0), 58, 0.3)
    music.add(pad_chord(["F3", "C4", "A4", "F5"], T(16), (2600, 900), 0.02, 1.5), 104, 0.5)
    drums.add(kick(), 104, 0.9)
    fx.add(bell("F6", 3.5), 104, 0.35)
    fx.add(bell("C6", 3.5), 108, 0.25)
    sections = {"intro": [0, 8], "what": [8, 24], "how": [24, 56], "providers": [58, 88], "trust": [88, 104], "end": [104, 120]}
    kicks = [T(b) for b in range(24, 105) if not 56 <= b < 58]
    return drums, perc, bass, music, fx, sections, kicks, []


def main():
    drums, perc, bass, music, fx, sections, kicks, silences = (score_pitch if MODE == "pitch" else score_explainer)()
    pump = sidechain(kicks, bass.x.shape[1], 0.4, 0.1)
    ir = reverb_ir(2.2, 0.6)
    wet_src = music.x * 0.4 + fx.x * 0.25 + perc.x * 0.1
    wet = np.stack([signal.fftconvolve(wet_src[c], ir[c])[: wet_src.shape[1]] for c in range(2)])
    bed = drums.x * 0.85 + perc.x * 0.7 + bass.x * pump * 0.8 + music.x * pump * 0.8 + fx.x * 0.75 + wet * 0.5
    bed = np.stack([filt(ch, "highpass", 26) for ch in bed])[:, :N]
    for a, b in silences:                       # the breath before the logo: only the impact tail rings
        i, j = int(a * SR), int(b * SR)
        keep = (fx.x[:, i:j] * 0.75 + wet[:, i:j] * 0.3)
        bed[:, i:j] = keep
    bed /= np.abs(bed).max() + 1e-9
    bed *= 0.55
    fade = int(1.2 * SR)
    bed[:, -fade:] *= np.linspace(1, 0, fade) ** 2
    sf.write(HERE / "music.wav", bed.T, SR, subtype="PCM_24")

    # beat grid: measured on the drums (pitch act 1 has only heartbeats on even beats, so measure the
    # full drum+perc bus, then lock to the designed tempo)
    src = (drums.x + perc.x * 0.8)[:, :N].mean(axis=0)
    try:
        grid = measure_beats(src, SR, BPM, n_beats=NB + 1)
    except Exception as e:  # noqa: BLE001
        print("measure failed, using designed grid:", e)
        grid = {"bpm": BPM, "period": BEAT, "offset": 0.0, "beats": [round(T(b), 4) for b in range(NB + 1)]}
    if abs(grid.get("period", BEAT) - BEAT) > 0.002 or abs(grid.get("offset", 0)) > 0.03:
        print("measured grid drifted from the design; locking to the designed grid", grid.get("period"), grid.get("offset"))
        grid.update({"bpm": BPM, "period": BEAT, "offset": 0.0, "beats": [round(T(b), 4) for b in range(NB + 1)]})
    grid.update({"designed_bpm": BPM, "downbeats": grid["beats"][::4], "sections": sections,
                 "source": f"audio/score.py ({MODE}) drum stems"})
    (FILM / "beats.json").write_text(json.dumps(grid, indent=1))
    print(f"{MODE}: {grid['bpm']} bpm, offset {grid['offset'] * 1000:.1f} ms -> music.wav {DUR:.1f}s")


if __name__ == "__main__":
    main()
