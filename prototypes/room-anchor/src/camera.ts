/**
 * Reads a downscaled copy of the WebXR camera image (Raw Camera Access,
 * feature "camera-access") into CPU memory for marker detection.
 *
 * The camera texture is opaque and only valid inside the XR animation frame,
 * so it is drawn into a small framebuffer and read back synchronously. This
 * stalls the GPU pipeline; it runs only a few times per second and only while
 * a marker is being searched for.
 *
 * Not verified on a device yet: the vertical orientation of the camera
 * texture is not specified, so callers try both orientations (see main.ts).
 */

const VS = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 uv;
uniform sampler2D cam;
out vec4 color;
void main() { color = texture(cam, uv); }`;

export interface CameraFrame {
  width: number;
  height: number;
  /** RGBA, rows bottom → top as returned by readPixels. */
  rgba: Uint8Array;
}

export class CameraReader {
  private prog: WebGLProgram;
  private fbo: WebGLFramebuffer;
  private tex: WebGLTexture;
  private w = 0;
  private h = 0;
  private buf = new Uint8Array(0);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    readonly targetWidth = 960,
  ) {
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
    this.fbo = gl.createFramebuffer()!;
    this.tex = gl.createTexture()!;
  }

  private ensureSize(camW: number, camH: number): void {
    const w = Math.min(this.targetWidth, camW);
    const h = Math.round((w * camH) / camW);
    if (w === this.w && h === this.h) return;
    const gl = this.gl;
    this.w = w;
    this.h = h;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    this.buf = new Uint8Array(w * h * 4);
  }

  /** Must be called inside the XR animation frame. Caller resets its renderer's GL state cache afterwards. */
  read(binding: XRWebGLBinding, view: XRView): CameraFrame | null {
    const camera = (view as XRView & { camera?: { width: number; height: number } | null }).camera;
    if (!camera) return null;
    const camTex = (binding as XRWebGLBinding & { getCameraImage(c: unknown): WebGLTexture | null }).getCameraImage(camera);
    if (!camTex) return null;
    const gl = this.gl;
    this.ensureSize(camera.width, camera.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.w, this.h);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, camTex);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'cam'), 0);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, this.buf);
    return { width: this.w, height: this.h, rgba: this.buf };
  }
}

/** Copy with rows reversed (bottom → top becomes top → bottom). */
export function flipRows(src: Uint8Array, width: number, height: number, out?: Uint8ClampedArray): Uint8ClampedArray {
  const row = width * 4;
  const dst = out && out.length === src.length ? out : new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) dst.set(src.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return dst;
}
