# tropical-track.py <times.json> <out.wav>: a tropical track made for one film, with its last chord on the logo.
#   times.json comes from `render.mjs times`: { total, scenes: [{ kind, at }] }. The scene of kind "end" has to begin on the first beat of a bar.
#   108 beats a minute, D major, marimba and guitar in the 3-3-2 pattern, bass, congas, shaker and steelpan. Everything is synthesised here, so
#   there is no licence to keep. The groove never stops between the second bar and the logo: only the melody and the light percussion come and go.
# /// script
# dependencies = ["numpy", "scipy"]
# ///
import json, sys
import numpy as np
from scipy.signal import lfilter, butter, sosfilt, fftconvolve
from scipy.io import wavfile

SR = 44100
BEAT = 60 / 108
BAR = 4 * BEAT
S = BEAT / 4
T0 = json.load(open(sys.argv[1]))
END = int(round(next(x["at"] for x in T0["scenes"] if x["kind"] == "end") / BAR))
DUR = T0["total"]
N = int(DUR * SR)
rng = np.random.default_rng(7)
buses = {k: np.zeros((N + SR * 4, 2)) for k in "drums perc bass chords pan guitar pad fx".split()}
hz = lambda m: 440 * 2 ** ((m - 69) / 12)


def put(bus, t, x, g=1.0, p=0.0, human=0.004):
    i = int(max(0, t + rng.normal(0, human)) * SR)
    if i >= N:
        return
    a = (p + 1) * np.pi / 4
    b = buses[bus]
    e = min(len(x), len(b) - i)
    b[i : i + e, 0] += x[:e] * g * np.cos(a) * 1.41
    b[i : i + e, 1] += x[:e] * g * np.sin(a) * 1.41


T = lambda d: np.arange(int(d * SR)) / SR
filt = lambda x, f, kind, o=2: sosfilt(butter(o, f, kind, fs=SR, output="sos"), x)
memo = {}


def once(k, f):
    if k not in memo:
        memo[k] = f()
    return memo[k]


def marimba(m):
    def f():
        t = T(1.1)
        w = hz(m)
        x = (
            np.sin(2 * np.pi * w * t) * np.exp(-t * (3.2 + w / 260))
            + 0.28 * np.sin(2 * np.pi * 3.93 * w * t) * np.exp(-t * 16)
            + 0.08 * np.sin(2 * np.pi * 9.5 * w * t) * np.exp(-t * 45)
        )
        x[:300] *= np.linspace(0, 1, 300) ** 0.5
        k = filt(rng.normal(0, 1, 500), 1800, "low") * np.exp(-np.arange(500) / 90)
        x[:500] += 0.25 * k
        return x * 0.5

    return once(("m", m), f)


def pan(m, d=0.9):
    def f():
        t = T(d + 0.6)
        w = hz(m)
        wob = 1 + 0.0025 * np.exp(-t * 9)
        ph = 2 * np.pi * w * np.cumsum(wob) / SR
        x = (
            np.sin(ph) * np.exp(-t * 2.6)
            + 0.55 * np.sin(2.003 * ph + 0.6 * np.sin(ph)) * np.exp(-t * 3.4) * (1 - 0.35 * np.exp(-t * 30))
            + 0.22 * np.sin(3.01 * ph) * np.exp(-t * 5.5)
            + 0.12 * np.sin(4.17 * ph) * np.exp(-t * 9)
        )
        x *= 1 - np.exp(-t * 420)
        x *= 1 + 0.07 * np.sin(2 * np.pi * 5.6 * t) * np.minimum(1, t * 4)
        return x * 0.4

    return once(("p", m, d), f)


def pluck(m, bright=0.5, d=1.4):
    def f():
        w = hz(m)
        n = int(d * SR)
        L = SR / w - 0.5
        D = int(L)
        fr = L - D
        ex = np.zeros(n)
        b = rng.uniform(-1, 1, D)
        b = lfilter([1 - 0.45], [1, -0.45], b)
        b -= np.roll(b, max(1, D // 5)) * 0.7
        ex[:D] = b
        a = np.zeros(D + 3)
        a[0] = 1
        g = 0.996 if m < 62 else 0.993
        h0 = 1 - bright * 0.5
        c = np.convolve([h0, 1 - h0], [1 - fr, fr]) * g
        a[D : D + 3] -= c
        x = lfilter([1], a, ex)
        x = filt(x, [90, 6500], "band")
        x *= np.exp(-T(d) * 1.2)[:n]
        x[-800:] *= np.linspace(1, 0, 800)
        return x * 0.55 / max(1e-6, np.abs(x).max())

    return once(("g", m, bright, d), f)


def bassnote(m, d):
    def f():
        t = T(d + 0.05)
        w = hz(m)
        x = (
            np.sin(2 * np.pi * w * t)
            + 0.35 * np.sin(4 * np.pi * w * t) * np.exp(-t * 5)
            + 0.12 * np.sin(6 * np.pi * w * t) * np.exp(-t * 9)
        )
        e = np.minimum(1, t / 0.006) * np.minimum(1, (d + 0.05 - t) / 0.05) * (0.55 + 0.45 * np.exp(-t * 4))
        return np.tanh(x * e * 1.25) * 0.5

    return once(("b", m, round(d, 3)), f)


kick = (lambda t: np.sin(2 * np.pi * (47 * t + 95 / 38 * (1 - np.exp(-38 * t)))) * np.exp(-t * 8.5) * np.minimum(1, t / 0.002))(T(0.42))
kick[:220] += 0.12 * rng.normal(0, 1, 220) * np.exp(-np.arange(220) / 50)


def noise(d, lo, hi, dec, att=0.001):
    t = T(d)
    return filt(rng.normal(0, 1, len(t)), [lo, hi], "band") * np.exp(-t * dec) * np.minimum(1, t / att)


shakers = [noise(0.11, 5200, 13500, 42, 0.016) for _ in range(6)]
claps = [noise(0.22, 900, 6500, 24) * 0.6 + noise(0.22, 1800, 4200, 60) * 0.7 for _ in range(3)]


def conga(f0, slap=0, d=0.38):
    t = T(d)
    x = np.sin(2 * np.pi * (f0 * t + f0 * 0.09 / 30 * (1 - np.exp(-30 * t)))) * np.exp(-t * (9 if not slap else 26)) + 0.3 * np.sin(
        2 * np.pi * f0 * 1.56 * t
    ) * np.exp(-t * 22)
    x[:1600] += noise(1600 / SR, 900, 5200, 95)[:1600] * (1.1 if slap else 0.45)
    return x * np.minimum(1, t / 0.0012) * 0.5


lo, hi, slap = conga(196), conga(294), conga(330, 1)
block = (lambda t: (np.sin(2 * np.pi * 1650 * t) + 0.5 * np.sin(2 * np.pi * 2470 * t)) * np.exp(-t * 75) * 0.3)(T(0.09))


def crash():
    t = T(2.6)
    return filt(rng.normal(0, 1, len(t)), 3800, "high") * np.exp(-t * 2) * 0.22


def riser(d):
    t = T(d)
    return filt(rng.normal(0, 1, len(t)), [1500, 9000], "band") * (t / d) ** 2.6 * 0.2


def waves(d):
    t = T(d)
    return filt(rng.normal(0, 1, len(t)), [250, 2600], "band") * np.sin(np.pi * t / d) ** 2 * 0.16


# I V vi IV, with ninths and sixths.
A = [dict(b=38, c=[66, 69, 74, 76]), dict(b=33, c=[64, 69, 73, 76]), dict(b=35, c=[66, 69, 74, 78]), dict(b=31, c=[67, 71, 74, 76])]
B = [dict(b=31, c=[67, 71, 74, 78]), dict(b=33, c=[64, 69, 73, 76]), dict(b=30, c=[66, 69, 73, 76]), dict(b=35, c=[66, 71, 74, 76])]
hook = [  # (bar, sixteenth, note, length)
    (0, 0, 78, 2),
    (0, 3, 81, 3),
    (0, 6, 78, 2),
    (0, 8, 76, 2),
    (0, 11, 74, 3),
    (0, 14, 76, 2),
    (1, 0, 76, 3),
    (1, 3, 73, 3),
    (1, 6, 69, 4),
    (1, 12, 71, 2),
    (1, 14, 73, 2),
    (2, 0, 74, 3),
    (2, 3, 78, 3),
    (2, 6, 74, 2),
    (2, 8, 73, 2),
    (2, 11, 71, 3),
    (2, 14, 69, 2),
    (3, 0, 71, 3),
    (3, 3, 74, 3),
    (3, 6, 76, 6),
    (3, 14, 76, 2),
]
hook2 = [
    (0, 0, 83, 3),
    (0, 3, 81, 3),
    (0, 6, 78, 4),
    (0, 12, 78, 2),
    (0, 14, 81, 2),
    (1, 0, 81, 3),
    (1, 3, 76, 3),
    (1, 6, 73, 4),
    (1, 14, 76, 2),
    (2, 0, 78, 3),
    (2, 3, 76, 3),
    (2, 6, 73, 2),
    (2, 8, 69, 4),
    (2, 14, 73, 2),
    (3, 0, 74, 6),
    (3, 6, 78, 3),
    (3, 10, 81, 3),
    (3, 14, 78, 2),
]


def level(b):
    # One groove from the third bar to the logo. It never stops: only the melody and the light percussion come and go, eight bars at a time.
    if b < 1:
        return dict(m=0.6, sh=0, k=0, ba=0, g=0, co=0, cl=0, pan=0, pad=0.8)
    if b < 2:
        return dict(m=0.75, sh=0.5, k=0, ba=0.6, g=0.6, co=0, cl=0, pan=0, pad=0.7)
    if b < 4:
        return dict(m=0.85, sh=0.8, k=0.85, ba=0.9, g=0.75, co=0.5, cl=0, pan=0, pad=0.7)
    if b >= END - 1:
        return dict(m=0.9, sh=0.9, k=0.85, ba=0.9, g=0.9, co=0.7, cl=0, pan=0, pad=0.9)
    p = (b - 4) % 32
    part = p // 4
    top = b >= END - 9
    pan = 1.0 if top else [0.7, 0, 0.75, 0.35, 0, 0.8, 0.45, 0.9][part]
    return dict(
        m=0.92 if not top else 1,
        sh=0.95,
        k=0.92 if not top else 1,
        ba=0.95,
        g=[0.75, 1, 0.8, 0.9, 1, 0.8, 0.9, 0.9][part],
        co=[0.6, 0.8, 0.9, 0.9, 0.75, 0.9, 0.9, 1][part],
        cl=[0, 0.45, 0.6, 0.6, 0.45, 0.65, 0.65, 0.75][part] if not top else 0.85,
        pan=pan,
        pad=0.75,
    )


isB = lambda b: b < END - 1 and b >= 4 and ((b - 4) // 4) % 4 == 2
kicks = []
for b in range(END):
    L = level(b)
    t0 = b * BAR
    prog = B if isB(b) else A
    c = prog[b % 4]
    if b == END - 1:
        c = A[1]
    for i, s in enumerate([0, 3, 6, 8, 11, 14]):  # the 3-3-2 that carries tropical music
        top = c["c"][[3, 2, 3, 2, 3, 1][i]]
        for n in {c["c"][0], c["c"][1], top} if i in (0, 2, 4) else {c["c"][1], top}:
            put(
                "chords",
                t0 + s * S,
                marimba(n),
                0.42 * L["m"] * (1 if s in (0, 6) else 0.8) * rng.uniform(0.88, 1.08),
                -0.25 + 0.12 * (n - 70) / 6,
            )
    if L["m"] > 0.7:
        for s, n in zip([2, 5, 10, 13], [2, 3, 1, 2]):
            put("chords", t0 + s * S, marimba(c["c"][n] + 12), 0.15 * L["m"], 0.45)
    if L["g"]:
        for s, ac, up in [(0, 1, 0), (4, 0.55, 0), (6, 0.8, 1), (10, 0.8, 1), (12, 0.55, 0), (14, 0.75, 1)]:
            for j, n in enumerate((c["c"][::-1] if up else c["c"])):
                put(
                    "guitar",
                    t0 + s * S + j * 0.009,
                    pluck(n - (12 if j == 0 and not up else 0), 0.45, 0.8),
                    0.26 * L["g"] * ac * rng.uniform(0.85, 1.1),
                    0.42,
                    0.002,
                )
    if L["ba"]:
        for s, d, o in [
            (0, 2.6, 0),
            (3, 2.4, 0),
            (6, 1.8, 7 if c["b"] < 34 else 0),
            (8, 2.6, 0),
            (11, 2.4, 0),
            (14, 1.7, 12 if c["b"] < 34 else 7),
        ]:
            put("bass", t0 + s * S, bassnote(c["b"] + o, d * S), 0.8 * L["ba"] * (1 if s in (0, 8) else 0.78), 0, 0.002)
    if L["k"]:
        for q in range(4):
            put("drums", t0 + q * BEAT, kick, 0.78 * L["k"], 0, 0.0005)
            kicks.append(t0 + q * BEAT)
    if L["cl"]:
        for q in (1, 3):
            put("drums", t0 + q * BEAT, claps[rng.integers(3)], 0.42 * L["cl"], 0.08, 0.002)
    if L["sh"]:
        for s in range(16):
            put(
                "perc",
                t0 + s * S + (0.012 if s % 2 else 0),
                shakers[rng.integers(6)],
                0.5 * L["sh"] * [0.55, 0.3, 1, 0.4][s % 4] * rng.uniform(0.85, 1.1),
                0.3,
                0.003,
            )
    if L["co"]:
        for s, h, g in [
            (2, slap, 0.55),
            (4, slap, 0.75),
            (6, hi, 0.55),
            (7, hi, 0.75),
            (10, slap, 0.5),
            (12, slap, 0.7),
            (14, lo, 0.85),
            (15, lo, 0.8),
        ]:
            put("perc", t0 + s * S, h, 0.55 * L["co"] * g * rng.uniform(0.85, 1.1), -0.35)
        for s in [0, 3, 6] if b % 2 == 0 else [2, 4]:
            put("perc", t0 + s * 2 * S if b % 2 == 0 else t0 + s * 2 * S, block, 0.4 * L["co"], 0.5)
    if L["pad"]:
        t = T(BAR + 0.5)
        x = (
            sum(
                np.sin(2 * np.pi * hz(n - 12) * dt * t + 0.7 * np.sin(2 * np.pi * hz(n - 12) * dt * t))
                for n in c["c"]
                for dt in (0.997, 1.003)
            )
            / 8
            * np.minimum(1, t / 0.35)
            * np.minimum(1, (BAR + 0.5 - t) / 0.5)
        )
        put("pad", t0, x, 0.17 * L["pad"], -0.2, 0)
        put("pad", t0 + 0.011, x, 0.17 * L["pad"], 0.2, 0)
    if L["pan"]:
        off = b % 4
        top = b >= END - 9
        for hb, s, n, l in hook2 if prog is B else hook:
            if hb == off:
                put("pan", t0 + s * S, pan(n, l * S + 0.3), 0.5 * L["pan"] * rng.uniform(0.88, 1.05), -0.12)
                if top:
                    put("pan", t0 + s * S + 0.02, pan(n - 12, l * S + 0.3), 0.2, 0.4)
    elif b >= 4 and L["g"] > 0.95:
        for s, n in [(0, 2), (3, 3), (6, 1), (8, 2), (11, 3), (14, 2)]:
            put(
                "guitar", t0 + s * S, pluck(c["c"][n] + (12 if n < 2 else 0), 0.7, 1.3), 0.42, -0.3
            )  # the guitar sings while the steelpan rests
# Fills, risers and the last chord, which falls with the logo.
marks = [b for b in range(4, END - 6, 8)]
for at in marks:
    put("fx", at * BAR, crash(), 0.3, 0, 0)
    put("fx", at * BAR - 1.6, riser(1.6), 0.22, 0, 0)
for at in marks[1:] + [END]:
    for i, s in enumerate([10, 11, 12, 13, 14, 15]):
        put("perc", (at - 1) * BAR + s * S, [hi, slap, hi, lo, lo, lo][i], 0.4 + 0.05 * i, -0.3 + 0.1 * i)
put("fx", END * BAR - 2.2, riser(2.2), 0.5, 0, 0)
for i, n in enumerate([62, 66, 69, 74, 78, 81, 86]):
    put("pan", (END - 1) * BAR + 8 * S + i * S * 1.1, pan(n, 0.8), 0.36, -0.4 + 0.13 * i)
e = END * BAR
put("drums", e, kick, 0.8, 0, 0)
put("fx", e, crash(), 0.8, 0, 0)
put("bass", e, bassnote(38, 2.6) * np.exp(-T(2.65) * 0.9), 0.9, 0, 0)
for i, n in enumerate([50, 57, 62, 66, 69, 74, 76]):
    put("guitar", e + i * 0.018, pluck(n, 0.45, 3.6), 0.5, 0.2, 0)
for n in [66, 69, 74, 78, 86]:
    put("pan", e, pan(n, 3), 0.32, 0, 0)
    put("chords", e, marimba(n), 0.4, 0, 0)
put("fx", 0, waves(5.5), 0.8, -0.3, 0)
put("fx", 1.2, waves(5), 0.6, 0.4, 0)
put("fx", e + 0.4, waves(3.6), 0.8, 0, 0)


# Room, the breath of the kick, balance
def verb(x, d, wet):
    t = T(d)
    out = np.zeros_like(x)
    for ch in (0, 1):
        ir = filt(rng.normal(0, 1, len(t)), [300, 6500], "band") * np.exp(-t * 6.9 / d)
        ir[: int(0.012 * SR)] = 0
        ir /= np.sqrt((ir**2).sum())
        out[:, ch] = fftconvolve(x[:, ch], ir)[: len(x)]
    return x + wet * out


duck = np.ones(len(buses["pad"]))
tt = T(0.3)
shape = 1 - 0.5 * np.exp(-tt * 11)
for k in kicks:
    i = int(k * SR)
    duck[i : i + len(shape)] = np.minimum(duck[i : i + len(shape)], shape)
for k in ("pad", "chords", "bass", "guitar"):
    buses[k] *= (1 - (1 - duck) * {"pad": 1, "chords": 0.45, "bass": 0.8, "guitar": 0.4}[k])[:, None]
mix = (
    buses["drums"] * 0.68
    + verb(buses["perc"], 0.7, 0.16) * 1.15
    + buses["bass"] * 0.55
    + verb(buses["chords"], 1.5, 0.28) * 0.95
    + verb(buses["pan"], 1.9, 0.34) * 1.05
    + verb(buses["guitar"], 1.1, 0.2) * 2.0
    + verb(buses["pad"], 1.6, 0.3) * 0.8
    + verb(buses["fx"], 2, 0.3) * 0.6
)
mix = np.stack([filt(mix[:, c], 32, "high") for c in (0, 1)], 1)[:N]
mix /= np.abs(mix).max() / 1.6
mix = np.tanh(mix) * 0.9
fade = int(1.4 * SR)
mix[-fade:] *= (np.linspace(1, 0, fade) ** 1.5)[:, None]
wavfile.write(sys.argv[2], SR, (mix * 32000).astype(np.int16))
