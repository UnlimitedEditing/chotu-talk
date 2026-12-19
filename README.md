# Chotu Talk

A phone-friendly page for talking to an AI persona out loud, using [Chotu-TTS v0.3](https://huggingface.co/KingNish/Chotu-TTS-v0.3) (a 0.95 MB text-to-speech model) as the voice.

**What it is, and what it isn't.** Chotu is text-to-speech only. "Duplex" in its model card means it takes *streamed text in* and puts *streamed audio out* at the same time, with no waiting for a full sentence. It does not listen. A conversation needs three parts, and this page wires them together:

| Part | What does it | Where it runs |
|---|---|---|
| Ears | the browser's built-in speech recognition (`SpeechRecognition`) | Chrome on Android sends audio to Google; Safari on iPhone sends it to Apple |
| Brain | a Graydient persona (through the relay), any OpenAI-compatible endpoint, or "echo" | your choice |
| Voice | Chotu-TTS v0.3, onnxruntime-web (WASM) + eSpeak-NG (WASM) | **on the device**, nothing sent anywhere |

The brain's reply is voiced as it arrives. There is no barge-in by voice (the mic is off while it speaks, to avoid hearing itself); tap the big button to interrupt.

## Use it

**Just the voice (no setup):** open the hosted page, tap ⚙︎, choose *Echo*, then tap "Tap to talk" and speak. It repeats you in Chotu's voice. "▶ Test voice" in settings plays a sample. The first load downloads about 10 MB (the WASM runtime) plus the 1 MB model, then the browser caches it.

**Graydient personas (needs your PC on):** Graydient's chat API sends no CORS headers, so a web page can't call it directly, and a page must never hold your API key. `relay.mjs` runs on your PC, keeps the key, and forwards each message.

```powershell
cd chotu-talk
.\start-phone.ps1 -Persona <your-bot-slug>
```

That starts the relay plus a temporary Cloudflare tunnel and prints a link carrying a one-time token. Open the link on your phone. It works only while the script runs. The persona slug is the bot's name on Graydient.

To use the hosted page instead of the tunnel's own copy, open it with `#relay=<tunnel-url>&t=<token>&persona=<slug>` on the end; the page stores the values and clears the address bar.

**Any OpenAI-compatible endpoint (streams, voice starts before the reply ends):** in settings pick *OpenAI-compatible*, fill in base URL, key and model. The key is kept in this browser only. The endpoint must allow CORS.

## Notes and known limits

- **Pick a fast persona.** Replies from Graydient are not streamed, and the persona's model sets the latency. One test persona took about 9 s per reply, which is too slow for conversation. Give a voice persona a fast, non-thinking model (small "flash"-class or turbo models answer in roughly 1 to 3 s).
- **Graydient's chat API keeps no conversation memory between calls** (`session_id` did not carry context in a quick test with a JSON-style game persona, so treat that as unconfirmed). The page therefore sends the last 6 turns with each message; untick that in settings for personas that keep their own memory or expect a strict input shape.
- The page appends a short "reply in one to three spoken sentences, no emoji" hint to each message (untick to disable).
- Text is cleaned before speaking (markdown, emoji and `*stage directions*` are dropped).
- Phonemes come from eSpeak-NG mapped to the model's phoneme set with the same table the official demo uses. Output was checked by transcribing it with Whisper: clear and accurate on ordinary sentences. Rare names and words may be off.
- Eight voices (US and UK). Voices are 224-float vectors and can be blended, which this page doesn't expose yet.
- Newer builds (v0.5, v0.6) exist; the official demo lists v0.6 with voice cloning, which could give each persona its own voice. Not wired in here.

## Files

- `index.html` — the whole app (no build step).
- `relay.mjs` — Node 18+, no dependencies. `RELAY_TOKEN`, `PORT`, `RELAY_PERSONAS=a,b` (allow-list) are optional env vars. Key comes from `GRAYDIENT_API_KEY` or `~/.graydient/config.json`.
- `start-phone.ps1` — relay + tunnel + link, in one command.

Voice model: Apache-2.0, by KingNish. Phonemizer and runtime are loaded from jsDelivr at run time (eSpeak-NG is GPL, which is why it is loaded rather than bundled).
