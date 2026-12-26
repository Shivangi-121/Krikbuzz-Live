import type { CricketAudioEventType } from './commentaryQueue';

/**
 * Original, zero-copyright Web Audio API stadium sound synthesizer.
 *
 * Generates:
 * - Subtle looping stadium crowd ambience (band-pass filtered noise)
 * - SIX celebration: rising crowd roar + dual-tone stadium horn/hooter
 * - FOUR celebration: crowd cheer + bright boundary horn
 * - WICKET celebration: sharp wooden stump-rattle click + dramatic sting + crowd roar
 * - MATCH_WIN / MILESTONE: uplifting stadium brass chord fanfare
 *
 * Requires explicit user gesture (`unlock()`) to respect browser autoplay policies.
 */
export class StadiumAudioEngine {
  private ctx: AudioContext | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceSource: AudioBufferSourceNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private unlocked = false;
  private masterMuted = false;
  private crowdVolume = 0.25;
  private effectsVolume = 0.6;
  private ambienceEnabled = false;
  private sfxEnabled = true;

  public get isUnlocked(): boolean {
    return this.unlocked && this.ctx?.state === 'running';
  }

  public async unlock(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this.noiseBuffer = this.createPinkNoiseBuffer(this.ctx, 3);
      this.unlocked = this.ctx.state === 'running';
      if (this.ambienceEnabled && !this.masterMuted) {
        this.startAmbienceLoop();
      }
      return this.unlocked;
    } catch {
      return false;
    }
  }

  public applySettings(settings: {
    masterMuted: boolean;
    ambienceEnabled: boolean;
    sfxEnabled: boolean;
    crowdVolume: number;
    effectsVolume: number;
  }): void {
    this.masterMuted = settings.masterMuted;
    this.ambienceEnabled = settings.ambienceEnabled;
    this.sfxEnabled = settings.sfxEnabled;
    this.crowdVolume = Math.max(0, Math.min(1, settings.crowdVolume));
    this.effectsVolume = Math.max(0, Math.min(1, settings.effectsVolume));

    if (!this.ctx || !this.unlocked) return;

    if (this.masterMuted || !this.ambienceEnabled) {
      this.stopAmbienceLoop();
    } else if (!this.ambienceSource) {
      this.startAmbienceLoop();
    } else if (this.ambienceGain) {
      this.ambienceGain.gain.setTargetAtTime(this.crowdVolume * 0.14, this.ctx.currentTime, 0.15);
    }
  }

  public playEvent(type: CricketAudioEventType): void {
    if (!this.isUnlocked || !this.ctx || this.masterMuted || !this.sfxEnabled) return;

    switch (type) {
      case 'SIX':
        this.playCrowdBurst(2.2, this.crowdVolume * 0.55);
        this.playHorn([349.23, 440, 523.25], 0.9, this.effectsVolume * 0.22); // F major stadium hooter
        break;
      case 'FOUR':
        this.playCrowdBurst(1.4, this.crowdVolume * 0.42);
        this.playHorn([523.25, 659.25], 0.45, this.effectsVolume * 0.18); // Bright boundary horn
        break;
      case 'WICKET':
        this.playStumpRattle(this.effectsVolume * 0.45);
        this.playHorn([220, 207.65], 0.55, this.effectsVolume * 0.18); // Dramatic sting
        this.playCrowdBurst(2.4, this.crowdVolume * 0.6);
        break;
      case 'MATCH_WIN':
      case 'CENTURY':
        this.playCrowdBurst(2.8, this.crowdVolume * 0.65);
        this.playHorn([523.25, 659.25, 783.99], 1.1, this.effectsVolume * 0.2);
        break;
      case 'FIFTY':
      case 'INNINGS_END':
      case 'MAIDEN':
        this.playCrowdBurst(1.2, this.crowdVolume * 0.35);
        break;
      default:
        break;
    }
  }

  public dispose(): void {
    this.stopAmbienceLoop();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.unlocked = false;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = ctx.sampleRate * seconds;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.08) * 1.4));
    }
    return buffer;
  }

  private startAmbienceLoop(): void {
    if (!this.ctx || !this.noiseBuffer || this.ambienceSource) return;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.9;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.001;
    gain.gain.setTargetAtTime(this.crowdVolume * 0.14, this.ctx.currentTime, 0.35);

    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start();

    this.ambienceSource = src;
    this.ambienceGain = gain;
  }

  private stopAmbienceLoop(): void {
    if (this.ambienceSource) {
      try {
        this.ambienceSource.stop();
        this.ambienceSource.disconnect();
      } catch {
        // Ignore already stopped nodes
      }
      this.ambienceSource = null;
    }
    this.ambienceGain = null;
  }

  private playCrowdBurst(durationSec: number, peakGain: number): void {
    if (!this.ctx || !this.noiseBuffer || peakGain <= 0.001) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(650, now);
    filter.frequency.exponentialRampToValueAtTime(1150, now + 0.25);
    filter.frequency.exponentialRampToValueAtTime(520, now + durationSec);
    filter.Q.value = 0.7;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + durationSec + 0.05);
  }

  private playHorn(frequencies: number[], durationSec: number, peakGain: number): void {
    if (!this.ctx || peakGain <= 0.001) return;
    const now = this.ctx.currentTime;

    const masterGain = this.ctx.createGain();
    masterGain.gain.setValueAtTime(0.001, now);
    masterGain.gain.linearRampToValueAtTime(peakGain, now + 0.04);
    masterGain.gain.setValueAtTime(peakGain * 0.85, now + durationSec * 0.65);
    masterGain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    const lowpass = this.ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 1800;
    masterGain.connect(lowpass).connect(this.ctx.destination);

    for (const freq of frequencies) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(masterGain);
      osc.start(now);
      osc.stop(now + durationSec + 0.05);
    }
  }

  private playStumpRattle(peakGain: number): void {
    if (!this.ctx || peakGain <= 0.001) return;
    const now = this.ctx.currentTime;

    // Two quick woody clicks imitating bails/stumps
    for (const offset of [0, 0.055]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(980, now + offset);
      osc.frequency.exponentialRampToValueAtTime(220, now + offset + 0.06);
      gain.gain.setValueAtTime(peakGain, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.065);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    }
  }
}
