#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Re-generate sentence audio together with word timings for the speaking
practice (assets/speak.js).

    python3 gen_marks.py hsk1-apples-and-rice hsk2-xxx   # chosen readings
    python3 gen_marks.py --all                           # every reading

For each sentence this writes BOTH
    media/audio/<slug>/<i>.mp3     (overwrites: timings must match the audio)
    media/audio/<slug>/<i>.json    [[word, start_ms, dur_ms], ...]
The mp3 is regenerated because TTS output isn't byte-identical between runs,
so old audio + new timings would drift. Same voice as gen_audio.py.
Readings that already have every .json are skipped (use --force to redo).
"""
import asyncio
import json
import os
import sys

import edge_tts

VOICE = "zh-CN-XiaoxiaoNeural"
ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "media", "audio")
sem = asyncio.Semaphore(6)


async def gen(text, mp3, js):
    async with sem:
        for attempt in range(3):
            try:
                marks, chunks = [], []
                c = edge_tts.Communicate(text, VOICE, boundary="WordBoundary")
                async for ch in c.stream():
                    if ch["type"] == "audio":
                        chunks.append(ch["data"])
                    elif ch["type"] == "WordBoundary":
                        marks.append([ch["text"], round(ch["offset"] / 10000),
                                      round(ch["duration"] / 10000)])
                if not chunks:
                    raise RuntimeError("no audio")
                with open(mp3, "wb") as f:
                    f.write(b"".join(chunks))
                with open(js, "w", encoding="utf-8") as f:
                    json.dump(marks, f, ensure_ascii=False, separators=(",", ":"))
                return 1
            except Exception:
                await asyncio.sleep(2 * (attempt + 1))
    print("FAILED:", mp3, text[:24], file=sys.stderr)
    return 0


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    force = "--force" in sys.argv
    tdir = os.path.join(ROOT, "content", "texts")
    slugs = (sorted(f[:-5] for f in os.listdir(tdir) if f.endswith(".json"))
             if "--all" in sys.argv else args)
    if not slugs:
        sys.exit(__doc__)
    jobs = []
    for slug in slugs:
        t = json.load(open(os.path.join(tdir, slug + ".json"), encoding="utf-8"))
        d = os.path.join(OUT, slug)
        os.makedirs(d, exist_ok=True)
        for i, s in enumerate(t["sentences"]):
            js = os.path.join(d, f"{i}.json")
            if os.path.exists(js) and not force:
                continue
            text = "".join(tok[0] for tok in s["t"])
            jobs.append(gen(text, os.path.join(d, f"{i}.mp3"), js))
    print(f"{len(jobs)} sentences to (re)generate")

    async def run():
        return await asyncio.gather(*jobs)
    done = asyncio.run(run()) if jobs else []
    print(f"done: {sum(done)} / {len(jobs)}")


if __name__ == "__main__":
    main()
