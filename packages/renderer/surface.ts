import * as T from "three"
import { baseline } from "@av/avatar-format"

export class Surface {
  position: number[] = []
  color: number[] = []
  uv: number[] = []
  triangles: number[] = []
  morphs = baseline.map(() => [] as number[])
  constructor(public moving: boolean) {}
  grid(
    cols: number,
    rows: number,
    tint: string,
    fn: (u: number, v: number, pose: number) => T.Vector3,
    shade?: (pt: T.Vector3, u: number, v: number) => T.Color,
  ) {
    const start = this.position.length / 3,
      base = new T.Color(tint)
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const u = i / cols,
          v = j / rows,
          point = fn(u, v, -1)
        this.position.push(...point.toArray())
        this.color.push(...(shade ? shade(point, u, v) : base).toArray())
        if (this.moving) this.morphs.forEach((xs, p) => xs.push(...fn(u, v, p).sub(point).toArray()))
        if (j < rows && i < cols) {
          const a = start + j * (cols + 1) + i,
            b = a + cols + 1
          this.triangles.push(a, a + 1, b, b, a + 1, b + 1)
        }
      }
  }
}
