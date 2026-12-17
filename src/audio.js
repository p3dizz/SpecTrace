export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.analyser = null;
    this.freqData = null;

    this.isStarted = false;
    this.isPlayingMusic = false;
    this.usingCustomTrack = false;
    this.customTrackName = '';
    this.customAudioEl = null;
    this.customSource = null;

    // Procedural synthwave scheduler
    this._schedulerTimer = null;
    this._stepIndex = 0;
    this._nextStepTime = 0;
    this._padOscs = [];

    // Particle shimmer sound
    this._shimmerGain = null;
    this._shimmerFilter = null;

    this.data = { bass: 0, mid: 0, treble: 0 };
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.78;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

      this.musicGain.connect(this.analyser);
      this.analyser.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this._initShimmerNode();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.isStarted = true;
    return true;
  }

  _initShimmerNode() {
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const out = noiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      out[i] = (b0 + b1 + b2 + white * 0.01) * 0.6;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;

    this._shimmerFilter = this.ctx.createBiquadFilter();
    this._shimmerFilter.type = 'bandpass';
    this._shimmerFilter.frequency.value = 620;
    this._shimmerFilter.Q.value = 1.6;

    this._shimmerGain = this.ctx.createGain();
    this._shimmerGain.gain.value = 0;

    src.connect(this._shimmerFilter);
    this._shimmerFilter.connect(this._shimmerGain);
    this._shimmerGain.connect(this.sfxGain);
    src.start();
  }

  startMusic(settings) {
    if (!this.ensureContext()) return;
    this.musicGain.gain.setTargetAtTime(settings.musicEnabled ? settings.musicVolume : 0, this.ctx.currentTime, 0.08);
    if (this.usingCustomTrack && this.customAudioEl) {
      if (settings.musicEnabled && this.customAudioEl.paused) {
        this.customAudioEl.play().catch(() => {});
      }
      this.isPlayingMusic = settings.musicEnabled;
      return;
    }
    if (!this._schedulerTimer && settings.musicEnabled) {
      this._startProceduralSynthwave();
    }
    this.isPlayingMusic = settings.musicEnabled;
  }

  _startProceduralSynthwave() {
    if (!this.ctx) return;
    this._stopProceduralSynthwave();
    this._nextStepTime = this.ctx.currentTime + 0.05;
    this._stepIndex = 0;

    // Warm synthwave pad chord progression (Dm9 -> Bbmaj7 -> Gm7 -> Asus4)
    const chords = [
      [146.83, 220.0, 261.63, 329.63],
      [116.54, 174.61, 220.0, 293.66],
      [98.0, 174.61, 233.08, 293.66],
      [110.0, 164.81, 220.0, 293.66],
    ];
    const arpRoots = [73.42, 58.27, 49.0, 55.0]; // D2, Bb1, G1, A1
    const arpOffsets = [1, 1.5, 2, 3, 2, 1.5, 2.5, 3];
    const stepDur = 60 / 82 / 2; // 82 BPM eighth notes

    const scheduleStep = () => {
      if (!this.ctx || this.usingCustomTrack || !this.isPlayingMusic) return;
      const now = this.ctx.currentTime;
      while (this._nextStepTime < now + 0.25) {
        const t = this._nextStepTime;
        const bar = Math.floor(this._stepIndex / 16) % chords.length;
        const stepInBar = this._stepIndex % 16;

        // Play warm pad chord on bar start
        if (stepInBar === 0) {
          this._playPadChord(chords[bar], t, stepDur * 15.5);
        }

        // Soft sub-bass & analog arp
        const root = arpRoots[bar];
        if (stepInBar % 2 === 0) {
          this._playNote(root, 'sawtooth', t, stepDur * 1.4, 0.14, 380);
        }
        const arpFreq = root * 2 * arpOffsets[this._stepIndex % arpOffsets.length];
        this._playNote(arpFreq, 'triangle', t, stepDur * 0.85, 0.08, 1200 + 500 * Math.sin(this._stepIndex * 0.3));

        this._nextStepTime += stepDur;
        this._stepIndex++;
      }
    };

    this._schedulerTimer = window.setInterval(scheduleStep, 80);
  }

  _playPadChord(freqs, startTime, duration) {
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, startTime);
    filter.frequency.linearRampToValueAtTime(1100, startTime + duration * 0.5);
    filter.frequency.linearRampToValueAtTime(480, startTime + duration);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.045, startTime + duration * 0.28);
    gain.gain.linearRampToValueAtTime(0.0001, startTime + duration);

    filter.connect(gain);
    gain.connect(this.musicGain);

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, startTime);
      osc.detune.setValueAtTime((Math.random() - 0.5) * 14, startTime);
      osc.connect(filter);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.05);
    }
  }

  _playNote(freq, type, startTime, duration, peakGain, cutoff) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(140, cutoff * 0.35), startTime + duration);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  _stopProceduralSynthwave() {
    if (this._schedulerTimer) {
      clearInterval(this._schedulerTimer);
      this._schedulerTimer = null;
    }
  }

  loadCustomFile(file) {
    if (!file) return;
    this.ensureContext();
    this._stopProceduralSynthwave();

    if (this.customAudioEl) {
      this.customAudioEl.pause();
      URL.revokeObjectURL(this.customAudioEl.src);
    }

    const url = URL.createObjectURL(file);
    const audioEl = new Audio(url);
    audioEl.loop = true;
    audioEl.crossOrigin = 'anonymous';

    if (this.customSource) {
      try { this.customSource.disconnect(); } catch {}
    }
    this.customSource = this.ctx.createMediaElementSource(audioEl);
    this.customSource.connect(this.musicGain);
    this.customAudioEl = audioEl;
    this.usingCustomTrack = true;
    this.customTrackName = file.name;
  }

  useProceduralSynthwave(settings) {
    if (this.customAudioEl) {
      this.customAudioEl.pause();
    }
    this.usingCustomTrack = false;
    this.customTrackName = '';
    if (settings.musicEnabled && this.isStarted) {
      this._startProceduralSynthwave();
    }
  }

  playClick(settings, pitch = 680) {
    if (!settings.sfxEnabled || !this.ensureContext()) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, t);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.35, t + 0.045);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.08, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);

    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  update(dt, settings, hands) {
    if (!this.ctx || !this.isStarted) return;

    const targetMusicGain = settings.musicEnabled ? settings.musicVolume : 0;
    this.musicGain.gain.setTargetAtTime(targetMusicGain, this.ctx.currentTime, 0.06);

    if (settings.musicEnabled && !this.isPlayingMusic) {
      this.startMusic(settings);
    } else if (!settings.musicEnabled && this.isPlayingMusic) {
      this.isPlayingMusic = false;
      if (this.customAudioEl) this.customAudioEl.pause();
      this._stopProceduralSynthwave();
    }

    // FFT analysis -> bass / mid / treble
    if (this.analyser && settings.musicEnabled) {
      this.analyser.getByteFrequencyData(this.freqData);
      const avgRange = (start, end) => {
        let sum = 0;
        for (let i = start; i < end; i++) sum += this.freqData[i];
        return sum / ((end - start) * 255);
      };
      const b = avgRange(0, 8);
      const m = avgRange(8, 36);
      const tr = avgRange(36, 96);
      this.data.bass += (b - this.data.bass) * Math.min(1, dt * 14);
      this.data.mid += (m - this.data.mid) * Math.min(1, dt * 14);
      this.data.treble += (tr - this.data.treble) * Math.min(1, dt * 14);
    } else {
      this.data.bass *= 0.85;
      this.data.mid *= 0.85;
      this.data.treble *= 0.85;
    }

    // Soft particle shimmer/rustle when gathering a fist orb
    if (this._shimmerGain && this._shimmerFilter) {
      const fistSum = (hands.hands.left.fistValue * hands.hands.left.strength) +
        (hands.hands.right.fistValue * hands.hands.right.strength);
      const spd = hands.hands.left.palmVel.length() + hands.hands.right.palmVel.length();
      const targetShimmer = settings.sfxEnabled ? Math.min(0.032, fistSum * 0.018 + spd * 0.004) : 0;
      this._shimmerGain.gain.setTargetAtTime(targetShimmer, this.ctx.currentTime, 0.08);
      this._shimmerFilter.frequency.setTargetAtTime(420 + fistSum * 460 + spd * 120, this.ctx.currentTime, 0.08);
    }
  }
}
