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
