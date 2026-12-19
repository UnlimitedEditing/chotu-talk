# Chotu Talk

A phone-friendly page for talking to an AI persona out loud, using [Chotu-TTS v0.3](https://huggingface.co/KingNish/Chotu-TTS-v0.3) (a 0.95 MB text-to-speech model) as the voice.

**What it is, and what it isn't.** Chotu is text-to-speech only. "Duplex" in its model card means it takes *streamed text in* and puts *streamed audio out* at the same time, with no waiting for a full sentence. It does not listen. A conversation needs three parts, and this page wires them together:

| Part | What does it | Where it runs |
|---|---|---|
| Ears | **on-device (default):** Silero VAD + Moonshine-tiny, with the mic's echo cancellation on. Or the browser's built-in `SpeechRecognition` | on the device (about 45 MB, downloaded on first use). The browser option sends audio to Google (Chrome) or Apple (Safari) |
| Brain | a Graydient persona (through the relay), any OpenAI-compatible endpoint, or "echo" | your choice |
| Voice | Chotu-TTS v0.3, onnxruntime-web (WASM) + eSpeak-NG (WASM) | **on the device**, nothing sent anywhere |

The brain's reply is voiced as it arrives.

## Faster replies: early start

After you stop talking the page waits 1 s (setting: 0.7 to 3 s) before deciding you are done. Waiting, transcribing, asking the brain and speaking the first sentence used to happen one after another. With *Start answering early* (on by default) the page starts the transcription and the brain call after **0.35 s** of quiet, and holds the resulting audio back until the full pause has passed:

- You really stopped: the answer is already on its way, so speech starts about 1.2 s sooner. Measured with a simulated mic and a brain that takes 1.5 s: 3.6 s after you stop without it, 2.5 s with it.
- You paused and carried on: the early attempt is cancelled (the request is aborted and the relay drops the call), and only the full sentence is answered. At most 3 early attempts per utterance.

It costs one extra, discarded persona call whenever you pause mid-thought. It does not guess a reply from the first part of a sentence you are still saying, because that usually answers the wrong question.

## Noisy places: hold to talk

Voice detection can mistake engine noise, crowds or music for speech. In settings tick *Hold the button to talk*: the mic then records only while you hold the button, and noise in between is ignored (tested with loud noise and accidental taps). Hold the button while Chotu is speaking to interrupt it.

## Barge-in (talking over it)

With the on-device ears the mic stays open while Chotu speaks. If the voice detector hears about 0.3 s of speech (0.5 s on *Strict*), Chotu goes silent, any pending reply is cancelled (the LLM request is aborted), and what you said is transcribed and answered as the next turn. Tapping the big button still interrupts, and *Off* in settings turns talk-over off.

Chotu's own voice coming back into the mic would trigger it, so the page asks the browser for echo cancellation and noise suppression and demands stronger, longer speech while the bot is talking. **That echo cancellation is the part I could not test**: it depends on the phone and on speaker versus headphones. Headphones are the safe setup; on a speaker, start with *Strict*.

## Use it

**Just the voice (no setup):** open the hosted page, tap ⚙︎, choose *Echo*, then tap "Tap to talk" and speak. It repeats you in Chotu's voice. "▶ Test voice" in settings plays a sample. The first load downloads about 11 MB (the WASM runtime plus the 1 MB model), and the first conversation about 45 MB more for the ears; the browser caches both.

**Graydient personas (needs your PC on):** Graydient's chat API sends no CORS headers, so a web page can't call it directly, and a page must never hold your API key. `relay.mjs` runs on your PC, keeps the key, and forwards each message.

```powershell
cd chotu-talk
.\start-phone.ps1 -Persona <your-bot-slug>
```

That starts the relay plus a temporary Cloudflare tunnel and prints a link carrying a one-time token. Open the link on your phone. It works only while the script runs. The persona slug is the bot's name on Graydient.

To use the hosted page instead of the tunnel's own copy, open it with `#relay=<tunnel-url>&t=<token>&persona=<slug>` on the end; the page stores the values and clears the address bar.

**Any OpenAI-compatible endpoint (streams, voice starts before the reply ends):** in settings pick *OpenAI-compatible*, fill in base URL, key and model. The key is kept in this browser only. The endpoint must allow CORS.

## A better voice: Kokoro on your PC

Chotu is tiny and fast but sounds like a tiny model. *Voice engine → Kokoro* sends each sentence to [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0) running on your PC through the relay, and plays the audio back. It is not on-device: it needs the relay, `tts_server.py` and the PC to be on, and it adds network time. If it can't be reached, that reply falls back to Chotu.

Measured on a GTX 1660 Ti: 0.4 to 1.3 s per sentence on the server (5 to 20 % of real time), 0.9 s through a tunnel for a 3.6 s sentence, and Whisper transcribed the output word for word. In a browser, the same model ran 4 to 5 times *slower* than real time on a desktop CPU, which is why it isn't done on-device.

Setup used here (Python 3.14, CUDA PyTorch already installed): `python -m venv --system-site-packages kokoro-venv`, then `pip install --no-deps --ignore-requires-python kokoro misaki` and `pip install loguru addict`. `tts_server.py` avoids `kokoro.KPipeline` because its English front end needs spaCy, which has no Python 3.14 wheel; it drives `KModel` and misaki's eSpeak phonemizer directly. Phonemes therefore come from eSpeak, not misaki's dictionary, so a few rare words may differ from the official Kokoro. `start-phone.ps1` starts the server automatically if `D:\chotu-kokoro-venv` exists (or `CHOTU_TTS_PY` points at a Python that has it) and adds `&engine=kokoro` to the link; `-NoKokoro` skips it.

## A ready-made fast persona

`persona/chotu-voice/` holds the prompt files for a voice persona (named `chotu-voice` on the author's Graydient account; it is private, so create your own from these files). It answers in one to three short spoken sentences, understands the "conversation so far" format this page sends, tolerates speech-recognition slips, and runs on `google/gemini-3.1-flash-lite`. Measured: 1.5 to 2.4 s per reply from Graydient, about 3.5 to 4.5 s round trip through a tunnel. Create it with the `graydient archive bot` CLI (`new <name> --base Blank`, then `edit` with `--behavior-file`, `--command-text-file`, `--personality-file`, `--memory false --auto false --commands say --nsfw false`).

## Notes and known limits

- **Pick a fast persona.** Replies from Graydient are not streamed, and the persona's model sets the latency. One test persona took about 9 s per reply, which is too slow for conversation. Give a voice persona a fast, non-thinking model (small "flash"-class or turbo models answer in roughly 1 to 3 s); `persona/chotu-voice` is tuned for that.
- **Graydient's chat API keeps no conversation memory between calls** (`session_id` did not carry context in a quick test with a JSON-style game persona, so treat that as unconfirmed). The page therefore sends the last 6 turns with each message; untick that in settings for personas that keep their own memory or expect a strict input shape.
- The page appends a short "reply in one to three spoken sentences, no emoji" hint to each message (untick to disable).
- Text is cleaned before speaking (markdown, emoji and `*stage directions*` are dropped).
- Phonemes come from eSpeak-NG mapped to the model's phoneme set with the same table the official demo uses. Output was checked by transcribing it with Whisper: clear and accurate on ordinary sentences. Rare names and words may be off.
- Eight voices (US and UK). Voices are 224-float vectors and can be blended, which this page doesn't expose yet.
- **Measured (desktop browser, single-threaded WASM, simulated mic):** the bot goes silent about 0.5 s after you start speaking (0.9 s from the start of a test clip that had 0.4 s of leading silence); Moonshine transcribes a 5 s utterance in about 0.65 s; a reply starts about 0.7 s after you stop talking (not counting the brain). A phone will be slower, and I have not timed one.
- A pause longer than the *Wait this long* setting (default 1 s) ends your turn. Whisper-tiny was rejected for the ears because it pads every clip to 30 s (3.1 s for a 5 s clip, versus 0.65 s for Moonshine).
- Speech recognition makes ordinary mistakes (in one run "I would like" came back as "It would like").
- Newer builds (v0.5, v0.6) exist; the official demo lists v0.6 with voice cloning, which could give each persona its own voice. Not wired in here.

## Files

- `index.html` — the whole app (no build step).
- `capture-worklet.js` — mic capture. If a browser refuses it, the page falls back to an in-memory copy, then to the older ScriptProcessor, which every Android Chrome supports (a phone hit exactly this failure).
- `tts_server.py` — Kokoro voice server (optional, localhost only; the relay proxies `/api/tts` to it behind the same token).
- `relay.mjs` — Node 18+, no dependencies. `RELAY_TOKEN`, `PORT`, `RELAY_PERSONAS=a,b` (allow-list) are optional env vars. Key comes from `GRAYDIENT_API_KEY` or `~/.graydient/config.json`.
- `start-phone.ps1` — relay + tunnel + link, in one command.

Voice model: Apache-2.0, by KingNish. Phonemizer and runtime are loaded from jsDelivr at run time (eSpeak-NG is GPL, which is why it is loaded rather than bundled).
