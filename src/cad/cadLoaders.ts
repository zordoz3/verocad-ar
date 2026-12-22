import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CadFormat, CadUnit, DimensionsMm, UNIT_TO_MM } from '../types/cad';

let sharedDracoLoader: DRACOLoader | null = null;

function getDracoLoader(): DRACOLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath('/draco/');
    sharedDracoLoader.preload();
  }
  return sharedDracoLoader;
}

export interface ParsedCadModel {
  group: THREE.Group;
  rawSize: DimensionsMm;
  dimensionsMm: DimensionsMm;
  triangleCount: number;
}

export function detectCadFormat(filename: string): CadFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.stl')) return 'stl';
  if (lower.endsWith('.obj')) return 'obj';
  if (lower.endsWith('.glb')) return 'glb';
  if (lower.endsWith('.gltf')) return 'gltf';
  return null;
}

function countTriangles(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const geo = obj.geometry as THREE.BufferGeometry;
      if (geo.index) {
        total += geo.index.count / 3;
      } else if (geo.attributes.position) {
        total += geo.attributes.position.count / 3;
      }
    }
  });
  return Math.round(total);
}

/**
 * Parse an ArrayBuffer of an STL, OBJ, GLB, or GLTF file exported from SolidWorks.
 * Centers the model at the origin and returns exact millimeter dimensions.
 */
export async function parseCadBuffer(
  buffer: ArrayBuffer,
  format: Exclude<CadFormat, 'procedural'>,
  unit: CadUnit
): Promise<ParsedCadModel> {
  let rootObject: THREE.Object3D;

  if (format === 'stl') {
    const loader = new STLLoader();
    const geometry = loader.parse(buffer);
    if (!geometry.attributes.normal) {
      geometry.computeVertexNormals();
    }
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        metalness: 0.3,
        roughness: 0.35,
      })
    );
    const group = new THREE.Group();
    group.add(mesh);
    rootObject = group;
  } else if (format === 'obj') {
    const loader = new OBJLoader();
    const text = new TextDecoder('utf-8').decode(buffer);
    rootObject = loader.parse(text);
    rootObject.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry) {
        const geo = child.geometry as THREE.BufferGeometry;
        if (!geo.attributes.normal) {
          geo.computeVertexNormals();
        }
      }
    });
  } else {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        buffer,
        '',
        (result) => resolve(result),
        (err) => reject(err)
      );
    });
    rootObject = gltf.scene;
    rootObject.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry) {
        const geo = child.geometry as THREE.BufferGeometry;
        if (!geo.attributes.normal) {
          geo.computeVertexNormals();
        }
      }
    });
  }

  // Center around geometric bounding box
  rootObject.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rootObject);
  if (box.isEmpty()) {
    throw new Error('O arquivo 3D não contém geometria válida.');
  }

  const center = box.getCenter(new THREE.Vector3());
  const rawSizeVec = box.getSize(new THREE.Vector3());

  rootObject.position.sub(center);

  const wrapper = new THREE.Group();
  wrapper.add(rootObject);

  const factor = UNIT_TO_MM[unit];
  const rawSize: DimensionsMm = {
    x: rawSizeVec.x,
    y: rawSizeVec.y,
    z: rawSizeVec.z,
  };
  const dimensionsMm: DimensionsMm = {
    x: Number((rawSizeVec.x * factor).toFixed(1)),
    y: Number((rawSizeVec.y * factor).toFixed(1)),
    z: Number((rawSizeVec.z * factor).toFixed(1)),
  };

  return {
    group: wrapper,
    rawSize,
    dimensionsMm,
    triangleCount: countTriangles(wrapper),
  };
}

/**
 * Normalizes any CAD group so its largest bounding dimension equals `targetSpan` world units,
 * keeping exact `mmPerWorldUnit` for metric section cuts and 2-point calibration.
 */
export function normalizeModelForViewport(
  group: THREE.Group,
  dimensionsMm: DimensionsMm,
  targetSpan = 2.0
): {
  normalizedGroup: THREE.Group;
  mmPerWorldUnit: number;
  normalizedBounds: THREE.Vector3;
} {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1e-5);
  const scaleFactor = targetSpan / maxDim;

  const container = new THREE.Group();
  container.name = 'NormalizedCadRoot';
  group.scale.setScalar(scaleFactor);
  container.add(group);

  const maxMm = Math.max(dimensionsMm.x, dimensionsMm.y, dimensionsMm.z, 1);
  const mmPerWorldUnit = maxMm / targetSpan;

  const normalizedBounds = new THREE.Vector3(
    size.x * scaleFactor,
    size.y * scaleFactor,
    size.z * scaleFactor
  );

  return {
    normalizedGroup: container,
    mmPerWorldUnit,
    normalizedBounds,
  };
}

/**
 * By the glTF 2.0 specification, GLB/GLTF exports from SolidWorks XR / Blender use meters (m).
 * If a GLB/GLTF is imported with the default 'mm' setting and its raw bounding span is < 5 units
 * (e.g. a 0.05 m = 50 mm cube), automatically interpret it as meters so it renders at true 1:1 mm.
 */
export function resolveEffectiveCadUnit(
  format: Exclude<CadFormat, 'procedural'>,
  requestedUnit: CadUnit,
  rawSize: DimensionsMm
): { unit: CadUnit; autoConvertedFromMeters: boolean } {
  const maxRaw = Math.max(rawSize.x, rawSize.y, rawSize.z);
  if ((format === 'glb' || format === 'gltf') && requestedUnit === 'mm' && maxRaw > 0 && maxRaw < 5) {
    return { unit: 'm', autoConvertedFromMeters: true };
  }
  return { unit: requestedUnit, autoConvertedFromMeters: false };
}

function roundDimMm(val: number): number {
  if (val > 0 && val < 10) return Number(val.toFixed(2));
  return Number(val.toFixed(1));
}

/**
 * Prepares any CAD model in strict 1:1 millimeter space (1 Three.js unit = 1 mm)
 * with X and Y centered at 0 and the bottom base resting flush on Z = 0 (workbench plane).
 * Procedural parts are built Y-up in mm, so we rotate them +90° around X to make Z-up.
 */
export function prepareMetricCadGroup(
  rawGroup: THREE.Group,
  unit: CadUnit,
  isProceduralYUp = false
): {
  metricGroup: THREE.Group;
  dimensionsMm: DimensionsMm;
} {
  const inner = new THREE.Group();
  inner.name = 'MetricCadInner';

  if (isProceduralYUp) {
    rawGroup.rotation.x = Math.PI / 2;
  }

  const unitScale = isProceduralYUp ? 1 : UNIT_TO_MM[unit];
  rawGroup.scale.multiplyScalar(unitScale);
  inner.add(rawGroup);

  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  // Center X & Y at 0, place base flush on Z = 0 workbench
  inner.position.set(-center.x, -center.y, -box.min.z);

  const metricGroup = new THREE.Group();
  metricGroup.name = 'MetricCadRoot';
  metricGroup.add(inner);

  return {
    metricGroup,
    dimensionsMm: {
      x: roundDimMm(size.x),
      y: roundDimMm(size.y),
      z: roundDimMm(size.z),
    },
  };
}

