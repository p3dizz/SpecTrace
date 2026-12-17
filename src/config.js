export const APP_VERSION = '1.3.0';
export const STORAGE_KEY = 'spectrace_settings_v3';
export const ONBOARDING_STORAGE_KEY = 'spectrace_onboarding_done_v1';

// 112 * 98 = 10976 (Quest 3 / 90 Hz)
// 96 * 72  = 6912  (Quest 2 / 72 Hz)
// 64 * 64  = 4096  (fallback low tier)
export const PARTICLE_TIERS = {
  high: { texWidth: 112, texHeight: 98, count: 10976, label: '10 976 (Quest 3)' },
  medium: { texWidth: 96, texHeight: 72, count: 6912, label: '6 912 (Quest 2)' },
  low: { texWidth: 64, texHeight: 64, count: 4096, label: '4 096 (Эконом)' },
};

// Optional manual override (null = auto-detect by refresh rate / GPU)
export const MANUAL_PARTICLE_TIER_OVERRIDE = null;

// 3D Density grid packed into 2D atlas: 24^3 = 13824 cells, 4x6 tiles of 24x24 = 96x144
export const DENSITY_GRID = {
  size: 24,
  tilesX: 4,
  tilesY: 6,
  width: 96,
  height: 144,
};

export const SIM_CONFIG = {
  fixedDt: 1 / 90,
  maxSubsteps: 3,
  maxFrameDt: 0.05,
  maxSpeed: 4.5,
  corePressureRadius: 0.065,
  wallRestitution: 0.45,
  wallMargin: 0.025,
  shatterRecoverySeconds: 1.5,
  trailFrames: 4, // 0 = head, 1..3 = tail echoes
};

export const XR_CONFIG = {
  sessionMode: 'immersive-ar',
  requiredFeatures: ['local-floor'],
  optionalFeatures: ['hand-tracking', 'layers'],
  framebufferScaleFactor: 1.0,
  foveation: 1.0,
  targetFrameRateQuest3: 90,
  targetFrameRateQuest2: 72,
  handLossFadeSeconds: 0.15,
};

export const GESTURE_CONFIG = {
  // Normalized fingertip-to-palm distance relative to hand size (wrist -> middle_mcp)
  fistOpenRatio: 1.55,
  fistClosedRatio: 0.85,
  fistLowPassAlpha: 0.28,
  velocityLowPassAlpha: 0.35,
  // Burst detection: rapid decrease in fist value
  burstDropRateThreshold: 2.8, // fist units per second
  burstMinPreviousFist: 0.52,
  burstCooldownSeconds: 0.45,
  // Pinch (thumb tip <-> index tip)
  pinchEngageDist: 0.026,
  pinchReleaseDist: 0.042,
  // Swipe (open flat palm horizontal flick)
  swipeMaxFist: 0.32,
  swipeMinSpeed: 1.15, // m/s
  swipeMinDistance: 0.14, // m
  swipeMaxVerticalRatio: 0.65,
  swipeCooldownSeconds: 0.6,
  swipeFollowAttenuationSeconds: 0.38,
  // Double clap (Demo mode reset)
  clapDistance: 0.095,
  clapMinApproachSpeed: 0.75,
  clapWindowSeconds: 0.85,
  clapCooldownSeconds: 2.0,
};

export const CONTAINER_CONFIG = {
  defaultPos: [0, 1.25, -0.58],
  defaultSize: 0.52,
  minSize: 0.22,
  maxSize: 3.4,
  grabFaceMargin: 0.085,
  inertiaScale: 0.9,
  angularInertiaScale: 0.55,
  maxInertialAccel: 22.0,
};

export const PERF_CONFIG = {
  rollingWindowSeconds: 1.0,
  lowFpsRatioThreshold: 0.86, // below 86% of targetHz triggers downgrade
  downgradeHoldSeconds: 2.2,
  recoveryHoldSeconds: 8.0,
};

export const DEFAULT_SETTINGS = {
  // Physics & Gestures
  cohesion: 0.52,
  ambient: 0.35,
  damping: 0.35,
  orbSwirl: 0.45,
  orbVolume: 0.065,
  fistSensitivity: 0.6,
  fistPullForce: 1.0,
  burstForce: 1.0,
  handRadius: 0.24,
  sculptMode: false,

  // Hand Follow & Gravity
  handFollowEnabled: true,
  handFollowStrength: 0.68,
  handFollowRadius: 0.22,
  gravityEnabled: false,
  gravityStrength: 0.35,

  // Shapes
  shapeIndex: 0, // 0 = free mode
  shapeContourOnly: false,
  shapeIs3D: true,
  shapeHoldStrength: 0.65,
  shapeScale: 0.78,
  shapeBreath: 0.35,
  swipeShapesEnabled: true,
  swipeSpeedThreshold: 1.15,
  swipeCooldown: 0.6,
  noReassembleAfterBurst: false,

  // Colors & Palettes
  colorModeIndex: 5, // Spectrum: rich multi-color shimmer out of the box
  paletteIndex: 2,   // Аврора
  colorDriftEnabled: true,
  colorDriftSpeed: 0.45,
  autoCyclePalettes: false,
  autoCycleInterval: 12,
  hueShift: 0.0,
  saturation: 1.15,
  brightness: 1.05,
  glowIntensity: 1.0,
  particleSize: 0.9,
  spriteShape: 0, // 0 soft circle, 1 crisp circle, 2 star, 3 square
  trailsEnabled: false,

  // Space & Container
  containerStyle: 2, // 0 Forcefield, 1 Invisible, 2 Thin Corner Frame (default clean), 3 Soft Glow
  containerSize: 0.52,
  containerLocked: false,
  snowglobeInertia: 1.0,
  environmentIndex: 0, // 0 Passthrough, 1 Cosmos, 2 Synth Horizon, 3 Sanctuary, 4 Black Void

  // Audio
  musicEnabled: true,
  musicVolume: 0.45,
  audioReactivity: 0.6,
  sfxEnabled: true,

  // System
  menuWristSide: 'left', // 'left' | 'right'
  particleTier: 'auto', // 'auto' | 'high' | 'medium' | 'low'
  demoModeEnabled: false,
  demoTimeoutSeconds: 25,
  showFpsOverlay: false,
};

export const JOINT_NAMES = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  'index-finger-metacarpal',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-metacarpal',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-metacarpal',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
];

export const JOINT_INDICES = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_TIP: 9,
  MIDDLE_MCP: 10,
  MIDDLE_TIP: 14,
  RING_TIP: 19,
  PINKY_MCP: 20,
  PINKY_TIP: 24,
};
