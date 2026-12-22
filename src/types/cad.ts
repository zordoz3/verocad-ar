export type CadUnit = 'mm' | 'cm' | 'm' | 'in';

export type CadFormat = 'stl' | 'obj' | 'glb' | 'gltf' | 'procedural';

export type ProceduralPartId = 'flange-dn100' | 'bearing-bracket' | 'hydraulic-manifold';

export type RenderMode = 'translucent' | 'xray' | 'wireframe';

export type BackdropMode = 'camera' | 'photo' | 'bench';

export type SectionAxis = 'x' | 'y' | 'z';

export interface DimensionsMm {
  x: number;
  y: number;
  z: number;
}

export interface CadPartMetadata {
  id: string;
  name: string;
  subtitle: string;
  format: CadFormat;
  unit: CadUnit;
  dimensionsMm: DimensionsMm;
  triangleCount: number;
  createdAt: number;
  proceduralId?: ProceduralPartId;
  fileSizeBytes?: number;
}

export interface StoredCadPart extends CadPartMetadata {
  buffer?: ArrayBuffer;
}

export interface VisualConfig {
  mode: RenderMode;
  opacity: number; // 0.05 to 1.0
  color: string;
  showEdges: boolean;
  showAxes: boolean;
}

export interface SectionCutConfig {
  enabled: boolean;
  axis: SectionAxis;
  invert: boolean;
  /** Normalized offset from -1 to 1 across bounding box on active axis */
  position: number;
}

export interface TransformState {
  scale: number; // 0.1 to 5.0
  offsetX: number; // normalized viewport offset (-1..1)
  offsetY: number; // normalized viewport offset (-1..1)
  rotX: number; // radians
  rotY: number; // radians
  rotZ: number; // radians
  locked: boolean;
}

export interface ReferencePoint {
  x: number; // normalized 0..1 of viewport width
  y: number; // normalized 0..1 of viewport height
}

export interface TwoPointScaleState {
  active: boolean;
  p1: ReferencePoint;
  p2: ReferencePoint;
  knownMm: number;
}

export const UNIT_TO_MM: Record<CadUnit, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
};

export const CAD_COLORS = [
  { id: 'cyan', label: 'Ciano CAD', hex: '#06B6D4' },
  { id: 'amber', label: 'Âmbar Laser', hex: '#F59E0B' },
  { id: 'emerald', label: 'Verde Sinal', hex: '#10B981' },
  { id: 'white', label: 'Branco Técnico', hex: '#F8FAFC' },
] as const;

export const DEFAULT_VISUAL_CONFIG: VisualConfig = {
  mode: 'translucent',
  opacity: 0.55,
  color: '#06B6D4',
  showEdges: true,
  showAxes: false,
};

export const DEFAULT_SECTION_CUT: SectionCutConfig = {
  enabled: false,
  axis: 'x',
  invert: false,
  position: 0,
};

export const DEFAULT_TRANSFORM: TransformState = {
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  rotX: 0.35,
  rotY: -0.45,
  rotZ: 0,
  locked: false,
};

export type Align3PtStep = 'idle' | 'step1-stl' | 'step2-real';

export type HeightRefMode = 'auto' | 'base' | 'top';

export interface Vec3Mm {
  x: number;
  y: number;
  z: number;
}

export interface ScreenPoint2D {
  x: number; // clientX / viewport px
  y: number; // clientY / viewport px
}

export interface Align3PtResult {
  thetaRad: number;
  txMm: number;
  tyMm: number;
  zRefMm: number;
  rmsMm: number;
  pairErrorsMm: [number, number, number];
}

export interface FineAdjustOffset {
  dxMm: number;
  dyMm: number;
  dzMm: number;
  dRotDeg: number;
}

export const ZERO_FINE_ADJUST: FineAdjustOffset = {
  dxMm: 0,
  dyMm: 0,
  dzMm: 0,
  dRotDeg: 0,
};

export interface ArucoTrackingState {
  enabled: boolean;
  detected: boolean;
  markerSizeMm: number;
  markerId: number | null;
}

export type A4FitMode = 'corner' | 'center' | 'free';

export interface A4FreeOffset {
  xMm: number;
  yMm: number;
  rotZRad: number;
}

export const ZERO_A4_FREE_OFFSET: A4FreeOffset = {
  xMm: 0,
  yMm: 0,
  rotZRad: 0,
};


