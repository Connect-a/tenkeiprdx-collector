import { gameShaders } from '../shaders/game-shaders.js';
import { buildGameUniforms } from '../game-shader-util.js';

const COMMON_GLSL = [
  'vec3 tpLinearToSrgb(vec3 c){',
  '  vec3 hi = pow(abs(c), vec3(0.416666657)) * 1.05499995 - 0.0549999997;',
  '  vec3 lo = c * 12.9232101;',
  '  return mix(hi, lo, step(c, vec3(0.00313080009)));',
  '}',
  'vec3 tpRgbToHsv(vec3 c){',
  '  vec4 K = vec4(0.0, -0.333333, 0.666667, -1.0);',
  '  vec4 P = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));',
  '  vec4 Q = mix(vec4(P.xyw, c.r), vec4(c.r, P.yzx), step(P.x, c.r));',
  '  float D = Q.x - min(Q.w, Q.y);',
  '  return vec3(Q.z + (Q.w - Q.y) / (6.0 * D), D / Q.x, Q.x);',
  '}',
  'vec3 tpHsvToRgb(vec3 c){',
  '  vec3 ramp = clamp(abs(fract(c.xxx + vec3(1.0, 0.666667, 0.333333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);',
  '  return (1.0 + c.y * (ramp - 1.0)) * c.z;',
  '}',
  'float tpWrapHue(float h, float deg){',
  '  float v = abs(h) + deg * 0.002778;',
  '  v = (v > 1.0) ? v - 1.0 : v;',
  '  return (v < 0.0) ? v + 1.0 : v;',
  '}',
  'float tpSmooth(float x){ return x * x * (3.0 - 2.0 * x); }',
  'float tpMod289(float x){',
  '  float s = step(0.0, x) * 2.0 - 1.0;',
  '  return fract(x * (0.00346020772 * s)) * (289.0 * s);',
  '}',
  'vec2 tpGradientDir(vec2 p){',
  '  p = vec2(tpMod289(p.x), tpMod289(p.y));',
  '  float x = tpMod289((p.x * 34.0 + 1.0) * p.x) + p.y;',
  '  x = tpMod289((x * 34.0 + 1.0) * x);',
  '  x = fract(x * 0.024390243) * 2.0 - 1.0;',
  '  return normalize(vec2(x - floor(x + 0.5), abs(x) - 0.5));',
  '}',
  'float tpGradientNoise(vec2 p){',
  '  vec2 ip = floor(p);',
  '  vec2 fp = fract(p);',
  '  float d00 = dot(tpGradientDir(ip), fp);',
  '  float d01 = dot(tpGradientDir(ip + vec2(0.0, 1.0)), fp - vec2(0.0, 1.0));',
  '  float d10 = dot(tpGradientDir(ip + vec2(1.0, 0.0)), fp - vec2(1.0, 0.0));',
  '  float d11 = dot(tpGradientDir(ip + vec2(1.0, 1.0)), fp - vec2(1.0, 1.0));',
  '  vec2 fade = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);',
  '  return mix(mix(d00, d01, fade.y), mix(d10, d11, fade.y), fade.x) + 0.5;',
  '}',
  'float tpLavaRim(float power){',
  '  float ndv = dot(normalize(vTpUnityNormal), normalize(vTpObjectView));',
  '  float f = clamp((pow(abs(ndv), 3.3499999) - 0.217637643) * 1.03999996 + 0.217637643, 0.0, 1.0);',
  '  return abs(1.0 - pow(f, power));',
  '}',
].join('\n');

const PIKAPIKA = [
  'vec3 hsv = tpRgbToHsv(tpLinearToSrgb(uTpColor.rgb));',
  'float ndv = dot(normalize(vTpNormal), normalize(vTpView));',
  'float f = clamp((pow(abs(ndv), 3.35) - 0.217638) * 1.04 + 0.217638, 0.0, 1.0);',
  'diffuseColor.rgb = tpHsvToRgb(vec3(tpWrapHue(hsv.x, uTpHue), hsv.y, hsv.z));',
  'diffuseColor.a = pow(f, uTpPower);',
].join('\n');

const FIRE_MODEL_3_COLOR = [
  'float ndv = dot(normalize(vTpNormal), normalize(vTpView));',
  'float s = tpSmooth(min((abs(ndv) + 0.73) * 0.369004, 1.0));',
  'float inv = 1.0 / (uTpPower1 - uTpPower2);',
  'float t1 = tpSmooth(clamp((s - 0.07 - uTpPower2) * inv, 0.0, 1.0));',
  'float t2 = tpSmooth(clamp((s - 0.29 - uTpPower2) * inv, 0.0, 1.0));',
  'vec3 col = tpLinearToSrgb(uTpBase.rgb) + step(0.48, t1) * tpLinearToSrgb(uTpSecond.rgb) + step(0.27, t2) * tpLinearToSrgb(uTpThird.rgb);',
  'vec3 hsv = tpRgbToHsv(col);',
  'diffuseColor.rgb = tpHsvToRgb(vec3(tpWrapHue(hsv.x, uTpHue), hsv.y, hsv.z));',
  'diffuseColor.a = 1.0;',
].join('\n');

const POLY_BUBBLE_LAVA = [
  'float rim = tpLavaRim(uTpRimPower);',
  'vec3 lava = 1.0 - (1.0 - tpLinearToSrgb(uTpRimColor.rgb) * rim) * (1.0 - uTpBaseColor.rgb);',
  'diffuseColor.rgb = lava * vTpColor.rgb * (uTpIntensity * 0.355476826);',
  'diffuseColor.a = 1.0;',
].join('\n');

const POLY_BUBBLE_LAVA_ONE_SIDED = [
  'float rim = tpLavaRim(uTpRimPower);',
  'vec3 lava = 1.0 - (1.0 - uTpRimColor.rgb * rim) * (1.0 - uTpBaseColor.rgb);',
  'diffuseColor.rgb = lava * (uTpIntensity * 0.355476826);',
  'diffuseColor.a = 1.0;',
].join('\n');

const POLY_BUBBLE_LAVA_2 = [
  'float rim = tpLavaRim(uTpRimPower);',
  'vec3 lava = 1.0 - (1.0 - uTpRimColor.rgb * rim) * (1.0 - uTpBaseColor.rgb);',
  'diffuseColor.rgb = clamp(lava * (uTpIntensity * 0.355476826), 0.0, 1.0);',
  'float edge = rim + ((1.0 - rim) * -0.720000029 - rim + 1.0) * 2.94000006;',
  'vec2 cellUv = normalize(vTpObjectView).xy * -15.21;',
  'vec2 cell = floor(cellUv);',
  'vec2 cellFrac = fract(cellUv);',
  'vec2 nearest = vec2(0.0, 8.0);',
  'for (int y = -1; y <= 1; y++) {',
  '  for (int x = -1; x <= 1; x++) {',
  '    vec2 g = vec2(float(x), float(y));',
  '    vec2 p = cell + g;',
  '    vec2 h = fract(sin(vec2(dot(p, vec2(47.6300011, 89.9800034)), dot(p, vec2(15.2700005, 99.4100037))))) * 36.0999985;',
  '    float d = length(vec2(sin(h.x), cos(h.y)) * 0.5 + g - cellFrac + 0.5);',
  '    if (d < nearest.y) nearest = vec2(d);',
  '  }',
  '}',
  'float cellEdge = ((1.0 - nearest.x) * 3.53000021 - nearest.x + 1.0) * -0.5 + nearest.x;',
  'float mixed = 1.0 - (1.0 - cellEdge) * (1.0 - edge) - edge;',
  'diffuseColor.a = clamp(mixed * 1.45000005 + edge, 0.0, 1.0);',
].join('\n');

const POLY_BUBBLE_LAVA_DISOLVE = [
  'float dissolve = tpGradientNoise((vTpUv + (1.0 - uTpTime * uTpSpeed)) * uTpScale) - tpGradientNoise((vTpUv + uTpTime * uTpSpeed) * uTpScale);',
  'if (abs(dissolve) < 1.0 - vTpColor.a) discard;',
  POLY_BUBBLE_LAVA,
].join('\n');

const color = (material, name, fallback) => {
  const v = (material.allColors || {})[name];
  return v ? [v[0], v[1], v[2], v[3] != null ? v[3] : 1] : fallback;
};
const float = (material, name, fallback) => {
  const v = (material.allFloats || {})[name];
  return typeof v === 'number' && isFinite(v) ? v : fallback;
};
const getGraphDefault = (graph, name) => gameShaders[graph].props[name].def;
const getGraphColor = (material, graph, name) => color(material, name, getGraphDefault(graph, name));
const getGraphFloat = (material, graph, name) => float(material, name, getGraphDefault(graph, name));

const getShaderSeconds = () => performance.now() / 1000;

const LAVA_DECLARATIONS = 'uniform vec4 uTpRimColor, uTpBaseColor;\nuniform float uTpRimPower, uTpIntensity;\n';
const buildLavaUniforms = (graph) => (material) => ({
  uTpRimColor: getGraphColor(material, graph, 'Color_ca1eb951be0d4b89bd12b968422cbbd7'),
  uTpBaseColor: getGraphColor(material, graph, 'Color_5365782d69264177a05dbd5ba3123692'),
  uTpRimPower: getGraphFloat(material, graph, 'Vector1_713d67385b5849898a86c42dcc644aa5'),
  uTpIntensity: getGraphFloat(material, graph, 'Vector1_43a690270ca14b3cbcd0d48850b65bc1'),
});

const SPECS = {
  'Shader Graphs/pikapika': {
    body: PIKAPIKA,
    declarations: 'uniform vec4 uTpColor;\nuniform float uTpPower, uTpHue;\n',
    uniforms: (material) => ({
      uTpColor: color(material, '_Color', [1, 1, 1, 0]),
      uTpPower: float(material, '_power', 1),
      uTpHue: float(material, '_hue', 0),
    }),
  },
  'Shader Graphs/FireModel3Color': {
    body: FIRE_MODEL_3_COLOR,
    declarations: 'uniform vec4 uTpBase, uTpSecond, uTpThird;\nuniform float uTpPower1, uTpPower2, uTpHue;\n',
    uniforms: (material) => ({
      uTpBase: color(material, 'BaseColor', [1, 0.0481, 0, 0]),
      uTpSecond: color(material, 'SecondColor', [0.0625, 0.0034, 0, 0]),
      uTpThird: color(material, 'TherdColor', [4.9101, 0.4134, 0, 0]),
      uTpPower1: float(material, 'ColorPower1', 0.72),
      uTpPower2: float(material, 'ColorPower2', 0.08),
      uTpHue: float(material, 'Hue', 0),
    }),
  },
  'Shader Graphs/PolyBubbleLava_re': {
    body: POLY_BUBBLE_LAVA,
    declarations: LAVA_DECLARATIONS,
    uniforms: buildLavaUniforms('PolyBubbleLava_re'),
  },
  'Shader Graphs/PolyBubbleLava_reOneSided': {
    body: POLY_BUBBLE_LAVA_ONE_SIDED,
    declarations: LAVA_DECLARATIONS,
    uniforms: buildLavaUniforms('PolyBubbleLava_reOneSided'),
  },
  'Shader Graphs/PolyBubbleLava_re2': {
    body: POLY_BUBBLE_LAVA_2,
    declarations: LAVA_DECLARATIONS,
    uniforms: buildLavaUniforms('PolyBubbleLava_re2'),
  },
  'Shader Graphs/PolyBubbleLavaDisolve': {
    body: POLY_BUBBLE_LAVA_DISOLVE,
    declarations: LAVA_DECLARATIONS + 'uniform float uTpScale, uTpSpeed, uTpTime;\n',
    uniforms: (material) => ({
      ...buildLavaUniforms('PolyBubbleLavaDisolve')(material),
      uTpScale: getGraphFloat(material, 'PolyBubbleLavaDisolve', 'Scale'),
      uTpSpeed: getGraphFloat(material, 'PolyBubbleLavaDisolve', 'Speed'),
      uTpTime: 0,
    }),
  },
  'Shader Graphs/blackVortex': { graph: 'blackVortex' },
  'Shader Graphs/MisaryCore': { graph: 'MisaryCore' },
};

const VARYINGS = 'varying vec3 vTpNormal;\nvarying vec3 vTpView;\nvarying vec3 vTpUnityNormal;\nvarying vec3 vTpObjectView;\nvarying vec4 vTpColor;\nvarying vec2 vTpUv;\nvarying vec3 vTpWorldPos;\n';

const UNITY_WORLD_FROM_THREE_WORLD = 'mat3(-1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, -1.0)';

const VERBATIM_INPUTS = { uv: 'vec4(vTpUv, 0.0, 0.0)', color: 'vTpColor', worldPos: 'vec4(vTpWorldPos, 1.0)' };
const SWIZZLE_BY_TYPE = { vec4: '', vec3: '.xyz', vec2: '.xy', float: '.x' };
const FRAMEBUFFER_FETCH_BLOCK = /^#ifdef GL_EXT_shader_framebuffer_fetch\n[\s\S]*?#endif\n/gm;
const PRECISION_LINE = /^precision\s+\w+\s+\w+;\s*$/gm;
const VARYING_IN = /^in\s+(?:highp\s+|mediump\s+|lowp\s+)?(vec[234]|float)\s+(vs_INTERP\d+)\s*;/gm;

function buildVerbatimFragment(g) {
  const assigns = g.varyings.map((v) => {
    const expr = VERBATIM_INPUTS[v.sem];
    if (!expr) throw new Error('verbatim 実行に渡せない varying: ' + v.sem);
    return 'vs_INTERP' + v.slot + ' = (' + expr + ')' + SWIZZLE_BY_TYPE[v.type] + ';';
  });
  const declarations = g.frag
    .replace(FRAMEBUFFER_FETCH_BLOCK, '')
    .replace(PRECISION_LINE, '')
    .replace(VARYING_IN, '$1 $2;')
    .replace(/\bvoid\s+main\s*\(\s*\)/, 'void tpGameMain()');
  return { declarations: 'vec4 SV_Target0;\n' + declarations, body: assigns.join('\n') + '\ntpGameMain();\ndiffuseColor = SV_Target0;' };
}

function buildVerbatimSpec(T, material, graph) {
  const g = gameShaders[graph];
  const fragment = buildVerbatimFragment(g);
  const gu = buildGameUniforms(T, g, { colors: material.allColors, floats: material.allFloats });
  const time = gu.uniforms._TimeParameters.value;
  const onBeforeRender = (renderer, scene, camera) => {
    const t = getShaderSeconds();
    time.set(t, Math.sin(t), Math.cos(t), 0);
    gu.wire(renderer, camera);
  };
  return { body: fragment.body, declarations: fragment.declarations, uniforms: gu.uniforms, onBeforeRender, setDepth: gu.needsDepth ? gu.setDepth : null };
}

function buildHandPortedSpec(T, material, spec) {
  const uniforms = {};
  for (const [key, v] of Object.entries(spec.uniforms(material))) uniforms[key] = { value: Array.isArray(v) ? new T.Vector4(v[0], v[1], v[2], v[3]) : v };
  let onBeforeRender = null;
  if (uniforms.uTpTime) {
    onBeforeRender = () => {
      uniforms.uTpTime.value = getShaderSeconds();
    };
  }
  return { body: spec.body, declarations: spec.declarations + COMMON_GLSL, uniforms, onBeforeRender, setDepth: null };
}

export const modelShaderFor = (shaderName) => SPECS[shaderName] || null;

export function applyModelShader(T, mat, { spec, material, objectFromRoot }) {
  const built = spec.graph ? buildVerbatimSpec(T, material, spec.graph) : buildHandPortedSpec(T, material, spec);
  const uniforms = { ...built.uniforms, uTpObjectFromRoot: { value: objectFromRoot ? objectFromRoot.clone() : new T.Matrix3() } };
  if (built.onBeforeRender) mat.onBeforeRender = built.onBeforeRender;
  if (built.setDepth) mat.userData.tpSetDepth = built.setDepth;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'attribute vec4 aToonColor;\nuniform mat3 uTpObjectFromRoot;\n' +
      VARYINGS +
      shader.vertexShader
        .replace('#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )', '#if 1')
        .replace(
          '#include <defaultnormal_vertex>',
          '#include <defaultnormal_vertex>\n\tvTpNormal = mat3( modelMatrix ) * objectNormal;\n\tvTpUnityNormal = ' +
            UNITY_WORLD_FROM_THREE_WORLD +
            ' * normalize( transpose( inverse( mat3( modelMatrix ) ) ) * objectNormal );',
        )
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n\tvTpWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n\tvTpView = cameraPosition - vTpWorldPos;\n\tvTpObjectView = uTpObjectFromRoot * ( inverse( mat3( modelMatrix ) ) * vTpView );\n\tvTpColor = aToonColor;\n\tvTpUv = uv;',
        );
    shader.fragmentShader = VARYINGS + built.declarations + '\n' + shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + built.body);
  };
  return mat;
}
