import * as THREE from 'three';
import { DimensionsMm, ProceduralPartId } from '../types/cad';

export interface BuiltProceduralPart {
  group: THREE.Group;
  dimensionsMm: DimensionsMm;
  triangleCount: number;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  s.moveTo(x + r, y);
  s.lineTo(x + width - r, y);
  s.quadraticCurveTo(x + width, y, x + width, y + r);
  s.lineTo(x + width, y + height - r);
  s.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  s.lineTo(x + r, y + height);
  s.quadraticCurveTo(x, y + height, x, y + height - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function addCircularHole(shape: THREE.Shape, cx: number, cy: number, radius: number): void {
  const hole = new THREE.Path();
  hole.absarc(cx, cy, radius, 0, Math.PI * 2, true);
  shape.holes.push(hole);
}

function countGroupTriangles(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const geo = obj.geometry as THREE.BufferGeometry;
      if (geo.index) {
        count += geo.index.count / 3;
      } else if (geo.attributes.position) {
        count += geo.attributes.position.count / 3;
      }
    }
  });
  return Math.round(count);
}

/**
 * 1. Flange Industrial DN100 (Ø220 x 48 mm)
 * Composite SolidWorks-style assembly: main perforated flange disc (8 bolt holes + central bore + keyway),
 * tapered weld-neck hub, raised gasket face, and 4 stiffening gussets.
 */
function buildFlangeDn100(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Flange_DN100';

  const baseMat = () =>
    new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      metalness: 0.3,
      roughness: 0.35,
    });

  // Main flange plate (Ø220 mm, thickness 20 mm) with central Ø104 mm bore & 8x Ø18 mm bolt holes
  const outerR = 110;
  const boreR = 52;
  const boltCircleR = 86;
  const boltHoleR = 9;

  const flangeShape = new THREE.Shape();
  // Outer circle with an indexing flat/notch on +X to inspect angular orientation
  const notchHalfAngle = 0.08;
  flangeShape.absarc(0, 0, outerR, notchHalfAngle, Math.PI * 2 - notchHalfAngle, false);
  flangeShape.lineTo(outerR - 6, -Math.sin(notchHalfAngle) * outerR);
  flangeShape.lineTo(outerR - 6, Math.sin(notchHalfAngle) * outerR);
  flangeShape.closePath();

  addCircularHole(flangeShape, 0, 0, boreR);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
    addCircularHole(
      flangeShape,
      Math.cos(angle) * boltCircleR,
      Math.sin(angle) * boltCircleR,
      boltHoleR
    );
  }

  const plateGeo = new THREE.ExtrudeGeometry(flangeShape, {
    depth: 18,
    bevelEnabled: true,
    bevelThickness: 1.5,
    bevelSize: 1.5,
    bevelSegments: 2,
    curveSegments: 48,
  });
  plateGeo.rotateX(-Math.PI / 2);
  const plateMesh = new THREE.Mesh(plateGeo, baseMat());
  plateMesh.name = 'Flange_Plate';
  plateMesh.position.y = -20;
  group.add(plateMesh);

  // Raised gasket seating ring on bottom face (Ø148 mm outer, Ø104 mm bore, 4 mm height)
  const seatShape = new THREE.Shape();
  seatShape.absarc(0, 0, 74, 0, Math.PI * 2, false);
  addCircularHole(seatShape, 0, 0, boreR);
  const seatGeo = new THREE.ExtrudeGeometry(seatShape, {
    depth: 4,
    bevelEnabled: true,
    bevelThickness: 0.6,
    bevelSize: 0.6,
    bevelSegments: 1,
    curveSegments: 48,
  });
  seatGeo.rotateX(-Math.PI / 2);
  const seatMesh = new THREE.Mesh(seatGeo, baseMat());
  seatMesh.name = 'Gasket_Seat';
  seatMesh.position.y = -24;
  group.add(seatMesh);

  // Tapered weld-neck hub (LatheGeometry hollow collar)
  const hubPoints = [
    new THREE.Vector2(boreR, 0),
    new THREE.Vector2(68, 0),
    new THREE.Vector2(65, 6),
    new THREE.Vector2(60, 22),
    new THREE.Vector2(57, 26),
    new THREE.Vector2(boreR, 26),
    new THREE.Vector2(boreR, 0),
  ];
  const hubGeo = new THREE.LatheGeometry(hubPoints, 48);
  const hubMesh = new THREE.Mesh(hubGeo, baseMat());
  hubMesh.name = 'Weld_Neck_Hub';
  hubMesh.position.y = -2;
  group.add(hubMesh);

  // 4 radial stiffening gussets positioned cleanly between bolt holes (at 0, 90, 180, 270 deg)
  const ribShape = new THREE.Shape();
  ribShape.moveTo(0, 0);
  ribShape.lineTo(18, 0);
  ribShape.lineTo(2, 20);
  ribShape.lineTo(0, 20);
  ribShape.closePath();

  const ribGeo = new THREE.ExtrudeGeometry(ribShape, {
    depth: 6,
    bevelEnabled: true,
    bevelThickness: 0.6,
    bevelSize: 0.6,
    bevelSegments: 1,
  });
  ribGeo.translate(0, 0, -3);

  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(ribGeo, baseMat());
    rib.name = `Gusset_${i + 1}`;
    const angle = (i * Math.PI) / 2;
    rib.rotation.y = angle;
    rib.position.set(Math.cos(angle) * 61, -2, -Math.sin(angle) * 61);
    group.add(rib);
  }

  return group;
}

/**
 * 2. Suporte de Mancal CNC (160 x 112 x 96 mm)
 * Composite machined bracket: 4-hole base plate, arched vertical bearing housing with Ø56 mm bore,
 * stepped bearing collar, dual side ribs, and top lubrication boss.
 */
function buildBearingBracket(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Bearing_Bracket_CNC';

  const baseMat = () =>
    new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      metalness: 0.35,
      roughness: 0.32,
    });

  // Base plate 160 x 96 x 16 mm with 4 mounting holes Ø13 mm
  const baseShape = createRoundedRectShape(160, 96, 12);
  const holeOffsets: [number, number][] = [
    [-60, -30],
    [60, -30],
    [-60, 30],
    [60, 30],
  ];
  for (const [hx, hy] of holeOffsets) {
    addCircularHole(baseShape, hx, hy, 6.5);
  }

  const baseGeo = new THREE.ExtrudeGeometry(baseShape, {
    depth: 16,
    bevelEnabled: true,
    bevelThickness: 1.2,
    bevelSize: 1.2,
    bevelSegments: 2,
    curveSegments: 28,
  });
  baseGeo.rotateX(-Math.PI / 2);
  const baseMesh = new THREE.Mesh(baseGeo, baseMat());
  baseMesh.name = 'Base_Plate';
  baseMesh.position.y = -52;
  group.add(baseMesh);

  // Arched vertical housing wall (width 96 mm, center of bore at y = +8 mm, outer arch R = 48 mm)
  const wallShape = new THREE.Shape();
  wallShape.moveTo(-48, 0);
  wallShape.lineTo(48, 0);
  wallShape.lineTo(48, 46);
  wallShape.absarc(0, 46, 48, 0, Math.PI, false);
  wallShape.lineTo(-48, 0);
  wallShape.closePath();

  // Main bearing through-bore Ø56 mm
  addCircularHole(wallShape, 0, 46, 28);
  // Two M6 alignment pin holes flanking the arch
  addCircularHole(wallShape, -34, 16, 3.5);
  addCircularHole(wallShape, 34, 16, 3.5);

  const wallGeo = new THREE.ExtrudeGeometry(wallShape, {
    depth: 30,
    bevelEnabled: true,
    bevelThickness: 1.2,
    bevelSize: 1.2,
    bevelSegments: 2,
    curveSegments: 44,
  });
  wallGeo.translate(0, 0, -15);
  const wallMesh = new THREE.Mesh(wallGeo, baseMat());
  wallMesh.name = 'Bearing_Housing';
  wallMesh.position.y = -36;
  group.add(wallMesh);

  // Raised bearing collar on front and back of housing
  const collarShape = new THREE.Shape();
  collarShape.absarc(0, 0, 37, 0, Math.PI * 2, false);
  addCircularHole(collarShape, 0, 0, 28);
  const collarGeo = new THREE.ExtrudeGeometry(collarShape, {
    depth: 38,
    bevelEnabled: true,
    bevelThickness: 1.0,
    bevelSize: 1.0,
    bevelSegments: 2,
    curveSegments: 44,
  });
  collarGeo.translate(0, 0, -19);
  const collarMesh = new THREE.Mesh(collarGeo, baseMat());
  collarMesh.name = 'Bearing_Collar';
  collarMesh.position.set(0, 10, 0);
  group.add(collarMesh);

  // Twin side triangular ribs supporting the vertical housing
  const ribShape = new THREE.Shape();
  ribShape.moveTo(0, 0);
  ribShape.lineTo(30, 0);
  ribShape.lineTo(0, 44);
  ribShape.closePath();

  const ribGeo = new THREE.ExtrudeGeometry(ribShape, {
    depth: 10,
    bevelEnabled: true,
    bevelThickness: 0.8,
    bevelSize: 0.8,
    bevelSegments: 1,
  });
  ribGeo.translate(0, 0, -5);

  const leftRib = new THREE.Mesh(ribGeo, baseMat());
  leftRib.name = 'Rib_Left';
  leftRib.rotation.y = Math.PI;
  leftRib.position.set(-47, -36, 0);
  group.add(leftRib);

  const rightRib = new THREE.Mesh(ribGeo, baseMat());
  rightRib.name = 'Rib_Right';
  rightRib.position.set(47, -36, 0);
  group.add(rightRib);

  // Top lubrication oil boss (cylinder + hex fitting)
  const bossGeo = new THREE.CylinderGeometry(7.5, 9, 10, 24);
  const bossMesh = new THREE.Mesh(bossGeo, baseMat());
  bossMesh.name = 'Oil_Port_Boss';
  bossMesh.position.set(0, 58, 0);
  group.add(bossMesh);

  const hexGeo = new THREE.CylinderGeometry(5.5, 5.5, 5, 6);
  const hexMesh = new THREE.Mesh(hexGeo, baseMat());
  hexMesh.name = 'Oil_Port_Hex';
  hexMesh.position.set(0, 64, 0);
  group.add(hexMesh);

  return group;
}

/**
 * 3. Bloco Manifold Hidráulico (Montagem — 140 x 84 x 100 mm)
 * Multi-part assembly: main machined manifold body with 4 vertical bores, top bolted cover plate,
 * 4 socket-head cap bolts, 3 side SAE port bosses, and 2 dowel alignment pins.
 */
function buildHydraulicManifold(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Hydraulic_Manifold_Assembly';

  const baseMat = () =>
    new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      metalness: 0.32,
      roughness: 0.34,
    });

  // Main manifold block (140 x 100 x 60 mm) with 4 valve/port bores
  const blockShape = createRoundedRectShape(140, 100, 6);
  addCircularHole(blockShape, -36, -18, 11);
  addCircularHole(blockShape, 0, -18, 11);
  addCircularHole(blockShape, 36, -18, 11);
  addCircularHole(blockShape, -22, 22, 13);
  addCircularHole(blockShape, 22, 22, 13);

  const blockGeo = new THREE.ExtrudeGeometry(blockShape, {
    depth: 58,
    bevelEnabled: true,
    bevelThickness: 1.5,
    bevelSize: 1.5,
    bevelSegments: 2,
    curveSegments: 32,
  });
  blockGeo.rotateX(-Math.PI / 2);
  const blockMesh = new THREE.Mesh(blockGeo, baseMat());
  blockMesh.name = 'Manifold_Block';
  blockMesh.position.y = -38;
  group.add(blockMesh);

  // Top bolted cover plate (124 x 84 x 12 mm) with 2 central actuator ports & 4 corner screw holes
  const coverShape = createRoundedRectShape(124, 84, 5);
  addCircularHole(coverShape, -22, 22, 13);
  addCircularHole(coverShape, 22, 22, 13);
  const boltCoords: [number, number][] = [
    [-50, -30],
    [50, -30],
    [-50, 30],
    [50, 30],
  ];
  for (const [bx, bz] of boltCoords) {
    addCircularHole(coverShape, bx, bz, 4.5);
  }

  const coverGeo = new THREE.ExtrudeGeometry(coverShape, {
    depth: 11,
    bevelEnabled: true,
    bevelThickness: 1,
    bevelSize: 1,
    bevelSegments: 2,
    curveSegments: 28,
  });
  coverGeo.rotateX(-Math.PI / 2);
  const coverMesh = new THREE.Mesh(coverGeo, baseMat());
  coverMesh.name = 'Top_Cover_Plate';
  coverMesh.position.y = 22;
  group.add(coverMesh);

  // 4 socket-head cap screws at cover corners
  const boltHeadGeo = new THREE.CylinderGeometry(7.2, 7.2, 7, 20);
  boltCoords.forEach(([bx, bz], idx) => {
    const bolt = new THREE.Mesh(boltHeadGeo, baseMat());
    bolt.name = `Cap_Bolt_${idx + 1}`;
    bolt.position.set(bx, 37.5, -bz);
    group.add(bolt);
  });

  // 3 front hydraulic SAE port bosses (hollow rings)
  const portRingShape = new THREE.Shape();
  portRingShape.absarc(0, 0, 12, 0, Math.PI * 2, false);
  addCircularHole(portRingShape, 0, 0, 7.5);
  const portGeo = new THREE.ExtrudeGeometry(portRingShape, {
    depth: 8,
    bevelEnabled: true,
    bevelThickness: 0.7,
    bevelSize: 0.7,
    bevelSegments: 1,
    curveSegments: 28,
  });

  [-36, 0, 36].forEach((px, idx) => {
    const port = new THREE.Mesh(portGeo, baseMat());
    port.name = `SAE_Port_${idx + 1}`;
    port.position.set(px, -8, 50);
    group.add(port);
  });

  // 2 side inlet bosses on +X face
  const sidePortGeo = new THREE.ExtrudeGeometry(portRingShape, {
    depth: 7,
    bevelEnabled: true,
    bevelThickness: 0.6,
    bevelSize: 0.6,
    bevelSegments: 1,
    curveSegments: 28,
  });
  sidePortGeo.rotateY(Math.PI / 2);
  [-20, 20].forEach((pz, idx) => {
    const sport = new THREE.Mesh(sidePortGeo, baseMat());
    sport.name = `Side_Inlet_${idx + 1}`;
    sport.position.set(70, -8, pz);
    group.add(sport);
  });

  return group;
}

export function buildProceduralPart(id: ProceduralPartId): BuiltProceduralPart {
  let rawGroup: THREE.Group;
  switch (id) {
    case 'flange-dn100':
      rawGroup = buildFlangeDn100();
      break;
    case 'bearing-bracket':
      rawGroup = buildBearingBracket();
      break;
    case 'hydraulic-manifold':
      rawGroup = buildHydraulicManifold();
      break;
  }

  // Center precisely around geometric center
  rawGroup.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rawGroup);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  rawGroup.position.sub(center);

  const wrapper = new THREE.Group();
  wrapper.name = rawGroup.name;
  wrapper.add(rawGroup);

  return {
    group: wrapper,
    dimensionsMm: {
      x: Number(size.x.toFixed(1)),
      y: Number(size.y.toFixed(1)),
      z: Number(size.z.toFixed(1)),
    },
    triangleCount: countGroupTriangles(wrapper),
  };
}
