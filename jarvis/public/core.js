// El núcleo: esfera de partículas, anillos y espectro en un canvas 2D.
// Los anillos muestran datos: el de marcas son los segundos del reloj y el arco
// exterior, lo que falta del temporizador más próximo.
const TAU = Math.PI * 2;
const COUNT = 900;
const BARS = 120;
const MOODS = {
  //          giro  aspereza  brillo
  idle:      [0.12, 0.03, 0.55],
  listening: [0.25, 0.10, 0.85],
  thinking:  [1.30, 0.16, 0.80],
  speaking:  [0.35, 0.12, 1.00],
};

export class Core {
  state = "idle";
  level = 0; // 0..1, volumen de la voz
  timer = null; // fracción restante, o null
  fps = 0;

  constructor(canvas, anchor) {
    this.canvas = canvas;
    this.anchor = anchor;
    this.ctx = canvas.getContext("2d");
    this.calm = matchMedia("(prefers-reduced-motion: reduce)");
    this.mood = [...MOODS.idle];
    this.smooth = 0;
    this.spin = 0;
    this.born = performance.now();
    this.last = this.born;
    this.points = Array.from({ length: COUNT }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / COUNT;
      const r = Math.sqrt(1 - y * y);
      const a = i * Math.PI * (3 - Math.sqrt(5));
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    });
    this.recolor();
    new ResizeObserver(() => this.resize()).observe(document.body);
    this.resize();
    requestAnimationFrame((t) => this.frame(t));
  }

  recolor() {
    const hex = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    this.rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");
  }

  resize() {
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = innerWidth * this.dpr;
    this.canvas.height = innerHeight * this.dpr;
  }

  frame(now) {
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;
    const k = 1 - Math.exp(-dt * 4);
    MOODS[this.state].forEach((v, i) => (this.mood[i] += (v - this.mood[i]) * k));
    this.smooth += (this.level - this.smooth) * (1 - Math.exp(-dt * 14));
    this.spin += dt * this.mood[0] * (this.calm.matches ? 0.15 : 1);
    this.draw(now / 1000, Math.min((now - this.born) / 1500, 1));
    requestAnimationFrame((t) => this.frame(t));
  }

  arc(r, from, to, width, alpha) {
    const c = this.ctx;
    c.beginPath();
    c.arc(0, 0, r, from, to);
    c.lineWidth = width;
    c.strokeStyle = `rgba(${this.rgb},${alpha})`;
    c.stroke();
  }

  draw(t, birth) {
    const c = this.ctx;
    const [, rough, glow] = this.mood;
    const lv = this.smooth;
    const open = 1 - (1 - birth) ** 3;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, innerWidth, innerHeight);
    const box = this.anchor.getBoundingClientRect();
    if (box.width) this.box = box;
    if (!this.box) return;
    const { left, top, width, height } = this.box;
    const R = Math.min(width, height - 44) * 0.46;
    if (R < 20) return;
    c.translate(left + width / 2, top + (height - 30) / 2);
    c.globalCompositeOperation = "lighter";

    // Halo
    const g = c.createRadialGradient(0, 0, 0, 0, 0, R * 1.25);
    g.addColorStop(0, `rgba(${this.rgb},${0.30 * glow + lv * 0.25})`);
    g.addColorStop(0.35, `rgba(${this.rgb},${0.09 * glow})`);
    g.addColorStop(1, `rgba(${this.rgb},0)`);
    c.fillStyle = g;
    c.fillRect(-R * 1.25, -R * 1.25, R * 2.5, R * 2.5);

    // Esfera
    const cy = Math.cos(this.spin), sy = Math.sin(this.spin);
    const cx = Math.cos(0.42), sx = Math.sin(0.42);
    const sphere = R * 0.5 * open;
    c.fillStyle = `rgb(${this.rgb})`;
    const w = this.calm.matches ? 0 : t;
    for (const [x, y, z] of this.points) {
      const wave = Math.sin(x * 5 + w * 1.7) + Math.sin(y * 6 - w * 2.1) + Math.sin(z * 5 + w * 1.3);
      const d = sphere * (1 + wave * (rough * 0.5 + lv * 0.13));
      const x1 = x * cy + z * sy;
      const z1 = z * cy - x * sy;
      const y1 = y * cx - z1 * sx;
      const depth = (z1 * cx + y * sx + 1) / 2;
      const s = 0.7 + depth * 1.7;
      c.globalAlpha = (0.08 + depth * depth * 0.85) * (0.45 + glow * 0.55) * open;
      c.fillRect(x1 * d - s / 2, y1 * d - s / 2, s, s);
    }
    c.globalAlpha = 1;

    // Espectro de voz
    c.beginPath();
    for (let i = 0; i < BARS; i++) {
      const a = (i / BARS) * TAU;
      const n = Math.abs(Math.sin(i * 0.9 + w * 6) * Math.sin(i * 0.37 - w * 4));
      const r0 = R * 0.68, r1 = r0 + R * (0.008 + lv * 0.17 * n) * open;
      c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    }
    c.lineWidth = 1.6;
    c.strokeStyle = `rgba(${this.rgb},${0.35 + lv * 0.6})`;
    c.stroke();

    // Anillos segmentados
    const s = this.spin;
    for (let i = 0; i < 3; i++) this.arc(R * 0.62, s * 1.6 + (i * TAU) / 3, s * 1.6 + (i * TAU) / 3 + 1.5 * open, 1, 0.45);
    this.arc(R * 0.87, -s, -s + 2.3 * open, 5, 0.32);
    this.arc(R * 0.87, -s + 2.6, -s + 2.6 + 0.9 * open, 5, 0.7 * glow);
    this.arc(R * 0.87, -s + 4.0, -s + 4.0 + 1.6 * open, 1, 0.5);

    // Segundos
    const d = new Date();
    const sec = d.getSeconds() + (this.calm.matches ? 0 : d.getMilliseconds() / 1000);
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * TAU - Math.PI / 2;
      const r0 = R * 0.955, r1 = R * (i % 5 ? 0.975 : 0.995);
      c.beginPath();
      c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      c.lineWidth = i % 5 ? 1 : 2;
      c.strokeStyle = `rgba(${this.rgb},${(i <= sec ? 0.85 : 0.2) * open})`;
      c.stroke();
    }

    // Temporizador
    if (this.timer != null) this.arc(R * 1.045, -Math.PI / 2, -Math.PI / 2 + TAU * this.timer, 3, 0.95);
    else this.arc(R * 1.045, 0, TAU * open, 1, 0.12);

    c.globalCompositeOperation = "source-over";
  }
}
