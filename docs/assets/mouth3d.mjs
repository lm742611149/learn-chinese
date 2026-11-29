// mouth3d.mjs — 3D talking head for the mouth-shape popover (loaded on demand by mouth.js).
// TalkingHead (MIT) + a CC0 MPFB avatar; we feed it our own pinyin-derived visemes.
import { TalkingHead } from "https://cdn.jsdelivr.net/npm/@met4citizen/talkinghead@1.8.2/modules/talkinghead.mjs";

let head = null, stage = null, ready = null;
const LEVEL = { aa: 1, O: 1, U: 1, PP: 1, FF: 1, I: 0.9, E: 0.9, sil: 0 };

export function mount(host, avatarUrl) {
  if (!stage) {
    stage = document.createElement("div");
    stage.className = "pm-3d-stage";
  }
  host.appendChild(stage);
  if (!ready) {
    head = new TalkingHead(stage, {
      ttsEndpoint: "", lipsyncModules: [], lipsyncLang: "en",
      cameraView: "head",
      cameraRotateEnable: false, cameraPanEnable: false, cameraZoomEnable: false,
      modelFPS: 30, avatarIdleEyeContact: 0.6, avatarSpeakingEyeContact: 0.9,
      // keep the head still: the camera is locked on the mouth
      modelMovementFactor: 0, avatarIdleHeadMove: 0, avatarSpeakingHeadMove: 0,
      avatarIgnoreCamera: true,   // "look at camera" goes wrong when the camera sits at the mouth
      lightAmbientIntensity: 1.3, lightDirectIntensity: 14
    });
    ready = head.showAvatar({ url: avatarUrl, body: "F", avatarMood: "neutral", lipsyncLang: "en" })
      .then(() => {
        // close-up on the mouth: TalkingHead clamps the camera at 2 m by default
        head.controls.minDistance = 0.05;
        head.setView("head", { cameraX: -0.6, cameraY: -0.55, cameraDistance: -1.25 });
        return head;
      });
  } else if (head) {
    head.onResize && head.onResize();
  }
  return ready;
}

// visemes: [{v:"aa", t:ms, d:ms}], muted: reader.js is already playing the word
export async function speak(mp3Url, buildVisemes, muted) {
  const h = await ready;
  const ab = await (await fetch(mp3Url)).arrayBuffer();
  const audio = await h.audioCtx.decodeAudioData(ab);
  const durMs = audio.duration * 1000;
  const vis = buildVisemes(durMs);
  h.setMixerGain(muted ? 0 : 1);
  if (h.audioCtx.state === "suspended") await h.audioCtx.resume();
  // Build the animation ourselves instead of speakAudio(visemes), which caps
  // every mouth shape at 60% — fine for chatting, too subtle for teaching.
  const anim = vis.map((x) => ({
    template: { name: "viseme" },
    ts: [x.t - (2 * x.d) / 3, x.t + x.d / 2, x.t + x.d + x.d / 2],
    vs: { ["viseme_" + x.v]: [null, LEVEL[x.v] || 0.85, 0] }
  }));
  h.speechQueue.push({ audio, anim, isRaw: true });
  h.startSpeaking();
  return durMs;
}
