import { describe, it, expect } from 'vitest';
import { clientToImageCoords } from '../viewport';

describe('clientToImageCoords', () => {
  const baseStage = { left: 100, top: 50, width: 600, height: 400 };

  it('maps 1x unmirrored center pixel accurately', () => {
    const coord = clientToImageCoords({
      clientX: 400, // stage center
      clientY: 250,
      stageRect: baseStage,
      baseWidth: 600,
      baseHeight: 400,
      imageWidth: 600,
      imageHeight: 400,
      zoom: 1,
      panX: 0,
      panY: 0,
      isMirrored: false,
    });
    expect(coord.inBounds).toBe(true);
    expect(coord.x).toBe(300);
    expect(coord.y).toBe(200);
  });

  it('handles horizontal mirroring', () => {
    const coord = clientToImageCoords({
      clientX: 160, // 60px from left edge -> x = 60 unmirrored -> 600 - 60 = 540 mirrored
      clientY: 150, // 100px from top
      stageRect: baseStage,
      baseWidth: 600,
      baseHeight: 400,
      imageWidth: 600,
      imageHeight: 400,
      zoom: 1,
      panX: 0,
      panY: 0,
      isMirrored: true,
    });
    expect(coord.inBounds).toBe(true);
    expect(coord.x).toBe(540);
    expect(coord.y).toBe(100);
  });

  it('handles zoom and pan offsets', () => {
    // Zoom 2x, pan (+100, -50). Clicking at stage center (400, 250) means:
    // localX = (400 - 400 - 100)/2 + 300 = 250
    // localY = (250 - 250 - (-50))/2 + 200 = 225
    const coord = clientToImageCoords({
      clientX: 400,
      clientY: 250,
      stageRect: baseStage,
      baseWidth: 600,
      baseHeight: 400,
      imageWidth: 600,
      imageHeight: 400,
      zoom: 2,
      panX: 100,
      panY: -50,
      isMirrored: false,
    });
    expect(coord.inBounds).toBe(true);
    expect(coord.x).toBe(250);
    expect(coord.y).toBe(225);
  });

  it('handles CSS scaling where baseWidth != imageWidth', () => {
    const coord = clientToImageCoords({
      clientX: 250, // 150px from left of 300px-wide CSS canvas -> 50% -> 400px in 800px image
      clientY: 150,
      stageRect: { left: 100, top: 50, width: 300, height: 200 },
      baseWidth: 300,
      baseHeight: 200,
      imageWidth: 800,
      imageHeight: 600,
      zoom: 1,
      panX: 0,
      panY: 0,
      isMirrored: false,
    });
    expect(coord.inBounds).toBe(true);
    expect(coord.x).toBe(400);
    expect(coord.y).toBe(300);
  });

  it('reports out-of-bounds clicks while clamping x/y', () => {
    const coord = clientToImageCoords({
      clientX: 50,
      clientY: 20,
      stageRect: baseStage,
      baseWidth: 600,
      baseHeight: 400,
      imageWidth: 600,
      imageHeight: 400,
      zoom: 1,
      panX: 0,
      panY: 0,
      isMirrored: false,
    });
    expect(coord.inBounds).toBe(false);
    expect(coord.x).toBe(0);
    expect(coord.y).toBe(0);
  });
});
