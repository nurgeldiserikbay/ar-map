/**
 * Reads a downscaled copy of the WebXR camera image (Raw Camera Access,
 * feature "camera-access") into CPU memory for marker detection.
 *
 * The camera texture is opaque and only valid inside the XR animation frame,
 * so it is drawn into a small framebuffer first. Two ways to get the pixels:
 *  - `read` (sync): readPixels into client memory. Blocks the JS thread until
 *    the GPU has finished every queued command: a visible hitch on slow GPUs.
 *  - `request` + `poll` (async, default): readPixels into a pixel-pack buffer
 *    (PBO) plus a fence; a later frame copies the bytes out once the fence has
 *    signalled, so the main thread never waits for the GPU. The image is one
 *    or more frames old, so the view pose and projection of the frame it was
 *    taken in are kept with it.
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

/** What a pending async read carries along: whatever the caller needs to interpret the image later. */
export interface PendingRead<T> {
  sync: WebGLSync;
  width: number;
  height: number;
  meta: T;
  requestedAt: number;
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

  /** Draw the camera texture into the small framebuffer. Returns false when no camera image is available. */
  private draw(binding: XRWebGLBinding, view: XRView): boolean {
    const camera = (view as XRView & { camera?: { width: number; height: number } | null }).camera;
    if (!camera) return false;
    const camTex = (binding as XRWebGLBinding & { getCameraImage(c: unknown): WebGLTexture | null }).getCameraImage(camera);
    if (!camTex) return false;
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
    return true;
  }

  /** Sync read. Must be called inside the XR animation frame. Caller resets its renderer's GL state cache afterwards. */
  read(binding: XRWebGLBinding, view: XRView): CameraFrame | null {
    if (!this.draw(binding, view)) return null;
    const gl = this.gl;
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, this.buf);
    return { width: this.w, height: this.h, rgba: this.buf };
  }

  private pbo: WebGLBuffer | null = null;
  private pboBytes = 0;
  private pending: PendingRead<unknown> | null = null;

  get readPending(): boolean {
    return this.pending !== null;
  }

  /**
   * Start an async read (inside the XR frame). Ignored while one is pending.
   * Caller resets its renderer's GL state cache afterwards.
   */
  request<T>(binding: XRWebGLBinding, view: XRView, meta: T, now: number): boolean {
    if (this.pending) return false;
    if (!this.draw(binding, view)) return false;
    const gl = this.gl;
    const bytes = this.w * this.h * 4;
    if (!this.pbo || this.pboBytes !== bytes) {
      if (this.pbo) gl.deleteBuffer(this.pbo);
      this.pbo = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
      this.pboBytes = bytes;
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return false;
    gl.flush();
    this.pending = { sync, width: this.w, height: this.h, meta, requestedAt: now };
    return true;
  }

  /**
   * Non-blocking: if the pending read has completed, copy it into `out`
   * (length ≥ w·h·4; rows bottom → top) and return its size and meta.
   */
  poll<T>(out: (bytes: number) => Uint8Array): { width: number; height: number; rgba: Uint8Array; meta: T; requestedAt: number } | null {
    const p = this.pending;
    if (!p) return null;
    const gl = this.gl;
    const st = gl.clientWaitSync(p.sync, 0, 0);
    if (st === gl.TIMEOUT_EXPIRED) return null;
    gl.deleteSync(p.sync);
    this.pending = null;
    if (st === gl.WAIT_FAILED) return null;
    const bytes = p.width * p.height * 4;
    const dst = out(bytes);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, dst, 0, bytes);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return { width: p.width, height: p.height, rgba: dst, meta: p.meta as T, requestedAt: p.requestedAt };
  }

  dispose(): void {
    const gl = this.gl;
    if (this.pending) gl.deleteSync(this.pending.sync);
    this.pending = null;
    if (this.pbo) gl.deleteBuffer(this.pbo);
    gl.deleteFramebuffer(this.fbo);
    gl.deleteTexture(this.tex);
    gl.deleteProgram(this.prog);
  }
}

/** Copy with rows reversed (bottom → top becomes top → bottom). */
export function flipRows(src: Uint8Array, width: number, height: number, out?: Uint8ClampedArray): Uint8ClampedArray {
  const row = width * 4;
  const dst = out && out.length === src.length ? out : new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) dst.set(src.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return dst;
}
