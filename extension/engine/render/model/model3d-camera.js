const PITCH_LIMIT = Math.PI / 2;
const SHOWCASE_DIST = 5;
const SHOWCASE_PIVOT_Y = 1;

function getContainingView(T, camera, box) {
  const sphere = box.getBoundingSphere(new T.Sphere());
  const halfV = T.MathUtils.degToRad(camera.fov) / 2;
  const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
  return { center: sphere.center, dist: sphere.radius / Math.sin(Math.min(halfV, halfH)) };
}

function getInitialView(T, camera, deps) {
  const showcase = { center: new T.Vector3(0, SHOWCASE_PIVOT_Y, 0), dist: SHOWCASE_DIST };
  if (!deps.canFitOversize || !deps.box || deps.box.isEmpty()) return showcase;
  const contain = getContainingView(T, camera, deps.box);
  if (contain.dist <= SHOWCASE_DIST) return showcase;
  return contain;
}

export function createModelCamera(T, camera, canvasEl, deps) {
  const { root, radius } = deps;
  const initial = getInitialView(T, camera, deps);
  const center = initial.center;
  const minDist = Math.min(radius * 0.12, initial.dist);
  const maxDist = Math.max(radius * 8, initial.dist);
  const state = { yaw: 0, pitch: 0, dist: initial.dist, target: center.clone() };
  camera.near = Math.max(0.01, radius / 1000);
  camera.far = Math.max(100, radius * 12);
  camera.updateProjectionMatrix();
  const applyCam = () => {
    camera.position.set(state.target.x, state.target.y, state.target.z + state.dist);
    camera.lookAt(state.target);
  };
  const applyRot = () => {
    root.rotation.set(state.pitch, state.yaw, 0);
    const rc = center.clone().applyEuler(root.rotation);
    root.position.copy(center).sub(rc);
  };
  applyCam();
  applyRot();

  let dragging = false,
    panning = false,
    lx = 0,
    ly = 0;
  canvasEl.style.touchAction = 'none';
  canvasEl.style.cursor = 'grab';
  canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
  canvasEl.addEventListener('pointerdown', (e) => {
    lx = e.clientX;
    ly = e.clientY;
    if (e.button === 2 || e.button === 1) {
      panning = true;
      canvasEl.style.cursor = 'move';
    } else {
      dragging = true;
      canvasEl.style.cursor = 'grabbing';
    }
    canvasEl.setPointerCapture(e.pointerId);
  });
  canvasEl.addEventListener('pointerup', (e) => {
    dragging = false;
    panning = false;
    canvasEl.style.cursor = 'grab';
    try {
      canvasEl.releasePointerCapture(e.pointerId);
    } catch (x) {}
  });
  canvasEl.addEventListener('pointermove', (e) => {
    const dx = e.clientX - lx,
      dy = e.clientY - ly;
    if (dragging) {
      state.yaw += dx * 0.01;
      state.pitch += dy * 0.01;
      state.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, state.pitch));
      lx = e.clientX;
      ly = e.clientY;
      applyRot();
    } else if (panning) {
      const panScale = state.dist * 0.0018;
      const right = new T.Vector3().setFromMatrixColumn(camera.matrix, 0);
      const up = new T.Vector3().setFromMatrixColumn(camera.matrix, 1);
      state.target.addScaledVector(right, -dx * panScale);
      state.target.addScaledVector(up, dy * panScale);
      lx = e.clientX;
      ly = e.clientY;
      applyCam();
    }
  });
  canvasEl.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      state.dist *= 1 + Math.sign(e.deltaY) * 0.1;
      state.dist = Math.max(minDist, Math.min(maxDist, state.dist));
      applyCam();
    },
    { passive: false },
  );
}
