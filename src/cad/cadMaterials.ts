import * as THREE from 'three';
import { VisualConfig } from '../types/cad';

const EDGE_OVERLAY_FLAG = '__verocadEdgeOverlay';

/**
 * Creates a Fresnel X-Ray ShaderMaterial with native Three.js clipping plane support.
 * Edges and internal hole walls glow brightly while front-facing flat areas remain crystal clear,
 * allowing inspectors to see real fabricated holes directly through the virtual overlay.
 */
function createXrayMaterial(
  colorHex: string,
  opacity: number,
  clippingPlanes: THREE.Plane[]
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uPower: { value: 2.1 },
    },
    vertexShader: `
      #include <common>
      #include <clipping_planes_pars_vertex>
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <begin_vertex>
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <clipping_planes_pars_fragment>
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uPower;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <clipping_planes_fragment>
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), uPower);
        float alpha = clamp((0.06 + fresnel * 0.94) * uOpacity, 0.02, 0.95);
        vec3 col = mix(uColor * 0.85, vec3(1.0), fresnel * 0.35);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    clipping: true,
    clippingPlanes,
  });
}

function disposeMaterial(mat: THREE.Material | THREE.Material[]): void {
  if (Array.isArray(mat)) {
    mat.forEach((m) => m.dispose());
  } else {
    mat.dispose();
  }
}

/**
 * Ensures crisp CAD EdgesGeometry overlays are attached to each mesh inside the loaded model
 * so bolt holes, chamfers, and outer profiles stand out unmistakably over real camera video.
 */
export function ensureCadEdgeOverlays(root: THREE.Object3D): void {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !obj.userData[EDGE_OVERLAY_FLAG]) {
      meshes.push(obj);
    }
  });

  for (const mesh of meshes) {
    const existing = mesh.children.find((c) => c.userData[EDGE_OVERLAY_FLAG]);
    if (existing) continue;

    const geo = mesh.geometry as THREE.BufferGeometry;
    if (!geo) continue;

    // Limit edge generation slightly on ultra-dense meshes for silky mobile FPS
    const vertCount = geo.attributes.position?.count ?? 0;
    const threshold = vertCount > 150000 ? 32 : 22;

    const edgesGeo = new THREE.EdgesGeometry(geo, threshold);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const segments = new THREE.LineSegments(edgesGeo, lineMat);
    segments.userData[EDGE_OVERLAY_FLAG] = true;
    segments.renderOrder = 2;
    mesh.add(segments);
  }
}

/**
 * Applies the selected inspection visual mode, opacity, tint color, edge outlines,
 * and active clipping planes to the model without rebuilding geometry.
 */
export function applyVisualConfigToModel(
  root: THREE.Object3D,
  config: VisualConfig,
  clippingPlanes: THREE.Plane[]
): void {
  ensureCadEdgeOverlays(root);

  const color = new THREE.Color(config.color);
  const edgeColor = color.clone().lerp(new THREE.Color(0xffffff), 0.42);
  const activePlanes = clippingPlanes;

  root.traverse((obj) => {
    if (obj instanceof THREE.LineSegments && obj.userData[EDGE_OVERLAY_FLAG]) {
      const mat = obj.material as THREE.LineBasicMaterial;
      mat.color.copy(edgeColor);
      mat.clippingPlanes = activePlanes;
      mat.opacity =
        config.mode === 'wireframe'
          ? Math.max(0.3, config.opacity)
          : Math.min(0.95, config.opacity + 0.35);
      mat.needsUpdate = true;
      obj.visible = config.showEdges || config.mode === 'wireframe';
      return;
    }

    if (obj instanceof THREE.Mesh && !obj.userData[EDGE_OVERLAY_FLAG]) {
      if (obj.material) {
        disposeMaterial(obj.material);
      }

      if (config.mode === 'xray') {
        obj.material = createXrayMaterial(config.color, config.opacity, activePlanes);
        obj.renderOrder = 1;
      } else if (config.mode === 'wireframe') {
        obj.material = new THREE.MeshBasicMaterial({
          color,
          wireframe: true,
          transparent: true,
          opacity: Math.max(0.12, config.opacity * 0.55),
          depthWrite: false,
          clippingPlanes: activePlanes,
        });
        obj.renderOrder = 1;
      } else {
        // Semitransparente PBR (default for industrial comparison)
        const isOpaque = config.opacity >= 0.96;
        obj.material = new THREE.MeshStandardMaterial({
          color,
          metalness: 0.28,
          roughness: 0.36,
          transparent: !isOpaque,
          opacity: config.opacity,
          depthWrite: isOpaque,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
          clippingPlanes: activePlanes,
        });
        obj.renderOrder = 1;
      }
    }
  });
}

/**
 * Renders the CAD part in Easy Check / Twyn Silhouette Targeting mode:
 * near-invisible interior (so the physical part is 100% clear behind it)
 * paired with crisp high-contrast CAD feature edges (cyan while aligning, green when matched).
 */
export function applySilhouetteOutlineToModel(
  root: THREE.Object3D,
  edgeColorHex: string
): void {
  ensureCadEdgeOverlays(root);
  const edgeColor = new THREE.Color(edgeColorHex);

  root.traverse((obj) => {
    if (obj instanceof THREE.LineSegments && obj.userData[EDGE_OVERLAY_FLAG]) {
      const mat = obj.material as THREE.LineBasicMaterial;
      mat.color.copy(edgeColor);
      mat.clippingPlanes = [];
      mat.opacity = 0.98;
      mat.needsUpdate = true;
      obj.visible = true;
      return;
    }

    if (obj instanceof THREE.Mesh && !obj.userData[EDGE_OVERLAY_FLAG]) {
      if (obj.material) {
        disposeMaterial(obj.material);
      }
      obj.material = new THREE.MeshBasicMaterial({
        color: edgeColor,
        transparent: true,
        opacity: 0.04,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      obj.renderOrder = 1;
    }
  });
}

/**
 * Samples evenly distributed 3D feature-edge midpoints (in root local mm coordinates)
 * from the model's CAD EdgesGeometry so live edge-snap can align real holes & contours.
 */
export function extractCadEdgeSamplesLocal(
  root: THREE.Object3D,
  maxSamples = 210
): THREE.Vector3[] {
  ensureCadEdgeOverlays(root);
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const toRoot = new THREE.Matrix4();

  const rawPoints: THREE.Vector3[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();

  // First count total edge segments to stride evenly
  let totalSegs = 0;
  const lineGroups: THREE.LineSegments[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.LineSegments && obj.userData[EDGE_OVERLAY_FLAG]) {
      const pos = obj.geometry.attributes.position;
      if (pos && pos.count >= 2) {
        totalSegs += Math.floor(pos.count / 2);
        lineGroups.push(obj);
      }
    }
  });

  if (totalSegs === 0) return [];
  const stride = Math.max(1, Math.floor(totalSegs / maxSamples));

  let segIdx = 0;
  for (const lines of lineGroups) {
    toRoot.multiplyMatrices(invRoot, lines.matrixWorld);
    const pos = lines.geometry.attributes.position;
    const count = pos.count;
    for (let i = 0; i + 1 < count; i += 2) {
      if (segIdx % stride === 0) {
        a.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(toRoot);
        rawPoints.push(a.clone().add(b).multiplyScalar(0.5));
        if (rawPoints.length >= maxSamples) return rawPoints;
      }
      segIdx++;
    }
  }

  return rawPoints;
}

/**
 * Samples evenly distributed 3D interior surface points (triangle centroids in root local mm space)
 * so 6DoF silhouette IoU optimization can accurately measure both foreground coverage and background spill.
 */
export function extractCadSurfaceSamplesLocal(
  root: THREE.Object3D,
  maxSamples = 260
): THREE.Vector3[] {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const toRoot = new THREE.Matrix4();

  const meshes: THREE.Mesh[] = [];
  let totalTris = 0;

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !obj.userData[EDGE_OVERLAY_FLAG]) {
      const pos = obj.geometry?.attributes?.position;
      if (!pos) return;
      const idx = obj.geometry.index;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      if (triCount > 0) {
        totalTris += triCount;
        meshes.push(obj);
      }
    }
  });

  if (totalTris === 0) return [];
  const stride = Math.max(1, Math.floor(totalTris / maxSamples));

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const out: THREE.Vector3[] = [];
  let triIdx = 0;

  for (const mesh of meshes) {
    toRoot.multiplyMatrices(invRoot, mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position;
    const idx = mesh.geometry.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

    for (let t = 0; t < triCount; t++) {
      if (triIdx % stride === 0) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(pos, i0).applyMatrix4(toRoot);
        b.fromBufferAttribute(pos, i1).applyMatrix4(toRoot);
        c.fromBufferAttribute(pos, i2).applyMatrix4(toRoot);
        out.push(new THREE.Vector3((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3));
        if (out.length >= maxSamples) return out;
      }
      triIdx++;
    }
  }

  return out;
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
      if (obj.geometry) {
        obj.geometry.dispose();
      }
      if (obj.material) {
        disposeMaterial(obj.material);
      }
    }
  });
}
