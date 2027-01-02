// Procedural test presets for the Reduction Linocut Studio

// Preset 1: Mountain Sunset
export const drawSampleImage = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.6);
  skyGrad.addColorStop(0, '#1a2a6c');
  skyGrad.addColorStop(0.5, '#b21f1f');
  skyGrad.addColorStop(1, '#fdbb2d');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height * 0.6);

  ctx.fillStyle = '#FFF5C0';
  ctx.beginPath();
  ctx.arc(width * 0.5, height * 0.45, width * 0.12, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#4a2545';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.6);
  ctx.lineTo(width * 0.3, height * 0.35);
  ctx.lineTo(width * 0.65, height * 0.6);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1b1b2f';
  ctx.beginPath();
  ctx.moveTo(width * 0.25, height * 0.6);
  ctx.lineTo(width * 0.7, height * 0.28);
  ctx.lineTo(width, height * 0.6);
  ctx.closePath();
  ctx.fill();

  const landGrad = ctx.createLinearGradient(0, height * 0.6, 0, height);
  landGrad.addColorStop(0, '#0f3443');
  landGrad.addColorStop(1, '#34e89e');
  ctx.fillStyle = landGrad;
  ctx.fillRect(0, height * 0.6, width, height * 0.4);
};

// Preset 2: Ocean Wave Contour
export const drawWaveImage = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#f4ecd8');
  sky.addColorStop(0.5, '#e8d4b8');
  sky.addColorStop(1, '#c27d38');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#b72a2a';
  ctx.beginPath();
  ctx.arc(width * 0.75, height * 0.4, width * 0.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#2c5d63';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.65);
  ctx.quadraticCurveTo(width * 0.25, height * 0.45, width * 0.5, height * 0.65);
  ctx.quadraticCurveTo(width * 0.75, height * 0.85, width, height * 0.6);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1e3843';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.75);
  ctx.quadraticCurveTo(width * 0.3, height * 0.5, width * 0.6, height * 0.75);
  ctx.quadraticCurveTo(width * 0.85, height * 0.95, width, height * 0.7);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#faf6ed';
  ctx.beginPath();
  ctx.arc(width * 0.3, height * 0.52, width * 0.04, 0, Math.PI * 2);
  ctx.arc(width * 0.35, height * 0.54, width * 0.03, 0, Math.PI * 2);
  ctx.arc(width * 0.25, height * 0.55, width * 0.035, 0, Math.PI * 2);
  ctx.fill();
};

// Preset 3: Foggy Pine Forest
export const drawForestImage = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#101820');
  sky.addColorStop(0.6, '#2c3e50');
  sky.addColorStop(1, '#86a8e7');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#fbfbfb';
  ctx.beginPath();
  ctx.arc(width * 0.2, height * 0.25, width * 0.07, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#4b6584';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.55);
  ctx.lineTo(width * 0.4, height * 0.38);
  ctx.lineTo(width * 0.8, height * 0.6);
  ctx.lineTo(width, height * 0.5);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1e272e';
  for (let x = 0; x < width; x += 40) {
    const treeH = height * 0.3 + (x % 3) * 30;
    ctx.beginPath();
    ctx.moveTo(x - 25, height * 0.8);
    ctx.lineTo(x, height * 0.8 - treeH);
    ctx.lineTo(x + 25, height * 0.8);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#0f171e';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.75);
  ctx.lineTo(width * 0.6, height * 0.68);
  ctx.lineTo(width, height * 0.8);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();
};

// Preset 4: Practice Project — A Pear in Sunlight (Watercolor Crash Course Section 11)
export const drawPearInSunlightImage = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
) => {
  // Warm sunlit cotton backdrop + cool tabletop plane
  const wallGrad = ctx.createLinearGradient(0, 0, width, height * 0.72);
  wallGrad.addColorStop(0, '#fcf8ee');
  wallGrad.addColorStop(0.55, '#f2e8d4');
  wallGrad.addColorStop(1, '#dce3ec');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, width, height * 0.72);

  const tableGrad = ctx.createLinearGradient(0, height * 0.68, width, height);
  tableGrad.addColorStop(0, '#e9dfc9');
  tableGrad.addColorStop(0.5, '#d5cab4');
  tableGrad.addColorStop(1, '#b8b2a9');
  ctx.fillStyle = tableGrad;
  ctx.fillRect(0, height * 0.68, width, height * 0.32);

  const cx = width * 0.45;
  const baseY = height * 0.76;

  // Connected cool violet-blue cast shadow extending to the right (light from upper-left)
  const castGrad = ctx.createRadialGradient(
    cx + width * 0.14,
    baseY + height * 0.02,
    width * 0.04,
    cx + width * 0.18,
    baseY + height * 0.03,
    width * 0.34
  );
  castGrad.addColorStop(0, 'rgba(54, 52, 92, 0.78)');
  castGrad.addColorStop(0.55, 'rgba(79, 86, 128, 0.48)');
  castGrad.addColorStop(1, 'rgba(79, 86, 128, 0)');
  ctx.fillStyle = castGrad;
  ctx.beginPath();
  ctx.ellipse(cx + width * 0.15, baseY + height * 0.02, width * 0.31, height * 0.095, 0.08, 0, Math.PI * 2);
  ctx.fill();

  // Pear silhouette path
  const drawPearPath = () => {
    ctx.beginPath();
    ctx.moveTo(cx, height * 0.21);
    ctx.bezierCurveTo(
      cx + width * 0.09,
      height * 0.21,
      cx + width * 0.11,
      height * 0.37,
      cx + width * 0.18,
      height * 0.48
    );
    ctx.bezierCurveTo(
      cx + width * 0.25,
      height * 0.60,
      cx + width * 0.22,
      height * 0.79,
      cx + width * 0.01,
      height * 0.79
    );
    ctx.bezierCurveTo(
      cx - width * 0.21,
      height * 0.79,
      cx - width * 0.24,
      height * 0.60,
      cx - width * 0.16,
      height * 0.47
    );
    ctx.bezierCurveTo(
      cx - width * 0.09,
      height * 0.36,
      cx - width * 0.08,
      height * 0.21,
      cx,
      height * 0.21
    );
    ctx.closePath();
  };

  ctx.save();
  drawPearPath();
  ctx.clip();

  // Sunlit yellow-green base wash
  const bodyGrad = ctx.createRadialGradient(
    cx - width * 0.09,
    height * 0.46,
    width * 0.02,
    cx + width * 0.04,
    height * 0.56,
    width * 0.32
  );
  bodyGrad.addColorStop(0, '#fff9d6');
  bodyGrad.addColorStop(0.24, '#e6dc52');
  bodyGrad.addColorStop(0.58, '#9ab53b');
  bodyGrad.addColorStop(0.84, '#4e632b');
  bodyGrad.addColorStop(1, '#6f7c4a'); // subtle reflected light on far right rim!
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, width, height);

  // Warm rose/sienna blush charged into the sunlit cheek
  const cheekGrad = ctx.createRadialGradient(
    cx - width * 0.05,
    height * 0.61,
    width * 0.01,
    cx - width * 0.04,
    height * 0.61,
    width * 0.14
  );
  cheekGrad.addColorStop(0, 'rgba(208, 78, 42, 0.78)');
  cheekGrad.addColorStop(0.55, 'rgba(218, 124, 52, 0.42)');
  cheekGrad.addColorStop(1, 'rgba(218, 124, 52, 0)');
  ctx.fillStyle = cheekGrad;
  ctx.fillRect(0, 0, width, height);

  // Cool violet-indigo core shadow along right curve
  const coreGrad = ctx.createRadialGradient(
    cx + width * 0.11,
    height * 0.60,
    width * 0.02,
    cx + width * 0.09,
    height * 0.59,
    width * 0.18
  );
  coreGrad.addColorStop(0, 'rgba(46, 38, 86, 0.62)');
  coreGrad.addColorStop(0.65, 'rgba(58, 62, 102, 0.28)');
  coreGrad.addColorStop(1, 'rgba(58, 62, 102, 0)');
  ctx.fillStyle = coreGrad;
  ctx.fillRect(0, 0, width, height);

  // Crisp reserved paper highlight on upper-left shoulder
  ctx.fillStyle = '#fffef8';
  ctx.beginPath();
  ctx.ellipse(cx - width * 0.075, height * 0.49, width * 0.032, height * 0.055, -0.35, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Dark woody stem (Cream/Butter Burnt Sienna + Ultramarine accent)
  ctx.strokeStyle = '#3b2618';
  ctx.lineWidth = Math.max(3, width * 0.014);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, height * 0.22);
  ctx.quadraticCurveTo(cx + width * 0.015, height * 0.14, cx + width * 0.045, height * 0.11);
  ctx.stroke();
};
