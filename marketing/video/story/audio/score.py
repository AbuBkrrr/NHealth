"""Soft original music bed for the narrated story films (no samples, all synthesized).
usage: python3 score.py <out.wav> <seconds> <mood: night|day>
night: starts in A minor (worry) and turns to C major warmth at `turn` seconds; day: warm C major throughout."""
import sys, numpy as np, wave
out, dur, mood = sys.argv[1], float(sys.argv[2]), sys.argv[3]
turn = float(sys.argv[4]) if len(sys.argv) > 4 else 0
SR = 48000; n = int(dur * SR); t = np.arange(n) / SR
def hz(m): return 440 * 2 ** ((m - 69) / 12)
MIN = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]       # Am F C G
MAJ = [[48, 52, 55], [55, 59, 62], [57, 60, 64], [53, 57, 60]]       # C G Am F
bar = 4.0                                                            # 60 bpm-ish, 4 s per chord
mix = np.zeros(n)
def env(length, a=0.02, r=1.5):
    e = np.ones(length); ai = int(a * SR); e[:ai] = np.linspace(0, 1, ai)
    return e * np.exp(-np.arange(length) / (r * SR))
k = 0; pos = 0.0
while pos < dur:
    prog = MIN if (mood == 'night' and pos < turn) else MAJ
    ch = prog[k % 4]; s0 = int(pos * SR); L = min(int(bar * SR), n - s0)
    tt = np.arange(L) / SR
    # pad: soft detuned saws through a gentle low-pass (sum of few harmonics)
    pad = np.zeros(L)
    for m in ch:
        for d in (-0.08, 0.08):
            f = hz(m) * 2 ** (d / 12)
            pad += sum(np.sin(2 * np.pi * f * h * tt) / h ** 1.6 for h in range(1, 5))
    fade = np.minimum(1, np.minimum(tt / 0.8, (bar - tt) / 0.8 + 0.2))
    mix[s0:s0 + L] += pad * fade * 0.05
    # bass
    mix[s0:s0 + L] += np.sin(2 * np.pi * hz(ch[0] - 12) * tt) * env(L, 0.05, 2.5) * 0.12
    # plucked arpeggio (piano-like), eighths at 2 per second
    arp = ch + [ch[1] + 12, ch[2] + 12, ch[0] + 12]
    for j in range(8):
        a0 = int(j * 0.5 * SR)
        if a0 >= L: break
        m = arp[(j * 2 + k) % len(arp)] + 12
        LL = min(int(1.6 * SR), L - a0); t2 = np.arange(LL) / SR
        note = (np.sin(2 * np.pi * hz(m) * t2) + 0.3 * np.sin(4 * np.pi * hz(m) * t2)) * env(LL, 0.005, 0.5)
        vel = 0.06 if (mood == 'night' and pos < turn) else 0.08
        mix[s0 + a0:s0 + a0 + LL] += note * vel
    pos += bar; k += 1
# gentle fades
fi, fo = int(1.0 * SR), int(2.5 * SR)
mix[:fi] *= np.linspace(0, 1, fi); mix[-fo:] *= np.linspace(1, 0, fo)
mix /= max(1e-9, np.abs(mix).max()); mix *= 0.6
st = np.stack([mix, np.roll(mix, int(0.012 * SR))], 1)                # a touch of width
with wave.open(out, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st * 32767).astype('<i2').tobytes())
print(out, dur, mood)
