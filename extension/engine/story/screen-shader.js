import { makeQuadProgram } from './gl-quad.js';
import { GAME_WIDTH, GAME_HEIGHT } from '../../core/game-screen.js';
import { noteFailure } from '../../core/failures.js';

const VERT = `#version 300 es
in vec2 aPos;
in vec2 aUV;
out highp vec4 vs_INTERP0;
void main() {
  vs_INTERP0 = vec4(aUV, 0.0, 0.0);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

function create(canvas, spec) {
  let gl = null,
    prog = null,
    raf = 0;
  const uniformNames = ['_TimeParameters', ...Object.keys(spec.uniforms)];

  function ensure() {
    if (prog) return true;
    canvas.width = GAME_WIDTH;
    canvas.height = GAME_HEIGHT;
    gl = canvas.getContext('webgl2', { premultipliedAlpha: false, alpha: true, antialias: false });
    if (!gl) {
      noteFailure('シーン演出', spec.label, new Error('WebGL2 を使えません'));
      return false;
    }
    prog = makeQuadProgram(gl, VERT, spec.frag, uniformNames);
    if (!prog) {
      noteFailure('シーン演出', spec.label, new Error('シェーダを組めません'));
      gl = null;
      return false;
    }
    return true;
  }

  function draw(nowMs) {
    if (!canvas.isConnected) return dispose();
    raf = requestAnimationFrame(draw);
    const t = nowMs / 1000;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog.prog);
    gl.uniform4f(prog.uniforms._TimeParameters, t, Math.sin(t), Math.cos(t), 0);
    for (const [name, v] of Object.entries(spec.uniforms)) {
      if (Array.isArray(v)) gl.uniform4f(prog.uniforms[name], v[0], v[1], v[2], v[3]);
      else gl.uniform1f(prog.uniforms[name], v);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, prog.quad);
    gl.enableVertexAttribArray(prog.aPos);
    gl.vertexAttribPointer(prog.aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(prog.aUV);
    gl.vertexAttribPointer(prog.aUV, 2, gl.FLOAT, false, 16, 8);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  function start() {
    if (raf || !ensure()) return;
    canvas.style.display = '';
    raf = requestAnimationFrame(draw);
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    canvas.style.display = 'none';
  }

  function dispose() {
    stop();
    if (gl && prog) {
      gl.deleteProgram(prog.prog);
      gl.deleteBuffer(prog.quad);
    }
    gl = null;
    prog = null;
  }

  canvas.style.display = 'none';
  return { start, stop, dispose };
}

export const screenShader = { create };
