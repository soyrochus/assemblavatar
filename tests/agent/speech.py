"""One fixed synthetic question for the opt-in Linux smoke test."""
from ctypes import CDLL, CFUNCTYPE, POINTER, c_short, c_int, c_void_p, string_at
import sys
import wave

synth = CDLL("libespeak-ng.so.1")
rate = synth.espeak_Initialize(2, 0, None, 0)
frames = []


@CFUNCTYPE(c_int, POINTER(c_short), c_int, c_void_p)
def collect(samples, count, events):
    if samples:
        frames.append(string_at(samples, count * 2))
    return 0


synth.espeak_SetSynthCallback(collect)
assert synth.espeak_SetVoiceByName(b"en-us") == 0
text = b"Please check the project read me. How do I launch both web apps?"
assert synth.espeak_Synth(text, len(text) + 1, 0, 1, 0, 1, None, None) == 0
with wave.open(sys.stdout.buffer, "wb") as wav:
    wav.setparams((1, 2, rate, 0, "NONE", "NONE"))
    wav.writeframes(b"".join(frames))
