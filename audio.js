// 轻量 WebAudio 合成音效：无外部素材、默认音量克制、可整体静音。
// 无法播放（无 AudioContext / 未解锁 / 无音频设备）时静默降级，不影响游戏逻辑。
export class SoundEngine {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.ctx = null;
    this.master = null;
    this.lastPlayed = Object.create(null);
    this.volume = 0.5;
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.015);
    }
  }

  unlock() {
    if (typeof window === 'undefined') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      if (!this.ctx) {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.enabled ? this.volume : 0;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch (_) {
      this.ctx = null;
      this.master = null;
    }
  }

  throttled(name, ms) {
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (this.lastPlayed[name] && now - this.lastPlayed[name] < ms) return true;
    this.lastPlayed[name] = now;
    return false;
  }

  tone(freq, duration, type = 'sine', gain = 0.05, delay = 0, glideTo = null) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, glideTo), t0 + duration);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  }

  noise(duration, gain = 0.04, delay = 0, lowpass = 1600) {
    const ctx = this.ctx;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = lowpass;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime + delay);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(ctx.currentTime + delay);
  }

  play(name) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || !this.master) return;
    try {
      switch (name) {
        case 'fire':
          if (this.throttled('fire', 95)) return;
          this.tone(620, 0.045, 'triangle', 0.022, 0, 260);
          break;
        case 'kill':
          if (this.throttled('kill', 80)) return;
          this.noise(0.09, 0.035, 0, 1100);
          this.tone(210, 0.08, 'triangle', 0.03, 0, 130);
          break;
        case 'buy':
          this.tone(392, 0.08, 'triangle', 0.055);
          this.tone(523, 0.1, 'triangle', 0.05, 0.065);
          break;
        case 'upgrade':
          this.tone(440, 0.07, 'triangle', 0.05);
          this.tone(587, 0.08, 'triangle', 0.05, 0.06);
          this.tone(784, 0.11, 'triangle', 0.045, 0.12);
          break;
        case 'build':
          this.noise(0.11, 0.045, 0, 700);
          this.tone(150, 0.14, 'sine', 0.06, 0.02, 96);
          break;
        case 'repair':
          this.tone(330, 0.07, 'triangle', 0.05);
          this.tone(440, 0.1, 'triangle', 0.05, 0.07);
          break;
        case 'wallHit':
          if (this.throttled('wallHit', 130)) return;
          this.noise(0.08, 0.035, 0, 520);
          break;
        case 'alarm':
          this.tone(720, 0.14, 'square', 0.035);
          this.tone(570, 0.18, 'square', 0.035, 0.17);
          break;
        case 'deny':
          this.tone(170, 0.11, 'square', 0.028, 0, 120);
          break;
        case 'win':
          this.tone(523, 0.15, 'triangle', 0.06);
          this.tone(659, 0.15, 'triangle', 0.055, 0.13);
          this.tone(784, 0.15, 'triangle', 0.055, 0.26);
          this.tone(1047, 0.32, 'triangle', 0.05, 0.39);
          break;
        case 'lose':
          this.tone(392, 0.2, 'sine', 0.055);
          this.tone(330, 0.22, 'sine', 0.05, 0.18);
          this.tone(262, 0.36, 'sine', 0.05, 0.38);
          break;
        case 'draw':
          this.tone(440, 0.16, 'sine', 0.045);
          this.tone(440, 0.2, 'sine', 0.04, 0.18);
          break;
        default:
          break;
      }
    } catch (_) {
      // 音频环境异常不影响游戏。
    }
  }
}
