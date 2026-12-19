"""Kokoro-82M text-to-speech server for Chotu Talk. Local only (127.0.0.1); relay.mjs proxies /api/tts to it.

    python tts_server.py            # port 8788, GPU if CUDA is available

POST /tts  {"text": "...", "voice": "af_heart"}  ->  16-bit mono PCM at 24 kHz (application/octet-stream)

Why this does not use kokoro.KPipeline: its English front end needs spaCy, which has no wheel for Python 3.14.
KModel (plain PyTorch) plus misaki's eSpeak phonemizer needs neither. The kokoro package is loaded without
running its __init__ for the same reason.
"""
import json, os, sys, threading, time, types, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

if os.path.isdir('D:/hf-cache'):
    os.environ.setdefault('HF_HOME', 'D:/hf-cache')   # keep the 330 MB model off a small C: drive
import numpy as np
import torch
from huggingface_hub import hf_hub_download

# import kokoro.model / modules without executing kokoro/__init__.py (it pulls in spaCy)
import importlib.util
spec = importlib.util.find_spec('kokoro')
pkg_dir = os.path.dirname(spec.origin) if spec and spec.origin else None
if pkg_dir is None:
    for p in sys.path:
        if os.path.isdir(os.path.join(p, 'kokoro')):
            pkg_dir = os.path.join(p, 'kokoro'); break
stub = types.ModuleType('kokoro'); stub.__path__ = [pkg_dir]; sys.modules['kokoro'] = stub
from kokoro.model import KModel
from misaki.espeak import EspeakG2P

PORT = int(os.environ.get('TTS_PORT', '8788'))
REPO = 'hexgrad/Kokoro-82M'
DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'

t0 = time.time()
model = KModel(repo_id=REPO).to(DEVICE).eval()
g2p = {'a': EspeakG2P(language='en-us'), 'b': EspeakG2P(language='en-gb')}
voices = {}
lock = threading.Lock()
print(f'Kokoro loaded on {DEVICE} in {time.time() - t0:.1f}s', flush=True)


def voice_pack(name):
    if name not in voices:
        path = hf_hub_download(repo_id=REPO, filename=f'voices/{name}.pt')
        voices[name] = torch.load(path, weights_only=True).to(DEVICE)
    return voices[name]


def synth(text, voice):
    lang = 'b' if voice.startswith('b') else 'a'
    pack = voice_pack(voice)
    # split long text so each piece stays under the model's 510-phoneme limit
    pieces = [s for s in re.split(r'(?<=[.!?;:])\s+', text.strip()) if s] or [text]
    out = []
    for piece in pieces:
        ph, _ = g2p[lang](piece)
        if not ph:
            continue
        ph = ph[:510]
        ref_s = pack[len(ph) - 1]
        with torch.no_grad():
            audio = model(ph, ref_s, 1.0)
        audio = audio.detach().cpu().numpy() if hasattr(audio, 'detach') else np.asarray(audio)
        out.append(audio.reshape(-1))
    if not out:
        return np.zeros(0, dtype=np.int16)
    a = np.concatenate(out)
    return (np.clip(a, -1, 1) * 32767).astype('<i2')


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def reply(self, code, body, ctype='application/json', extra=None):
        self.send_response(code)
        self.send_header('content-type', ctype)
        self.send_header('content-length', str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            return self.reply(200, json.dumps({'ok': True, 'device': DEVICE}).encode())
        self.reply(404, b'{"error":"not found"}')

    def do_POST(self):
        if self.path != '/tts':
            return self.reply(404, b'{"error":"not found"}')
        try:
            n = int(self.headers.get('content-length', 0))
            j = json.loads(self.rfile.read(n) or b'{}')
            text = str(j.get('text', '')).strip()
            voice = re.sub(r'[^a-z_]', '', str(j.get('voice', 'af_heart'))) or 'af_heart'
            if not text or len(text) > 1500:
                return self.reply(400, b'{"error":"text required (max 1500 chars)"}')
            t = time.time()
            with lock:
                pcm = synth(text, voice)
            ms = int((time.time() - t) * 1000)
            self.reply(200, pcm.tobytes(), 'application/octet-stream', {'x-gen-ms': str(ms), 'x-sample-rate': '24000'})
        except Exception as e:  # noqa
            print('tts error:', repr(e), flush=True)
            self.reply(500, json.dumps({'error': str(e)[:200]}).encode())


if __name__ == '__main__':
    # warm up so the first real request is not slow
    synth('Hello there.', 'af_heart')
    print(f'Kokoro TTS server on http://127.0.0.1:{PORT}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
