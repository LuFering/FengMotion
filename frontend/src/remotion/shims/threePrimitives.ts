export const useThree = () => ({
  camera: { position: { set: () => {} }, lookAt: () => {} },
  scene: {},
  gl: { toneMapping: 0 },
})

export class Shape {
  moveTo() { return this }
  lineTo() { return this }
  bezierCurveTo() { return this }
  quadraticCurveTo() { return this }
}

export class ExtrudeGeometry {
  constructor(_shape?: any, _options?: any) {}
  center() { return this }
}

export const ACESFilmicToneMapping = 4

export const MathUtils = {
  degToRad: (deg: number) => (deg * Math.PI) / 180,
  lerp: (x: number, y: number, t: number) => x + (y - x) * t,
}
