export class LatencyChart {
  constructor(canvasId, providers) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext("2d");
    this.providers = providers;
    this.maxPoints = 60;
    this.Y_CLAMP = 200;
    this.hiddenProviders = new Set();
    this.history = providers.map(() => []);
    this.padding = { top: 22, right: 16, bottom: 24, left: 48 };
    this._resize();
    window.addEventListener("resize", () => this._resize());
  }
  _resize() {
    const dpr = window.devicePixelRatio || 1;
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = this.width * dpr;
    this.canvas.height = this.height * dpr;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.scale(dpr, dpr);
    this.draw();
  }
  pushValues(values) {
    for (let i = 0; i < this.providers.length; i++) {
      this.history[i].push(values[i]);
      if (this.history[i].length > this.maxPoints) this.history[i].shift();
    }
    this.draw();
  }
  toggleProvider(index) {
    if (this.hiddenProviders.has(index)) this.hiddenProviders.delete(index);
    else this.hiddenProviders.add(index);
    this.draw();
  }
  reset() {
    this.history = this.providers.map(() => []);
    this.draw();
  }
  draw() {
    const ctx = this.ctx;
    const { top, right, bottom, left } = this.padding;
    const w = this.width,
      h = this.height;
    const plotW = w - left - right,
      plotH = h - top - bottom;
    ctx.clearRect(0, 0, w, h);
    let rawMax = 0;
    for (let i = 0; i < this.providers.length; i++) {
      if (this.hiddenProviders.has(i)) continue;
      for (const v of this.history[i]) {
        if (v !== null && v > rawMax) rawMax = v;
      }
    }
    let useClamping = rawMax >= this.Y_CLAMP - 10;
    let yMax;
    if (rawMax <= 0) yMax = 50;
    else if (useClamping) yMax = this.Y_CLAMP;
    else yMax = Math.ceil((rawMax * 1.2) / 5) * 5;
    const style = getComputedStyle(document.documentElement);
    const gridColor = style.getPropertyValue("--chart-grid").trim();
    const textColor = style.getPropertyValue("--chart-text").trim();
    const gridLines = 5;
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    ctx.fillStyle = textColor;
    ctx.font = '600 10px "Outfit", sans-serif';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= gridLines; i++) {
      const y = top + (plotH / gridLines) * i;
      const val = Math.round(yMax - (yMax / gridLines) * i);
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(w - right, y);
      ctx.stroke();
      ctx.fillText(`${val}`, left - 6, y);
    }
    ctx.setLineDash([]);
    if (useClamping) {
      ctx.fillStyle = style.getPropertyValue("--error").trim();
      ctx.font = 'bold 9px "Outfit", sans-serif';
      ctx.textAlign = "left";
      ctx.fillText(`▲ CLAMPED AT ${this.Y_CLAMP}MS`, left + 4, top + 10);
    }
    const totalSamples = this.maxPoints;
    const xStep = plotW / Math.max(totalSamples - 1, 1);
    for (let i = 0; i < this.providers.length; i++) {
      if (this.hiddenProviders.has(i)) continue;
      const data = this.history[i];
      if (data.length < 1) continue;
      const color = this.providers[i].color;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      const startOffset = totalSamples - data.length;
      ctx.beginPath();
      let firstValid = true;
      const fillPts = [];
      const overflowPts = [];
      for (let j = 0; j < data.length; j++) {
        if (data[j] === null) {
          firstValid = true;
          continue;
        }
        const x = left + (startOffset + j) * xStep;
        const clampedVal = Math.min(data[j], yMax);
        const y = top + plotH - (clampedVal / yMax) * plotH;
        if (firstValid) {
          ctx.moveTo(x, y);
          firstValid = false;
        } else ctx.lineTo(x, y);
        fillPts.push({ x, y });
        if (data[j] > yMax) overflowPts.push({ x, y });
      }
      ctx.stroke();
      if (fillPts.length > 0) {
        const last = fillPts[fillPts.length - 1];
        ctx.beginPath();
        ctx.arc(last.x, last.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
      for (const pt of overflowPts) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 6);
        ctx.lineTo(pt.x - 4, pt.y);
        ctx.lineTo(pt.x + 4, pt.y);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
}
