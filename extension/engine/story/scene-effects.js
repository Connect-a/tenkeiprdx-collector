import { createVfxPlayer } from '../render/vfx/index.js';
import { vfxAssets } from './vfx-assets.js';
import { scenarioUi } from './scenario-ui.js';
import { screenShader } from './screen-shader.js';
import { concentratedLineShader, noiseFilterShader } from './screen-effect-shaders.js';
import { assetRefs } from '../../data/asset-refs.js';
import { unityMesh as MESH_MOD } from '../../unity/mesh.js';
import { GAME_WIDTH } from '../../core/game-screen.js';
import { noteFailure } from '../../core/failures.js';
import { SCENE_FX as FX } from './scene-model.js';

const VFX_DEFAULT_MS = {
  11: 1000,
  12: 1083,
  13: 1100,
  14: 1100,
  15: 600,
  16: 900,
  17: 1017,
  18: 1350,
};
const SHAKE_STRENGTH = { 6: 12.5, 7: 25, 8: 50 };
const FLASH_COLOR = { [FX.whiteFlash]: '#fff', [FX.redFlash]: '#ff0000' };
const EYE_CATCH = { inState: 'MoveCutInLoop', outState: 'MoveCutOut', cameraPos: [0, 0, 101], waitMsWhenNegative: 2000 };
const BAND_SPRITE = 'img_adventure_text_bg';
const BAND_HEIGHT = 100;
const BAND_COLOR = '#000';

function create(deps) {
  const els = deps.els || {};
  const readBundle = deps.readBundle;
  const getEp = deps.getEp || (() => null);

  function flash(fx, color, dur) {
    if (!fx) return;
    const half = dur / 2;
    fx.style.background = color;
    fx.style.transition = 'none';
    fx.style.opacity = '0';
    requestAnimationFrame(() => {
      fx.style.transition = 'opacity ' + half + 'ms ease-out';
      fx.style.opacity = '1';
      setTimeout(() => {
        fx.style.transition = 'opacity ' + half + 'ms ease-out';
        fx.style.opacity = '0';
      }, half);
    });
  }
  function shake(el, strengthRef, dur) {
    if (!el) return;
    const scale = (el.clientWidth || GAME_WIDTH) / GAME_WIDTH;
    el.classList.remove('fxShake');
    void el.offsetWidth;
    el.style.setProperty('--tps', (strengthRef * scale).toFixed(2) + 'px');
    el.style.setProperty('--tpsd', dur + 'ms');
    el.classList.add('fxShake');
    setTimeout(() => el.classList.remove('fxShake'), dur);
  }

  function createScreenEffect(show, onDispose) {
    let isHeld = false,
      timer = 0;
    const apply = () => show(isHeld || !!timer);
    return {
      hold(on) {
        isHeld = !!on;
        apply();
      },
      playFor(ms) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = 0;
          apply();
        }, Math.max(0, ms));
        apply();
      },
      cancel() {
        if (timer) clearTimeout(timer);
        timer = 0;
        isHeld = false;
        apply();
      },
      dispose() {
        this.cancel();
        if (onDispose) onDispose();
      },
    };
  }
  function createShaderEffect(canvas, spec) {
    const sh = canvas ? screenShader.create(canvas, spec) : null;
    if (!sh) return createScreenEffect(() => {});
    const show = (on) => {
      if (on) sh.start();
      else sh.stop();
    };
    return createScreenEffect(show, () => sh.dispose());
  }
  const line = createShaderEffect(els.lineLayer, concentratedLineShader);
  const noise = createShaderEffect(els.noiseLayer, noiseFilterShader);

  const bandEls = [els.bandTop, els.bandBottom].filter(Boolean);
  function fitBandHeight() {
    const h = BAND_HEIGHT / (globalThis.devicePixelRatio || 1) + 'px';
    for (const el of bandEls) el.style.height = h;
  }
  let hasBandArt = false;
  async function paintBand() {
    if (hasBandArt) return;
    hasBandArt = true;
    let sp = null;
    try {
      const atlas = await scenarioUi.loadStage('adventureUi');
      sp = atlas && atlas.get(BAND_SPRITE);
    } catch (e) {
      noteFailure('シーン演出', '帯の素材', e);
    }
    const cv = sp ? scenarioUi.composeSlicedCanvas(sp, GAME_WIDTH, BAND_HEIGHT) : null;
    if (!cv) {
      hasBandArt = false;
      return;
    }
    const ctx = cv.getContext('2d');
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = BAND_COLOR;
    ctx.fillRect(0, 0, cv.width, cv.height);
    const url = cv.toDataURL('image/png');
    for (const el of bandEls) el.style.backgroundImage = 'url(' + url + ')';
  }
  const band = createScreenEffect((on) => {
    if (on) {
      fitBandHeight();
      paintBand();
    }
    for (const el of bandEls) el.classList.toggle('show', on);
  });
  const timedScreen = { [FX.band]: band, [FX.line]: line, [FX.noise]: noise };

  let vfxPlayer = null,
    vfxGen = 0;
  function playVfx(code, dur, speed) {
    if (!els.vfxLayer) return;
    if (!vfxPlayer) vfxPlayer = createVfxPlayer(els.vfxLayer);
    const d = Number.isFinite(dur) && dur > 0 ? dur : VFX_DEFAULT_MS[code] || 700;
    const gen = vfxGen;
    vfxAssets
      .loadVfxByCode(code)
      .then((r) => {
        if (r && r.bytes && vfxPlayer && gen === vfxGen) vfxPlayer.play({ bytes: r.bytes, texByMatPid: r.texByMatPid }, Math.max(120, d), { speed: Number(speed) > 0 ? Number(speed) : 1 });
      })
      .catch((e) => noteFailure('シーン演出', '一時VFX', e));
  }
  let ambientPlayer = null,
    ambientKey = null;
  async function applyAmbient(key) {
    key = key || null;
    if (key === ambientKey) return;
    ambientKey = key;
    if (ambientPlayer) ambientPlayer.stop();
    if (!key) return;
    let res = null;
    try {
      res = await vfxAssets.loadVfxByKey(key);
    } catch (e) {
      noteFailure('シーン演出', '常駐VFX', e);
    }
    if (!res || !res.bytes || ambientKey !== key) return;
    if (!ambientPlayer) {
      if (!els.ambientLayer) return;
      ambientPlayer = createVfxPlayer(els.ambientLayer);
    }
    ambientPlayer.play({ bytes: res.bytes, texByMatPid: res.texByMatPid }, Infinity, { loop: true });
  }
  let eyeCatchPlayer = null,
    eyeCatchTimer = 0,
    eyeCatchGen = 0;
  function cancelEyeCatch() {
    eyeCatchGen++;
    if (eyeCatchTimer) clearTimeout(eyeCatchTimer);
    eyeCatchTimer = 0;
    if (eyeCatchPlayer) eyeCatchPlayer.stop();
  }
  function getEyeCatchWaitMs(dur) {
    if (!Number.isFinite(dur)) return 0;
    if (dur < 0) return EYE_CATCH.waitMsWhenNegative;
    return dur;
  }
  function playEyeCatch(dur) {
    if (!els.eyeCatchLayer) return;
    cancelEyeCatch();
    const gen = eyeCatchGen;
    vfxAssets
      .loadVfxByCode(FX.eyeCatch)
      .then((r) => {
        if (!r || !r.bytes || gen !== eyeCatchGen) return;
        if (!eyeCatchPlayer) eyeCatchPlayer = createVfxPlayer(els.eyeCatchLayer);
        const placeOf = () => ({ pos: EYE_CATCH.cameraPos, yaw: 0 });
        eyeCatchPlayer.play({ bytes: r.bytes, texByMatPid: r.texByMatPid, state: EYE_CATCH.inState, placeOf }, Infinity);
        eyeCatchTimer = setTimeout(() => {
          if (gen !== eyeCatchGen || !eyeCatchPlayer.playState(EYE_CATCH.outState)) return;
          eyeCatchTimer = setTimeout(() => {
            eyeCatchTimer = 0;
            if (gen === eyeCatchGen) eyeCatchPlayer.stop();
          }, eyeCatchPlayer.getStateDuration(EYE_CATCH.outState) * 1000);
        }, getEyeCatchWaitMs(dur));
      })
      .catch((e) => noteFailure('シーン演出', 'アイキャッチ', e));
  }
  async function applyInsert(ins) {
    const insertEl = els.insertEl;
    if (!insertEl) return;
    if (!ins) {
      insertEl.style.display = 'none';
      return;
    }
    const ep = getEp();
    const path = ep && ep.cg && (ep.cg[ins.img] || ep.cg[String(ins.img)]);
    let cv = null;
    if (path) {
      try {
        const b = await readBundle(path);
        cv = b && MESH_MOD.decodeLargestTextureCanvas(b);
      } catch (e) {
        noteFailure('シーン演出', '挿入CG', e);
      }
    }
    if (!cv) {
      insertEl.style.display = 'none';
      return;
    }
    insertEl.src = cv.toDataURL();
    insertEl.style.left = (ins.x || 0) + 'px';
    insertEl.style.top = (ins.y || 0) + 'px';
    insertEl.style.display = '';
  }

  let lastFxIdx = -1;
  const unknownFxWarned = new Set();
  function playTimed(ef, frameNo) {
    const code = ef.code;
    if (code === FX.stop) {
      for (const s of Object.values(timedScreen)) s.cancel();
      return;
    }
    if (FLASH_COLOR[code]) return flash(els.fxLayer, FLASH_COLOR[code], Math.max(120, ef.dur || 300));
    if (SHAKE_STRENGTH[code]) return shake(els.shakeEl, SHAKE_STRENGTH[code], Math.max(120, ef.dur || 500));
    if (timedScreen[code]) return timedScreen[code].playFor(ef.dur);
    if (code === FX.eyeCatch) return playEyeCatch(ef.dur);
    if (assetRefs.getScenarioVfxName(code)) return playVfx(code, ef.dur);
    if (!unknownFxWarned.has(code)) {
      unknownFxWarned.add(code);
      console.warn('[tp] 未対応の演出コード', code, 'frame=', frameNo);
    }
  }
  function playFrameEffect(fr, idx) {
    const held = fr.heldFx || {};
    band.hold(!!held.band);
    line.hold(!!held.line);
    noise.hold(!!held.noise);
    if (els.shakeEl) els.shakeEl.classList.remove('fxShake');
    if (els.fxLayer) {
      els.fxLayer.style.transition = 'none';
      els.fxLayer.style.opacity = '0';
    }
    if (lastFxIdx === idx) return;
    lastFxIdx = idx;
    for (const ef of fr.effects || []) playTimed(ef, fr && fr.i);
  }

  function reset() {
    vfxGen++;
    if (vfxPlayer) vfxPlayer.stop();
    if (ambientPlayer) ambientPlayer.stop();
    cancelEyeCatch();
    ambientKey = null;
    if (els.insertEl) els.insertEl.style.display = 'none';
    for (const s of Object.values(timedScreen)) s.cancel();
    lastFxIdx = -1;
  }
  function dispose() {
    reset();
    for (const s of Object.values(timedScreen)) s.dispose();
    for (const p of [vfxPlayer, ambientPlayer, eyeCatchPlayer])
      try {
        if (p && p.dispose) p.dispose();
      } catch (e) {
        noteFailure('シーン演出', 'VFX破棄', e);
      }
    vfxPlayer = null;
    ambientPlayer = null;
    eyeCatchPlayer = null;
  }
  return { playFrameEffect, applyAmbient, applyInsert, reset, dispose };
}

export const sceneEffects = { create };
