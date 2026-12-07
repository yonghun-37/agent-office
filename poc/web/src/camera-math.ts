export interface CameraFrame {
  width: number;
  height: number;
}

export interface CameraPose {
  zoom: number;
  x: number;
  y: number;
}

export function fitCamera(aspect: number, halfWidth: number, halfHeight: number): CameraFrame {
  // Reserve a border on every side, even when width is the limiting dimension.
  const height = 2.08 * Math.max(halfHeight, halfWidth / aspect);
  return { width: height * aspect, height };
}

export function clampCamera(pose: CameraPose, frame: CameraFrame): CameraPose {
  const zoom = Math.max(1, Math.min(4, pose.zoom));
  const travel = (1 - 1 / zoom) / 2;
  const clamp = (offset: number, size: number) =>
    travel === 0 ? 0 : Math.max(-size * travel, Math.min(size * travel, offset));
  return { zoom, x: clamp(pose.x, frame.width), y: clamp(pose.y, frame.height) };
}
