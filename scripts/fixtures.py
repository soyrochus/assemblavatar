"""Generate original rehearsal speech with system eSpeak NG. Optional for developers."""
from ctypes import CDLL, CFUNCTYPE, POINTER, c_short, c_int, c_void_p, string_at
from pathlib import Path
import wave
import json

root = Path(__file__).resolve().parents[1] / 'packages' / 'audio'
synth = CDLL("libespeak-ng.so.1")
rate = synth.espeak_Initialize(2, 0, None, 0)
frames = []
callback = CFUNCTYPE(c_int, POINTER(c_short), c_int, c_void_p)


@callback
def collect(samples, count, events):
    if samples:
        frames.append(string_at(samples, count * 2))
    return 0


synth.espeak_SetSynthCallback(collect)
assert synth.espeak_SetVoiceByName(b"en-us+f3") == 0
synth.espeak_SetParameter(1, 150, 0)
for i, line in enumerate(json.loads((root / "clips.json").read_text())):
    frames.clear()
    text = line['answer'].encode('utf-8')
    assert synth.espeak_Synth(text, len(text)+1, 0, 1, 0, 1, None, None) == 0
    with wave.open(str(root / f"clip{i}.wav"), 'wb') as wav:
        wav.setparams((1, 2, rate, 0, 'NONE', 'NONE'))
        wav.writeframes(b''.join(frames))
