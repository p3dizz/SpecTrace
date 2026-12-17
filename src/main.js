import * as THREE from 'three';
import { PARTICLE_TIERS, XR_CONFIG } from './config.js';
import { loadSettings, resetSettings, saveSettings } from './storage.js';
import { PerfMonitor } from './perf.js';
import { HandTracker } from './hands.js';
import { ParticleContainer } from './container.js';
import { ParticleSim } from './sim.js';
import { ParticlesRenderer } from './particlesRender.js';
import { PaletteManager } from './palettes.js';
import { SHAPES, ShapeManager } from './shapes.js';
import { EnvironmentManager } from './environments.js';
import { AudioEngine } from './audio.js';
import { WristMenu } from './menu.js';
import { OnboardingManager } from './onboarding.js';
import { DemoModeManager } from './demo.js';

const canvas = document.getElementById('app-canvas');
const overlay = document.getElementById('overlay');
const btnEnterVr = document.getElementById('btn-enter-vr');
const xrStatusEl = document.getElementById('xr-status');
const envSelect = document.getElementById('env-select');
const audioFileInput = document.getElementById('audio-file-input');
const audioFileNameEl = document.getElementById('audio-file-name');
const hud2d = document.getElementById('hud-2d');

const settings = loadSettings();
if (envSelect) {
  envSelect.value = String(settings.environmentIndex);
  envSelect.addEventListener('change', () => {
    settings.environmentIndex = Number(envSelect.value) || 0;
    saveSettings(settings);
  });
}

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFramebufferScaleFactor(XR_CONFIG.framebufferScaleFactor);
renderer.xr.setFoveation(XR_CONFIG.foveation);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.04, 80);
camera.position.set(0, 1.32, 0.25);
camera.lookAt(0, 1.25, -0.58);

const perf = new PerfMonitor();
perf.createHudSprite(scene);

const hands = new HandTracker(scene);
const container = new ParticleContainer(scene);
const sim = new ParticleSim(renderer, 'high');
const particlesRender = new ParticlesRenderer(sim, container.group);
const palettes = new PaletteManager();
const shapes = new ShapeManager(sim.texWidth, sim.texHeight);
const environments = new EnvironmentManager(scene);
const audio = new AudioEngine();
const menu = new WristMenu(scene);
const onboarding = new OnboardingManager(scene);
const demoMode = new DemoModeManager();

const audioData = audio.data;

if (!sim.supportsFloatTargets) {
  console.warn('EXT_color_buffer_float отсутствует, используется HalfFloatType.');
}

let lastShapeKey = '';
let twoFistsHoldTimer = 0;

function applyCurrentShape() {
  const idx = THREE.MathUtils.clamp(settings.shapeIndex, 0, SHAPES.length - 1);
  settings.shapeIndex = idx;
  const key = `${idx}:${settings.shapeContourOnly}:${settings.shapeIs3D}`;
  if (key === lastShapeKey) return;
  lastShapeKey = key;
  if (idx === 0) {
    sim.setShapeTargetTexture(null, false);
  } else {
    const tex = shapes.getTexture(idx, settings.shapeContourOnly, settings.shapeIs3D);
    sim.setShapeTargetTexture(tex, true);
  }
}
applyCurrentShape();

function handleAutoDowngrade() {
  // Priority 1: stable 72/90 FPS. Disable trails first, then step down particle count.
  if (settings.trailsEnabled) {
    settings.trailsEnabled = false;
    menu.dirty = true;
    return;
  }
  if (perf.tier === 'high') {
    perf.setTier('medium');
    sim.setActiveCount(PARTICLE_TIERS.medium.count);
  } else if (perf.tier === 'medium') {
    perf.setTier('low');
    sim.setActiveCount(PARTICLE_TIERS.low.count);
  }
}

const getActiveCam = () => (renderer.xr.isPresenting ? renderer.xr.getCamera() : camera);

const menuActions = {
  playClick: (pitch) => audio.playClick(settings, pitch),
  recenterContainer: () => container.recenter(getActiveCam()),
  getAudioTrackInfo: () => (audio.usingCustomTrack ? audio.customTrackName : 'Процедурный Synthwave'),
  isCustomTrack: () => audio.usingCustomTrack,
  useProceduralMusic: () => {
    audio.useProceduralSynthwave(settings);
    audioFileNameEl.textContent = 'Музыка: процедурный Synthwave';
  },
  restartOnboarding: () => onboarding.restart(),
  resetParticles: () => sim.resetToCube(),
  applyParticleTier: () => applyTierFromSettings(),
  resetAllSettings: () => {
    resetSettings(settings);
    lastShapeKey = '';
    applyCurrentShape();
    applyTierFromSettings();
    container.recenter(getActiveCam());
    sim.resetToCube();
  },
};

function applyTierFromSettings() {
  let targetTier = settings.particleTier;
  if (targetTier === 'auto') {
    targetTier = perf.targetHz < 85 ? 'medium' : 'high';
  }
  if (!PARTICLE_TIERS[targetTier]) targetTier = 'high';
  perf.setTier(targetTier);
  sim.setActiveCount(PARTICLE_TIERS[targetTier].count);
}
applyTierFromSettings();

function performDemoReset() {
  resetSettings(settings);
  settings.demoModeEnabled = true; // Keep Demo Mode active!
  saveSettings(settings);
  lastShapeKey = '';
  applyCurrentShape();
  container.recenter(getActiveCam());
  sim.resetToCube();
  menu.close();
}

// Context loss & resize handling
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  xrStatusEl.textContent = 'WebGL-контекст потерян. Обновите страницу.';
  xrStatusEl.classList.add('error');
  overlay.classList.remove('hidden');
});

window.addEventListener('resize', () => {
  if (!renderer.xr.isPresenting) {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }
});

let currentSession = null;
let didInitialXrRecenter = false;
let xrFrameWaitCount = 0;

async function checkXrSupport() {
  if (!('xr' in navigator)) {
    xrStatusEl.textContent = 'WebXR не поддерживается в этом браузере. Откройте в Meta Quest Browser.';
    xrStatusEl.classList.add('error');
    btnEnterVr.disabled = true;
    return false;
  }
  try {
    const arSupported = await navigator.xr.isSessionSupported('immersive-ar');
    if (arSupported) {
      xrStatusEl.textContent = 'Готово к immersive-ar (Passthrough + Hand Tracking).';
      xrStatusEl.classList.remove('error');
      return true;
    }
    const vrSupported = await navigator.xr.isSessionSupported('immersive-vr');
    if (vrSupported) {
      xrStatusEl.textContent = 'immersive-ar недоступен, будет использован immersive-vr.';
      xrStatusEl.classList.remove('error');
      return true;
    }
    xrStatusEl.textContent = 'Иммерсивная XR-сессия не поддерживается этим устройством.';
    xrStatusEl.classList.add('error');
    btnEnterVr.disabled = true;
    return false;
  } catch (err) {
    xrStatusEl.textContent = `Ошибка проверки WebXR: ${err?.message || err}`;
    xrStatusEl.classList.add('error');
    return false;
  }
}

async function startXrSession() {
  audio.startMusic(settings);
  if (!('xr' in navigator) || currentSession) return;
  try {
    let session = null;
    try {
      session = await navigator.xr.requestSession(XR_CONFIG.sessionMode, {
        requiredFeatures: XR_CONFIG.requiredFeatures,
        optionalFeatures: XR_CONFIG.optionalFeatures,
      });
    } catch {
      session = await navigator.xr.requestSession('immersive-vr', {
        requiredFeatures: XR_CONFIG.requiredFeatures,
        optionalFeatures: XR_CONFIG.optionalFeatures,
      });
    }

    currentSession = session;
    didInitialXrRecenter = false;
    xrFrameWaitCount = 0;
    overlay.classList.add('hidden');

    // Request highest refresh rate & match Spectrance particle tier (Quest 3: 90Hz / 10976, Quest 2: 72Hz / 6912)
    if (typeof session.updateTargetFrameRate === 'function' && session.supportedFrameRates?.length) {
      const maxHz = Math.max(...session.supportedFrameRates);
      try {
        await session.updateTargetFrameRate(maxHz);
      } catch {
        // Ignore if browser locks frame rate
      }
      perf.setTargetHz(maxHz);
      if (settings.particleTier === 'auto') {
        if (maxHz < 85) {
          perf.setTier('medium');
          sim.setActiveCount(PARTICLE_TIERS.medium.count);
        } else {
          perf.setTier('high');
          sim.setActiveCount(PARTICLE_TIERS.high.count);
        }
      }
    }

    session.addEventListener('inputsourceschange', () => {
      hands.onInputSourcesChange(session);
    });
    session.addEventListener('end', () => {
      currentSession = null;
      overlay.classList.remove('hidden');
      xrStatusEl.textContent = 'XR-сессия завершена. Нажмите «Войти в VR» для повторного входа.';
    });

    await renderer.xr.setSession(session);
    hands.onInputSourcesChange(session);
    container.recenter(camera);

    // If headset opened an opaque session (no passthrough), show Astral Cosmos instead of a black void
    if (session.environmentBlendMode === 'opaque' && settings.environmentIndex === 0) {
      settings.environmentIndex = 1;
    }
  } catch (err) {
    xrStatusEl.textContent = `Не удалось запустить WebXR: ${err?.message || err}`;
    xrStatusEl.classList.add('error');
    overlay.classList.remove('hidden');
  }
}

btnEnterVr.addEventListener('click', startXrSession);
const btnClearCache = document.getElementById('btn-clear-cache');
if (btnClearCache) {
  btnClearCache.addEventListener('click', async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {}
    window.location.reload();
  });
}
audioFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) {
    audio.loadCustomFile(file);
    audioFileNameEl.textContent = `Музыка: ${file.name}`;
  }
});
checkXrSupport();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) window.location.reload();
    });
  });
}

let lastTime = performance.now();
let hud2dAccum = 0;
let prevContainerSize = settings.containerSize;
let loopErrorShown = false;

renderer.setAnimationLoop((time, frame) => {
  try {
    const dt = Math.min(0.1, (time - lastTime) * 0.001);
    lastTime = time;
    const timeSec = time * 0.001;

    const xrFrame = frame || renderer.xr.getFrame();
    const refSpace = renderer.xr.isPresenting ? renderer.xr.getReferenceSpace() : null;

    // Recenter container once headset local-floor pose is populated
    if (renderer.xr.isPresenting && xrFrame && !didInitialXrRecenter) {
      xrFrameWaitCount++;
      const xrCam = renderer.xr.getCamera();
      if (xrCam && xrCam.position.y > 0.2 && xrCam.position.lengthSq() < 50) {
        didInitialXrRecenter = true;
        container.recenter(xrCam);
        hands.onInputSourcesChange(currentSession);
      } else if (xrFrameWaitCount > 20) {
        didInitialXrRecenter = true;
      }
    }

    // Fallback sync if Quest hand tracking connects without firing inputsourceschange
    if (currentSession && (!hands.hands.left.connected || !hands.hands.right.connected)) {
      if (currentSession.inputSources && currentSession.inputSources.length > 0) {
        hands.onInputSourcesChange(currentSession);
      }
    }

    hands.update(xrFrame, refSpace, dt, camera, settings);
    const menuInteracting = menu.update(dt, hands, camera, settings, menuActions, timeSec);

    // Swipe left/right cycles shapes (0 = free mode at start of list)
    const swipeDir = hands.hands.right.swipeDir || hands.hands.left.swipeDir;
    if (swipeDir !== 0 && settings.swipeShapesEnabled && !menuInteracting) {
      settings.shapeIndex = (settings.shapeIndex + swipeDir + SHAPES.length) % SHAPES.length;
      saveSettings(settings);
      menu.dirty = true;
      audio.playClick(settings, swipeDir > 0 ? 780 : 540);
    }

    // Two-fists closed in Shape mode -> return to Free mode
    if (settings.shapeIndex > 0 && hands.hands.left.isFistClosed && hands.hands.right.isFistClosed) {
      twoFistsHoldTimer += dt;
      if (twoFistsHoldTimer >= 0.55) {
        settings.shapeIndex = 0;
        twoFistsHoldTimer = 0;
        saveSettings(settings);
        menu.dirty = true;
        audio.playClick(settings, 480);
      }
    } else {
      twoFistsHoldTimer = 0;
    }

    applyCurrentShape();
    shapes.prewarmStep(settings.shapeContourOnly, settings.shapeIs3D);

    const paletteState = palettes.update(dt, settings);
    environments.update(dt, camera, settings, timeSec);
    audio.update(dt, settings, hands);
    container.update(dt, hands, settings, timeSec, menuInteracting);

    if (Math.abs(settings.containerSize - prevContainerSize) > 0.005 && container.grabbingHand === null) {
      prevContainerSize = settings.containerSize;
      saveSettings(settings);
    }

    sim.step(dt, hands, container, settings, audioData, () => {
      settings.shapeIndex = 0;
      saveSettings(settings);
      menu.dirty = true;
    });
    particlesRender.update(settings, camera, container, renderer, audioData, timeSec, paletteState);
    onboarding.update(dt, camera, hands, menu.isOpen, timeSec);
    demoMode.update(dt, hands, settings, performDemoReset);
    perf.update(dt, camera, settings, handleAutoDowngrade);

    hud2dAccum += dt;
    if (hud2dAccum >= 0.25) {
      hud2dAccum = 0;
      hud2d.textContent = `v1.4 | FPS: ${Math.round(perf.fps)} | ${perf.frameTimeMs.toFixed(1)} ms | Частиц: ${sim.activeCount}`;
    }

    renderer.render(scene, camera);
  } catch (err) {
    if (!loopErrorShown) {
      loopErrorShown = true;
      xrStatusEl.textContent = `Ошибка рендера: ${err?.message || err}`;
      xrStatusEl.classList.add('error');
      overlay.classList.remove('hidden');
    }
  }
});
