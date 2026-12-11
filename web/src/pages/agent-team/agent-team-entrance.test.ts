import {
  CORE_CAMERA_FOV,
  CORE_CAMERA_Z,
  CORE_RADIUS,
} from './core-mesh-shaders';

jest.mock('three', () => ({}));

import { computeLandingTransform } from './agent-team-entrance';

describe('computeLandingTransform', () => {
  it('将中心类球体 DOM 矩形精确映射到入场相机的投影中心和像素半径', () => {
    const viewportW = 1440;
    const viewportH = 900;
    const cameraZ = 6;
    const discRect = {
      left: 310,
      top: 218,
      width: 464,
      height: 464,
    };

    const { worldX, worldY, scale } = computeLandingTransform(
      discRect,
      viewportW,
      viewportH,
      cameraZ,
    );

    const tanHalfFov = Math.tan((CORE_CAMERA_FOV * Math.PI) / 360);
    const halfH = cameraZ * tanHalfFov;
    const aspect = viewportW / viewportH;

    // 反向投影回屏幕像素坐标，应与 discRect 的几何中心完全重合
    const projectedCx = ((worldX / (halfH * aspect) + 1) / 2) * viewportW;
    const projectedCy = ((1 - worldY / halfH) / 2) * viewportH;
    expect(projectedCx).toBeCloseTo(discRect.left + discRect.width / 2, 5);
    expect(projectedCy).toBeCloseTo(discRect.top + discRect.height / 2, 5);

    // 反向计算球体在 z=0 处的投影像素半径，应与 VoteCoreVisual 完全一致
    const expectedCoreRadiusPx =
      (CORE_RADIUS / (2 * CORE_CAMERA_Z * tanHalfFov)) * discRect.height;
    const entranceRadiusPx =
      ((CORE_RADIUS * scale) / (2 * cameraZ * tanHalfFov)) * viewportH;
    expect(entranceRadiusPx).toBeCloseTo(expectedCoreRadiusPx, 5);
  });
});
