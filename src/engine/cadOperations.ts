import {
  CustomGridSystem,
  DOF6,
  DxfUnderlayData,
  DxfUnderlayLayer,
  ExposureCondition,
  Joint,
  Member,
  MemberCategory,
  SlabEdgeCondition,
  SlabPanel,
  StructuralProject,
} from '../types/structural';
import { createDefaultProjectSettings } from './presets';

// ============================================================================
// 1. BLANK SCRATCH CAD PROJECT WITH CUSTOMIZABLE GRIDS & STOREYS
// ============================================================================

export function createBlankScratchProject(
  projectTitle = 'Untitled Scratch Building Model'
): StructuralProject {
  const base = createDefaultProjectSettings(projectTitle);
  const gridSystem: CustomGridSystem = {
    xGrids: [
      { id: 'gx1', label: '1', coordMm: 0 },
      { id: 'gx2', label: '2', coordMm: 4000 },
      { id: 'gx3', label: '3', coordMm: 8500 },
      { id: 'gx4', label: '4', coordMm: 12500 },
    ],
    zGrids: [
      { id: 'gz1', label: 'A', coordMm: 0 },
      { id: 'gz2', label: 'B', coordMm: 3800 },
      { id: 'gz3', label: 'C', coordMm: 8000 },
    ],
    storeys: [
      { levelY: 0, name: 'Foundation Base (0 mm)' },
      { levelY: 1500, name: 'Plinth Tie Level (+1500 mm)', defaultSlabThicknessMm: 125, defaultLiveLoadKpa: 2.5 },
      { levelY: 4650, name: '1st Floor Slab (+4650 mm)', defaultSlabThicknessMm: 135, defaultLiveLoadKpa: 2.5 },
      { levelY: 7800, name: '2nd Floor / Terrace (+7800 mm)', defaultSlabThicknessMm: 135, defaultLiveLoadKpa: 1.5 },
    ],
  };

  return {
    ...base,
    namePlate: {
      ...base.namePlate,
      projectTitle,
      occupancyType: 'Residential',
      exposureCondition: 'Moderate',
      defaultMasonryType: 'AAC_Block_8_5',
      waterTableDepthMm: 4000,
    },
    gridSystem,
    dxfUnderlay: null,
  };
}

export function ensureGridSystem(project: StructuralProject): CustomGridSystem {
  if (project.gridSystem && project.gridSystem.storeys.length > 0) {
    return project.gridSystem;
  }
  const uniqueX = Array.from(new Set(project.joints.map((j) => Math.round(j.x)))).sort((a, b) => a - b);
  const uniqueZ = Array.from(new Set(project.joints.map((j) => Math.round(j.z)))).sort((a, b) => a - b);
  const uniqueY = Array.from(new Set(project.joints.map((j) => Math.round(j.y)))).sort((a, b) => a - b);

  const xs = uniqueX.length > 0 ? uniqueX : [0, 4000, 8000];
  const zs = uniqueZ.length > 0 ? uniqueZ : [0, 4000, 8000];
  const ys = uniqueY.length > 0 ? uniqueY : [0, 1500, 4650];

  return {
    xGrids: xs.map((x, idx) => ({ id: `gx_${idx}`, label: String(idx + 1), coordMm: x })),
    zGrids: zs.map((z, idx) => ({
      id: `gz_${idx}`,
      label: String.fromCharCode(65 + (idx % 26)) + (idx >= 26 ? String(Math.floor(idx / 26)) : ''),
      coordMm: z,
    })),
    storeys: ys.map((y, idx) => ({
      levelY: y,
      name:
        y === 0
          ? 'Foundation Base'
          : idx === 1 && y <= 2000
          ? 'Plinth Level'
          : idx === ys.length - 1
          ? `Terrace (+${y} mm)`
          : `Floor ${idx} (+${y} mm)`,
      defaultSlabThicknessMm: 135,
      defaultLiveLoadKpa: idx === ys.length - 1 ? 1.5 : 2.5,
    })),
  };
}

// ============================================================================
// 2. IS 456 EXPOSURE COVER & MASONRY WALL LOAD CALCULATOR HELPERS
// ============================================================================

export function getExposureRequirements(exposure: ExposureCondition): {
  minFck: number;
  beamCoverMm: number;
  colCoverMm: number;
  slabCoverMm: number;
  footingCoverMm: number;
} {
  // IS 456:2000 Table 3 & Table 16
  switch (exposure) {
    case 'Mild':
      return { minFck: 20, slabCoverMm: 20, beamCoverMm: 25, colCoverMm: 40, footingCoverMm: 50 };
    case 'Moderate':
      return { minFck: 25, slabCoverMm: 30, beamCoverMm: 30, colCoverMm: 40, footingCoverMm: 50 };
    case 'Severe':
      return { minFck: 30, slabCoverMm: 45, beamCoverMm: 45, colCoverMm: 45, footingCoverMm: 50 };
    case 'Very_Severe':
      return { minFck: 35, slabCoverMm: 50, beamCoverMm: 50, colCoverMm: 50, footingCoverMm: 60 };
    case 'Extreme':
      return { minFck: 40, slabCoverMm: 75, beamCoverMm: 75, colCoverMm: 75, footingCoverMm: 75 };
  }
}

export function calculateMasonryWallLoadKnPerM(
  wallThicknessMm: number,
  clearHeightMm: number,
  masonryUnitWtKnM3: number,
  openingPercent: number,
  plasterBothSidesMm = 25
): number {
  if (wallThicknessMm <= 0 || clearHeightMm <= 0) return 0;
  const hM = clearHeightMm / 1000;
  const masonryKnM = (wallThicknessMm / 1000) * hM * masonryUnitWtKnM3;
  const plasterKnM = (plasterBothSidesMm / 1000) * hM * 20.4; // Cement mortar plaster ~ 20.4 kN/m^3
  const reduction = 1 - Math.min(Math.max(openingPercent, 0), 80) / 100;
  return Number(((masonryKnM + plasterKnM) * reduction).toFixed(2));
}

// ============================================================================
// 3. MULTI-LAYER DXF INSPECTOR & GHOST UNDERLAY PARSER
// ============================================================================

const CAD_LAYER_PALETTE = [
  '#f59e0b',
  '#38bdf8',
  '#34d399',
  '#f472b6',
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
  '#cbd5e1',
];

export function extractDxfLayersAndUnderlay(dxfText: string, fileName: string): DxfUnderlayData {
  const rawLines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const pairs: { code: number; val: string }[] = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const c = parseInt(rawLines[i].trim(), 10);
    if (!Number.isNaN(c)) {
      pairs.push({ code: c, val: rawLines[i + 1].trim() });
    }
  }

  const lines: DxfUnderlayData['lines'] = [];
  const circles: DxfUnderlayData['circles'] = [];
  const points: DxfUnderlayData['points'] = [];
  const texts: DxfUnderlayData['texts'] = [];

  let inEntities = false;
  let idx = 0;
  while (idx < pairs.length) {
    const p = pairs[idx];
    if (p.code === 0 && p.val === 'SECTION') {
      const next = pairs[idx + 1];
      if (next && next.code === 2 && next.val === 'ENTITIES') {
        inEntities = true;
        idx += 2;
        continue;
      }
    }
    if (inEntities && p.code === 0 && p.val === 'ENDSEC') break;

    if (inEntities && p.code === 0) {
      const entType = p.val;
      idx++;
      let layer = '0';
      let x1 = 0, y1 = 0, x2 = 0, y2 = 0, rad = 150, txtStr = '', txtH = 180;
      const polyPts: { x: number; y: number }[] = [];
      let curPolyX: number | null = null;
      let isClosedPoly = false;

      while (idx < pairs.length && pairs[idx].code !== 0) {
        const ep = pairs[idx];
        if (ep.code === 8) layer = ep.val;
        if (entType === 'LINE') {
          if (ep.code === 10) x1 = parseFloat(ep.val);
          if (ep.code === 20) y1 = parseFloat(ep.val);
          if (ep.code === 11) x2 = parseFloat(ep.val);
          if (ep.code === 21) y2 = parseFloat(ep.val);
        } else if (entType === 'CIRCLE' || entType === 'ARC') {
          if (ep.code === 10) x1 = parseFloat(ep.val);
          if (ep.code === 20) y1 = parseFloat(ep.val);
          if (ep.code === 40) rad = parseFloat(ep.val);
        } else if (entType === 'POINT') {
          if (ep.code === 10) x1 = parseFloat(ep.val);
          if (ep.code === 20) y1 = parseFloat(ep.val);
        } else if (entType === 'TEXT' || entType === 'MTEXT') {
          if (ep.code === 10) x1 = parseFloat(ep.val);
          if (ep.code === 20) y1 = parseFloat(ep.val);
          if (ep.code === 40) txtH = parseFloat(ep.val);
          if (ep.code === 1) txtStr = ep.val;
        } else if (entType === 'LWPOLYLINE') {
          if (ep.code === 70) isClosedPoly = (parseInt(ep.val, 10) & 1) === 1;
          if (ep.code === 10) curPolyX = parseFloat(ep.val);
          if (ep.code === 20 && curPolyX !== null) {
            polyPts.push({ x: curPolyX, y: parseFloat(ep.val) });
            curPolyX = null;
          }
        }
        idx++;
      }

      if (entType === 'LINE' && Math.hypot(x2 - x1, y2 - y1) > 1e-3) {
        lines.push({ x1, z1: y1, x2, z2: y2, layer });
      } else if (entType === 'CIRCLE') {
        circles.push({ x: x1, z: y1, r: rad, layer });
      } else if (entType === 'POINT') {
        points.push({ x: x1, z: y1, layer });
      } else if ((entType === 'TEXT' || entType === 'MTEXT') && txtStr) {
        texts.push({ x: x1, z: y1, text: txtStr.replace(/\\P/g, ' '), height: txtH, layer });
      } else if (entType === 'LWPOLYLINE' && polyPts.length >= 2) {
        for (let k = 0; k < polyPts.length - 1; k++) {
          lines.push({
            x1: polyPts[k].x,
            z1: polyPts[k].y,
            x2: polyPts[k + 1].x,
            z2: polyPts[k + 1].y,
            layer,
          });
        }
        if (isClosedPoly && polyPts.length >= 3) {
          const last = polyPts[polyPts.length - 1];
          lines.push({ x1: last.x, z1: last.y, x2: polyPts[0].x, z2: polyPts[0].y, layer });
        }
      }
      continue;
    }
    idx++;
  }

  // Auto-detect meters vs mm and normalize min corner to (0, 0)
  const allX = [
    ...lines.flatMap((l) => [l.x1, l.x2]),
    ...circles.map((c) => c.x),
    ...points.map((p) => p.x),
  ];
  const allZ = [
    ...lines.flatMap((l) => [l.z1, l.z2]),
    ...circles.map((c) => c.z),
    ...points.map((p) => p.z),
  ];

  const minX = allX.length ? Math.min(...allX) : 0;
  const maxX = allX.length ? Math.max(...allX) : 1000;
  const minZ = allZ.length ? Math.min(...allZ) : 0;
  const maxZ = allZ.length ? Math.max(...allZ) : 1000;
  const span = Math.max(maxX - minX, maxZ - minZ);
  const unitMult = span > 0 && span < 150 ? 1000 : 1;

  // Note: AutoCAD Y points UP while screen SVG Z points DOWN; keep exact X, Z mapping consistent with DXF importer
  const normLines = lines.map((l) => ({
    x1: Math.round((l.x1 - minX) * unitMult),
    z1: Math.round((l.z1 - minZ) * unitMult),
    x2: Math.round((l.x2 - minX) * unitMult),
    z2: Math.round((l.z2 - minZ) * unitMult),
    layer: l.layer,
  }));
  const normCircles = circles.map((c) => ({
    x: Math.round((c.x - minX) * unitMult),
    z: Math.round((c.z - minZ) * unitMult),
    r: Math.max(60, Math.round(c.r * unitMult)),
    layer: c.layer,
  }));
  const normPoints = points.map((pt) => ({
    x: Math.round((pt.x - minX) * unitMult),
    z: Math.round((pt.z - minZ) * unitMult),
    layer: pt.layer,
  }));
  const normTexts = texts.map((t) => ({
    x: Math.round((t.x - minX) * unitMult),
    z: Math.round((t.z - minZ) * unitMult),
    text: t.text,
    height: Math.max(120, Math.round(t.height * unitMult)),
    layer: t.layer,
  }));

  const layerMap = new Map<string, DxfUnderlayLayer>();
  const ensureLayer = (name: string) => {
    if (!layerMap.has(name)) {
      layerMap.set(name, {
        name,
        colorHex: CAD_LAYER_PALETTE[layerMap.size % CAD_LAYER_PALETTE.length],
        visible: true,
        lineCount: 0,
        pointOrCircleCount: 0,
        textCount: 0,
      });
    }
    return layerMap.get(name)!;
  };

  normLines.forEach((l) => { ensureLayer(l.layer).lineCount++; });
  normCircles.forEach((c) => { ensureLayer(c.layer).pointOrCircleCount++; });
  normPoints.forEach((p) => { ensureLayer(p.layer).pointOrCircleCount++; });
  normTexts.forEach((t) => { ensureLayer(t.layer).textCount++; });

  return {
    fileName,
    visible: true,
    opacity: 0.45,
    offsetXMm: 0,
    offsetZMm: 0,
    scaleFactor: 1.0,
    layers: Array.from(layerMap.values()),
    lines: normLines,
    circles: normCircles,
    points: normPoints,
    texts: normTexts,
  };
}

// ============================================================================
// 4. INTERACTIVE CAD GEOMETRY OPERATIONS (AUTO-SPLIT BEAMS, COLUMNS, 1-CLICK SLABS)
// ============================================================================

export function findOrCreateJointAt(
  joints: Joint[],
  x: number,
  y: number,
  z: number,
  isSupportIfBase = true,
  snapTolMm = 35
): { joints: Joint[]; jointId: number } {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rz = Math.round(z);

  for (const j of joints) {
    if (Math.abs(j.y - ry) <= snapTolMm && Math.hypot(j.x - rx, j.z - rz) <= snapTolMm) {
      return { joints, jointId: j.id };
    }
  }

  const nextId = Math.max(0, ...joints.map((j) => j.id)) + 1;
  const isBase = ry === 0 && isSupportIfBase;
  const dof: DOF6 = isBase
    ? [true, true, true, true, true, true]
    : [false, false, false, false, false, false];

  const created: Joint = {
    id: nextId,
    label: `J${nextId}`,
    x: rx,
    y: ry,
    z: rz,
    isSupport: isBase,
    restraints: dof,
  };
  return { joints: [...joints, created], jointId: nextId };
}

export interface DrawBeamDefaults {
  b: number;
  D: number;
  fck: number;
  fy: number;
  wallBrickLoadKnPerM: number;
  groupTag?: string;
}

/**
 * Draws a beam from (x1, z1) to (x2, z2) at `levelY`.
 * Automatically snaps to existing joints, finds all intersections with existing beams at `levelY`,
 * splits crossing beams cleanly, and avoids duplicate overlapping segments!
 */
export function addBeamWithAutoIntersectionSplit(
  project: StructuralProject,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  levelY: number,
  defaults: DrawBeamDefaults
): StructuralProject {
  const lenNew = Math.hypot(x2 - x1, z2 - z1);
  if (lenNew < 120) return project;

  let joints = [...project.joints];
  let members = [...project.members];
  const tol = 35;

  const jointMap = () => new Map(joints.map((j) => [j.id, j]));

  // Find all existing horizontal beams at levelY that intersect segment (x1,z1)->(x2,z2)
  const tCutsOnNew: number[] = [0, 1];
  const existingSplits = new Map<number, { x: number; z: number }[]>();

  const dx1 = x2 - x1;
  const dz1 = z2 - z1;

  for (const m of members) {
    if (m.category !== 'beam') continue;
    const jMap = jointMap();
    const jA = jMap.get(m.originJointId);
    const jB = jMap.get(m.terminalJointId);
    if (!jA || !jB) continue;
    if (Math.abs(0.5 * (jA.y + jB.y) - levelY) > 40) continue;

    const dx2 = jB.x - jA.x;
    const dz2 = jB.z - jA.z;
    const len2 = Math.hypot(dx2, dz2);
    if (len2 < 50) continue;

    const denom = dx1 * dz2 - dz1 * dx2;
    if (Math.abs(denom) > 1e-3) {
      const t = ((jA.x - x1) * dz2 - (jA.z - z1) * dx2) / denom;
      const u = ((jA.x - x1) * dz1 - (jA.z - z1) * dx1) / denom;
      if (t >= -0.01 && t <= 1.01 && u >= -0.01 && u <= 1.01) {
        const tClamped = Math.min(1, Math.max(0, t));
        const uClamped = Math.min(1, Math.max(0, u));
        tCutsOnNew.push(tClamped);

        if (uClamped * len2 > tol && (1 - uClamped) * len2 > tol) {
          const ix = Math.round(x1 + tClamped * dx1);
          const iz = Math.round(z1 + tClamped * dz1);
          const list = existingSplits.get(m.id) || [];
          list.push({ x: ix, z: iz });
          existingSplits.set(m.id, list);
        }
      }
    }
  }

  // Also check if any existing joint at levelY lies right along the new beam line!
  for (const j of joints) {
    if (Math.abs(j.y - levelY) > 35) continue;
    const tProj = ((j.x - x1) * dx1 + (j.z - z1) * dz1) / (lenNew * lenNew);
    if (tProj > 0.01 && tProj < 0.99) {
      const px = x1 + tProj * dx1;
      const pz = z1 + tProj * dz1;
      if (Math.hypot(j.x - px, j.z - pz) <= tol) {
        tCutsOnNew.push(tProj);
      }
    }
  }

  let nextMid = Math.max(0, ...members.map((m) => m.id)) + 1;
  let beamNum = members.filter((m) => m.category === 'beam').length + 1;
  let slabs = [...project.slabs];

  // Split crossed existing beams
  for (const [mId, splitPts] of existingSplits.entries()) {
    const targetIdx = members.findIndex((m) => m.id === mId);
    if (targetIdx === -1) continue;
    const origBeam = members[targetIdx];
    const jMap = jointMap();
    const jStart = jMap.get(origBeam.originJointId)!;
    const jEnd = jMap.get(origBeam.terminalJointId)!;

    const orderedPts = [
      { x: jStart.x, z: jStart.z },
      ...splitPts,
      { x: jEnd.x, z: jEnd.z },
    ].sort(
      (a, b) =>
        Math.hypot(a.x - jStart.x, a.z - jStart.z) - Math.hypot(b.x - jStart.x, b.z - jStart.z)
    );

    const nodeSeq: number[] = [];
    for (const pt of orderedPts) {
      const res = findOrCreateJointAt(joints, pt.x, levelY, pt.z, false, tol);
      joints = res.joints;
      if (nodeSeq.length === 0 || nodeSeq[nodeSeq.length - 1] !== res.jointId) {
        nodeSeq.push(res.jointId);
      }
    }

    if (nodeSeq.length >= 2) {
      const replacementBeams: Member[] = [];
      for (let k = 0; k < nodeSeq.length - 1; k++) {
        replacementBeams.push({
          ...origBeam,
          id: k === 0 ? origBeam.id : nextMid++,
          label: k === 0 ? origBeam.label : `B${beamNum++}`,
          originJointId: nodeSeq[k],
          terminalJointId: nodeSeq[k + 1],
        });
      }
      members.splice(targetIdx, 1, ...replacementBeams);
      const repIds = replacementBeams.map((rb) => rb.id);
      slabs = slabs.map((s) =>
        s.supportingBeamIds.includes(origBeam.id)
          ? {
              ...s,
              supportingBeamIds: Array.from(
                new Set(s.supportingBeamIds.flatMap((bid) => (bid === origBeam.id ? repIds : [bid])))
              ),
            }
          : s
      );
    }
  }

  // Create new beam segments along tCutsOnNew
  tCutsOnNew.sort((a, b) => a - b);
  const uniqueT: number[] = [];
  for (const t of tCutsOnNew) {
    if (uniqueT.length === 0 || (t - uniqueT[uniqueT.length - 1]) * lenNew > tol) {
      uniqueT.push(t);
    }
  }

  const freeDof: DOF6 = [false, false, false, false, false, false];
  for (let k = 0; k < uniqueT.length - 1; k++) {
    const ta = uniqueT[k];
    const tb = uniqueT[k + 1];
    const rA = findOrCreateJointAt(joints, x1 + ta * dx1, levelY, z1 + ta * dz1, false, tol);
    joints = rA.joints;
    const rB = findOrCreateJointAt(joints, x1 + tb * dx1, levelY, z1 + tb * dz1, false, tol);
    joints = rB.joints;
    if (rA.jointId === rB.jointId) continue;

    const alreadyExists = members.some(
      (m) =>
        m.category === 'beam' &&
        ((m.originJointId === rA.jointId && m.terminalJointId === rB.jointId) ||
          (m.originJointId === rB.jointId && m.terminalJointId === rA.jointId))
    );
    if (alreadyExists) continue;

    members.push({
      id: nextMid++,
      label: `B${beamNum++}`,
      category: 'beam',
      originJointId: rA.jointId,
      terminalJointId: rB.jointId,
      b: defaults.b,
      D: defaults.D,
      fck: defaults.fck,
      fy: defaults.fy,
      fys: 415,
      cover: 25,
      alphaDeg: 0,
      releasesOrigin: [...freeDof],
      releasesTerminal: [...freeDof],
      wallBrickLoadKnPerM: defaults.wallBrickLoadKnPerM,
      groupTag: defaults.groupTag || 'Frame Beam',
      includeSelfWeight: true,
    });
  }

  return { ...project, joints, members, slabs };
}

export interface PlaceColumnDefaults {
  category: 'column' | 'circular_column' | 'shear_wall';
  b: number;
  D: number;
  alphaDeg: number;
  fck: number;
  fy: number;
  scope: 'all_storeys' | 'below_current_level';
}

export function placeColumnAtPlanPoint(
  project: StructuralProject,
  x: number,
  z: number,
  currentLevelY: number,
  defaults: PlaceColumnDefaults
): StructuralProject {
  const gs = ensureGridSystem(project);
  const sortedLevels = [...gs.storeys.map((s) => s.levelY)].sort((a, b) => a - b);
  if (!sortedLevels.includes(0)) sortedLevels.unshift(0);

  let targetLevels = sortedLevels;
  if (defaults.scope === 'below_current_level') {
    const idx = sortedLevels.findIndex((ly) => Math.abs(ly - currentLevelY) <= 35);
    if (idx > 0) {
      targetLevels = [sortedLevels[idx - 1], sortedLevels[idx]];
    } else if (sortedLevels.length >= 2) {
      targetLevels = [sortedLevels[0], sortedLevels[1]];
    }
  }

  if (targetLevels.length < 2) return project;

  let joints = [...project.joints];
  const members = [...project.members];
  const foundationAssignments = { ...project.foundationAssignments };

  const levelJointIds: number[] = [];
  for (const ly of targetLevels) {
    const res = findOrCreateJointAt(joints, x, ly, z, ly === 0, 35);
    joints = res.joints;
    levelJointIds.push(res.jointId);
    if (ly === 0 && !foundationAssignments[res.jointId]) {
      foundationAssignments[res.jointId] = 'isolated_sloped';
    }
  }

  let nextMid = Math.max(0, ...members.map((m) => m.id)) + 1;
  const colPrefix = defaults.category === 'shear_wall' ? 'SW' : 'C';
  const colNum =
    new Set(
      members.filter((m) => m.category !== 'beam').map((m) => m.label)
    ).size + 1;
  const label = `${colPrefix}${colNum}`;
  const freeDof: DOF6 = [false, false, false, false, false, false];

  for (let i = 0; i < levelJointIds.length - 1; i++) {
    const jBot = levelJointIds[i];
    const jTop = levelJointIds[i + 1];
    const exists = members.some(
      (m) =>
        m.category !== 'beam' &&
        ((m.originJointId === jBot && m.terminalJointId === jTop) ||
          (m.originJointId === jTop && m.terminalJointId === jBot))
    );
    if (exists) continue;

    members.push({
      id: nextMid++,
      label,
      category: defaults.category,
      originJointId: jBot,
      terminalJointId: jTop,
      b: defaults.b,
      D: defaults.category === 'circular_column' ? defaults.b : defaults.D,
      fck: defaults.fck,
      fy: defaults.fy,
      fys: 415,
      cover: 40,
      alphaDeg: defaults.alphaDeg,
      releasesOrigin: [...freeDof],
      releasesTerminal: [...freeDof],
      wallBrickLoadKnPerM: 0,
      includeSelfWeight: true,
    });
  }

  return { ...project, joints, members, foundationAssignments };
}

/**
 * 1-Click Planar Half-Edge Minimal Enclosing Beam Bay Detector!
 * Given a click (clickX, clickZ) at `levelY`, finds the tightest closed polygon of beams
 * enclosing that point and creates a 2-Way or 1-Way SlabPanel!
 */
export function detectAndCreateSlabAtClickPoint(
  project: StructuralProject,
  clickX: number,
  clickZ: number,
  levelY: number,
  slabDefaults: {
    thickness: number;
    liveLoad: number;
    floorFinish: number;
    roomUsage: string;
    sunkenDepthMm: number;
    fck: number;
    fy: number;
  }
): { project: StructuralProject; createdLabel: string | null } {
  if (levelY <= 10) return { project, createdLabel: null };
  const jointMap = new Map(project.joints.map((j) => [j.id, j]));

  const levelBeams = project.members.filter((m) => {
    if (m.category !== 'beam') return false;
    const j1 = jointMap.get(m.originJointId);
    const j2 = jointMap.get(m.terminalJointId);
    return j1 && j2 && Math.abs(0.5 * (j1.y + j2.y) - levelY) <= 45;
  });

  if (levelBeams.length < 3) return { project, createdLabel: null };

  // Build planar directed half-edges (u -> v)
  interface HalfEdge {
    idx: number;
    u: number;
    v: number;
    beamId: number;
    angle: number;
  }

  const halfEdges: HalfEdge[] = [];
  const outgoing = new Map<number, HalfEdge[]>();

  for (const b of levelBeams) {
    const jU = jointMap.get(b.originJointId)!;
    const jV = jointMap.get(b.terminalJointId)!;
    const he1: HalfEdge = {
      idx: halfEdges.length,
      u: jU.id,
      v: jV.id,
      beamId: b.id,
      angle: Math.atan2(jV.z - jU.z, jV.x - jU.x),
    };
    halfEdges.push(he1);
    const he2: HalfEdge = {
      idx: halfEdges.length,
      u: jV.id,
      v: jU.id,
      beamId: b.id,
      angle: Math.atan2(jU.z - jV.z, jU.x - jV.x),
    };
    halfEdges.push(he2);

    if (!outgoing.has(jU.id)) outgoing.set(jU.id, []);
    if (!outgoing.has(jV.id)) outgoing.set(jV.id, []);
    outgoing.get(jU.id)!.push(he1);
    outgoing.get(jV.id)!.push(he2);
  }

  // Sort outgoing half-edges around each vertex by angle CCW
  for (const list of outgoing.values()) {
    list.sort((a, b) => a.angle - b.angle);
  }

  const visited = new Set<number>();
  let bestCycle: { nodes: number[]; beams: number[]; area: number } | null = null;

  const pointInPoly = (px: number, pz: number, poly: { x: number; z: number }[]) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, zi = poly[i].z;
      const xj = poly[j].x, zj = poly[j].z;
      const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  for (const startHe of halfEdges) {
    if (visited.has(startHe.idx)) continue;
    const cycleNodes: number[] = [];
    const cycleBeams: number[] = [];
    let cur: HalfEdge | undefined = startHe;
    let steps = 0;

    while (cur && !visited.has(cur.idx) && steps < 20) {
      visited.add(cur.idx);
      cycleNodes.push(cur.u);
      cycleBeams.push(cur.beamId);
      steps++;

      // Twin half-edge is v -> u; pick previous angle around v to trace minimal interior face
      const outV: HalfEdge[] = outgoing.get(cur.v) || [];
      if (outV.length < 2) {
        cur = undefined;
        break;
      }
      const twinIdx = outV.findIndex((h: HalfEdge) => h.v === cur!.u && h.beamId === cur!.beamId);
      if (twinIdx === -1) {
        cur = undefined;
        break;
      }
      const nextHe: HalfEdge = outV[(twinIdx - 1 + outV.length) % outV.length];
      if (nextHe.idx === startHe.idx) {
        // Closed face found!
        if (cycleNodes.length >= 3 && cycleNodes.length <= 8) {
          const pts = cycleNodes.map((nid) => {
            const j = jointMap.get(nid)!;
            return { x: j.x, z: j.z };
          });
          // Signed shoelace area
          let signedArea2 = 0;
          for (let i = 0; i < pts.length; i++) {
            const p1 = pts[i];
            const p2 = pts[(i + 1) % pts.length];
            signedArea2 += p1.x * p2.z - p2.x * p1.z;
          }
          const absArea = Math.abs(signedArea2) * 0.5;
          if (absArea > 500 * 500 && pointInPoly(clickX, clickZ, pts)) {
            if (!bestCycle || absArea < bestCycle.area) {
              bestCycle = {
                nodes: [...cycleNodes],
                beams: Array.from(new Set(cycleBeams)),
                area: absArea,
              };
            }
          }
        }
        break;
      }
      cur = nextHe;
    }
  }

  if (!bestCycle) return { project, createdLabel: null };

  // Avoid duplicate slab over exact same corner set at same level
  const sortedNewCorners = [...bestCycle.nodes].sort((a, b) => a - b).join('_');
  const existingDup = project.slabs.find(
    (s) =>
      s.type !== 'cantilever' &&
      Math.abs(s.levelY - levelY) <= 40 &&
      [...s.cornerJointIds].sort((a, b) => a - b).join('_') === sortedNewCorners
  );
  if (existingDup) return { project, createdLabel: existingDup.label };

  const cPts = bestCycle.nodes.map((nid) => jointMap.get(nid)!);
  const dx = Math.max(...cPts.map((p) => p.x)) - Math.min(...cPts.map((p) => p.x));
  const dz = Math.max(...cPts.map((p) => p.z)) - Math.min(...cPts.map((p) => p.z));
  const lx = Math.max(Math.min(dx, dz), 600);
  const ly = Math.max(dx, dz, lx);

  const nextSid = Math.max(0, ...project.slabs.map((s) => s.id)) + 1;
  const label = `S${project.slabs.filter((s) => Math.abs(s.levelY - levelY) <= 40).length + 1}`;
  const edgeCondition: SlabEdgeCondition = 'two_adjacent_discontinuous';

  const newSlab: SlabPanel = {
    id: nextSid,
    label,
    type: ly / lx > 2.0 ? 'one_way' : 'two_way',
    levelY,
    cornerJointIds: bestCycle.nodes,
    supportingBeamIds: bestCycle.beams,
    lx,
    ly,
    thickness: slabDefaults.thickness,
    liveLoad: slabDefaults.liveLoad,
    floorFinish: slabDefaults.floorFinish,
    sunkenDepthMm: slabDefaults.sunkenDepthMm,
    roomUsage: slabDefaults.roomUsage,
    fck: slabDefaults.fck,
    fy: slabDefaults.fy,
    cover: 20,
    edgeCondition,
  };

  return {
    project: { ...project, slabs: [...project.slabs, newSlab] },
    createdLabel: label,
  };
}

export function divideBeamIntoSegments(
  project: StructuralProject,
  memberId: number,
  nParts: number
): StructuralProject {
  if (nParts < 2 || nParts > 12) return project;
  const idx = project.members.findIndex((m) => m.id === memberId);
  if (idx === -1) return project;
  const m = project.members[idx];
  const j1 = project.joints.find((j) => j.id === m.originJointId);
  const j2 = project.joints.find((j) => j.id === m.terminalJointId);
  if (!j1 || !j2) return project;

  let joints = [...project.joints];
  const nodeIds: number[] = [j1.id];
  for (let k = 1; k < nParts; k++) {
    const t = k / nParts;
    const res = findOrCreateJointAt(
      joints,
      j1.x + t * (j2.x - j1.x),
      j1.y + t * (j2.y - j1.y),
      j1.z + t * (j2.z - j1.z),
      false,
      15
    );
    joints = res.joints;
    nodeIds.push(res.jointId);
  }
  nodeIds.push(j2.id);

  let nextMid = Math.max(0, ...project.members.map((x) => x.id)) + 1;
  const newSegs: Member[] = [];
  for (let k = 0; k < nodeIds.length - 1; k++) {
    newSegs.push({
      ...m,
      id: k === 0 ? m.id : nextMid++,
      label: k === 0 ? m.label : `${m.label}.${k + 1}`,
      originJointId: nodeIds[k],
      terminalJointId: nodeIds[k + 1],
    });
  }

  const members = [...project.members];
  members.splice(idx, 1, ...newSegs);

  // Remap slabs that referenced `memberId` so all split sub-segments remain supporting beams!
  const newSegIds = newSegs.map((sg) => sg.id);
  const slabs = project.slabs.map((s) => {
    if (!s.supportingBeamIds.includes(memberId)) return s;
    const expanded = Array.from(
      new Set(s.supportingBeamIds.flatMap((bid) => (bid === memberId ? newSegIds : [bid])))
    );
    return { ...s, supportingBeamIds: expanded };
  });

  // Remap pointLoads along the split beam to the exact sub-segment containing distanceFromOriginMm
  const totalLen = Math.max(Math.hypot(j2.x - j1.x, j2.y - j1.y, j2.z - j1.z), 1);
  const segLen = totalLen / nParts;
  const pointLoads = project.pointLoads.map((pl) => {
    if (pl.memberId !== memberId) return pl;
    const segIdx = Math.min(nParts - 1, Math.max(0, Math.floor(pl.distanceFromOriginMm / segLen)));
    return {
      ...pl,
      memberId: newSegs[segIdx].id,
      distanceFromOriginMm: Math.max(0, Math.round(pl.distanceFromOriginMm - segIdx * segLen)),
    };
  });

  return { ...project, joints, members, slabs, pointLoads };
}

// ============================================================================
// 4B. FOOLPROOF CANTILEVER GEOMETRY, MATCH PROPERTIES & CASCADE DELETE HELPERS
// ============================================================================

export type CantileverDirOption = 'AUTO' | '+X' | '-X' | '+Z' | '-Z';

/**
 * Computes exact 2D plan offset (dxMm, dzMm) of length `spanMm` perpendicular (or axis-aligned)
 * to beam (j1 -> j2), NEVER collapsing into a zero-area parallel line!
 */
export function computeCantileverProjectionOffsetMm(
  j1: { x: number; z: number },
  j2: { x: number; z: number },
  spanMm: number,
  direction: CantileverDirOption = 'AUTO',
  sideSign?: 1 | -1,
  hintPoint?: { x: number; z: number },
  buildingCenter?: { x: number; z: number }
): { dxMm: number; dzMm: number; resolvedSign: 1 | -1 } {
  const bx = j2.x - j1.x;
  const bz = j2.z - j1.z;
  const bLen = Math.max(Math.hypot(bx, bz), 1);
  const ux = bx / bLen;
  const uz = bz / bLen;

  // Unit perpendicular normal n1 = (-uz, ux)
  const nx = -uz;
  const nz = ux;

  // If an explicit direction (+X, -X, +Z, -Z) is requested AND it is NOT nearly parallel to the beam, honor it:
  if (direction && direction !== 'AUTO') {
    const dirVec =
      direction === '+X' ? { x: 1, z: 0 } :
      direction === '-X' ? { x: -1, z: 0 } :
      direction === '+Z' ? { x: 0, z: 1 } : { x: 0, z: -1 };
    const dotParallel = Math.abs(ux * dirVec.x + uz * dirVec.z);
    if (dotParallel < 0.85) {
      // Project along the perpendicular normal side that aligns with dirVec (keeps clean 90-deg slab corners even on skewed beams!)
      const sign: 1 | -1 = nx * dirVec.x + nz * dirVec.z >= 0 ? 1 : -1;
      return {
        dxMm: Math.round(nx * sign * spanMm) || 0,
        dzMm: Math.round(nz * sign * spanMm) || 0,
        resolvedSign: sign,
      };
    }
    // Otherwise direction was parallel to beam (e.g. '-Z' on a Z-beam) -> fall through to perpendicular outward!
  }

  let sign: 1 | -1 = sideSign || 1;
  const midX = 0.5 * (j1.x + j2.x);
  const midZ = 0.5 * (j1.z + j2.z);

  if (!sideSign) {
    if (hintPoint) {
      const toHintX = hintPoint.x - midX;
      const toHintZ = hintPoint.z - midZ;
      const dot = nx * toHintX + nz * toHintZ;
      if (Math.abs(dot) > 1) {
        sign = dot >= 0 ? 1 : -1;
      } else if (buildingCenter) {
        const outX = midX - buildingCenter.x;
        const outZ = midZ - buildingCenter.z;
        sign = nx * outX + nz * outZ >= 0 ? 1 : -1;
      }
    } else if (buildingCenter) {
      const outX = midX - buildingCenter.x;
      const outZ = midZ - buildingCenter.z;
      sign = nx * outX + nz * outZ >= 0 ? 1 : -1;
    }
  }

  return {
    dxMm: Math.round(nx * sign * spanMm) || 0,
    dzMm: Math.round(nz * sign * spanMm) || 0,
    resolvedSign: sign,
  };
}

export function attachCantileverSlabToBeam(
  project: StructuralProject,
  beamId: number,
  opts: {
    spanMm: number;
    direction: CantileverDirOption;
    thicknessMm: number;
    fck: number;
    fy: number;
    clickHint?: { x: number; z: number };
  }
): { project: StructuralProject; message: string } {
  const bm = project.members.find((m) => m.id === beamId && m.category === 'beam');
  if (!bm) {
    return { project, message: 'Please click a horizontal Floor Beam to attach a Cantilever Slab.' };
  }
  const j1 = project.joints.find((j) => j.id === bm.originJointId);
  const j2 = project.joints.find((j) => j.id === bm.terminalJointId);
  if (!j1 || !j2) return { project, message: 'Beam end joints not found.' };

  const beamLevelY = Math.round(0.5 * (j1.y + j2.y));
  const lvlJoints = project.joints.filter((j) => Math.abs(j.y - beamLevelY) <= 45);
  const cx = lvlJoints.length ? lvlJoints.reduce((s, j) => s + j.x, 0) / lvlJoints.length : 0;
  const cz = lvlJoints.length ? lvlJoints.reduce((s, j) => s + j.z, 0) / lvlJoints.length : 0;

  const span = Math.max(400, opts.spanMm || 1200);
  const projOff = computeCantileverProjectionOffsetMm(
    j1,
    j2,
    span,
    opts.direction,
    undefined,
    opts.clickHint,
    { x: cx, z: cz }
  );

  const len = Math.max(600, Math.round(Math.hypot(j2.x - j1.x, j2.z - j1.z)));

  // Check if this beam ALREADY has a cantilever on the same side -> update it cleanly instead of duplicate stacking!
  const existingIdx = project.slabs.findIndex(
    (s) =>
      s.type === 'cantilever' &&
      s.supportingBeamIds.includes(bm.id) &&
      (s.cantileverSideSign === undefined || s.cantileverSideSign === projOff.resolvedSign)
  );

  if (existingIdx !== -1) {
    const existing = project.slabs[existingIdx];
    const updated: SlabPanel = {
      ...existing,
      cantileverSpanMm: span,
      cantileverDirection: opts.direction,
      cantileverSideSign: projOff.resolvedSign,
      lx: span,
      ly: len,
      thickness: Math.max(opts.thicknessMm, 135),
      fck: opts.fck,
      fy: opts.fy,
    };
    const nextSlabs = [...project.slabs];
    nextSlabs[existingIdx] = updated;
    return {
      project: { ...project, slabs: nextSlabs },
      message: `Updated Cantilever Slab ${existing.label} on ${bm.label} (Span ${span} mm)`,
    };
  }

  const nextSid = Math.max(0, ...project.slabs.map((s) => s.id)) + 1;
  const existingLabels = new Set(
    project.slabs
      .filter((s) => Math.abs(s.levelY - beamLevelY) <= 45)
      .map((s) => s.label.toUpperCase())
  );
  let csNum = 1;
  while (existingLabels.has(`CS${csNum}`)) csNum++;
  const label = `CS${csNum}`;

  const created: SlabPanel = {
    id: nextSid,
    label,
    type: 'cantilever',
    levelY: beamLevelY,
    cornerJointIds: [j1.id, j2.id],
    supportingBeamIds: [bm.id],
    cantileverSpanMm: span,
    cantileverDirection: opts.direction,
    cantileverSideSign: projOff.resolvedSign,
    lx: span,
    ly: len,
    thickness: Math.max(opts.thicknessMm, 100),
    liveLoad: 3.0,
    floorFinish: 1.2,
    roomUsage: 'Cantilever Balcony / Chajja',
    fck: opts.fck,
    fy: opts.fy,
    cover: 20,
    edgeCondition: 'three_discontinuous_one_long_cont',
  };

  return {
    project: { ...project, slabs: [...project.slabs, created] },
    message: `Attached Cantilever Slab ${label} (${span} mm projection) on Beam ${bm.label}`,
  };
}

export type MatchPropertySource =
  | { kind: 'member'; id: number }
  | { kind: 'slab'; id: number };

export function applyMatchedPropertiesToTarget(
  project: StructuralProject,
  source: MatchPropertySource,
  target: MatchPropertySource
): { project: StructuralProject; message: string } {
  if (source.kind === target.kind && source.id === target.id) {
    return { project, message: 'Source and target are the same element — click another element to paste properties.' };
  }

  if (source.kind === 'slab' && target.kind === 'slab') {
    const srcSlab = project.slabs.find((s) => s.id === source.id);
    const dstSlab = project.slabs.find((s) => s.id === target.id);
    if (!srcSlab || !dstSlab) return { project, message: 'Source or target slab not found.' };
    const nextSlabs = project.slabs.map((s) =>
      s.id === dstSlab.id
        ? {
            ...s,
            thickness: srcSlab.thickness,
            liveLoad: srcSlab.liveLoad,
            floorFinish: srcSlab.floorFinish,
            sunkenDepthMm: srcSlab.sunkenDepthMm,
            roomUsage: srcSlab.roomUsage,
            fck: srcSlab.fck,
            fy: srcSlab.fy,
            cover: srcSlab.cover,
            edgeCondition: srcSlab.edgeCondition,
             ...(s.type === 'cantilever' && srcSlab.type === 'cantilever'
              ? { cantileverSpanMm: srcSlab.cantileverSpanMm, lx: srcSlab.cantileverSpanMm || s.lx }
              : {}),
          }
        : s
    );
    return {
      project: { ...project, slabs: nextSlabs },
      message: `Matched Slab properties (${srcSlab.thickness}mm, M${srcSlab.fck}, LL ${srcSlab.liveLoad} kPa) from ${srcSlab.label} -> ${dstSlab.label}`,
    };
  }

  if (source.kind === 'member' && target.kind === 'member') {
    const srcMem = project.members.find((m) => m.id === source.id);
    const dstMem = project.members.find((m) => m.id === target.id);
    if (!srcMem || !dstMem) return { project, message: 'Source or target member not found.' };

    const srcIsBeam = srcMem.category === 'beam';
    const dstIsBeam = dstMem.category === 'beam';

    if (srcIsBeam && dstIsBeam) {
      const nextBeamOverrides = { ...project.designOverrides.beams };
      if (nextBeamOverrides[srcMem.id]) {
        nextBeamOverrides[dstMem.id] = { ...nextBeamOverrides[srcMem.id] };
      }
      return {
        project: {
          ...project,
          designOverrides: { ...project.designOverrides, beams: nextBeamOverrides },
          members: project.members.map((m) =>
            m.id === dstMem.id
              ? {
                  ...m,
                  b: srcMem.b,
                  D: srcMem.D,
                  fck: srcMem.fck,
                  fy: srcMem.fy,
                  fys: srcMem.fys,
                  cover: srcMem.cover,
                  wallBrickLoadKnPerM: srcMem.wallBrickLoadKnPerM,
                  wallThicknessMm: srcMem.wallThicknessMm,
                  wallHeightMm: srcMem.wallHeightMm,
                  wallOpeningPercent: srcMem.wallOpeningPercent,
                  masonryUnitWeightKnM3: srcMem.masonryUnitWeightKnM3,
                  releasesOrigin: [...srcMem.releasesOrigin],
                  releasesTerminal: [...srcMem.releasesTerminal],
                  groupTag: srcMem.groupTag,
                }
              : m
          ),
        },
        message: `Matched Beam properties (${srcMem.b}×${srcMem.D}, M${srcMem.fck}/Fe${srcMem.fy}, Wall ${srcMem.wallBrickLoadKnPerM} kN/m) from ${srcMem.label} -> ${dstMem.label}`,
      };
    }

    if (!srcIsBeam && !dstIsBeam) {
      const nextColOverrides = { ...project.designOverrides.columns };
      if (nextColOverrides[srcMem.id]) {
        nextColOverrides[dstMem.id] = { ...nextColOverrides[srcMem.id] };
      }
      return {
        project: {
          ...project,
          designOverrides: { ...project.designOverrides, columns: nextColOverrides },
          members: project.members.map((m) =>
            m.id === dstMem.id
              ? {
                  ...m,
                  category: srcMem.category,
                  b: srcMem.b,
                  D: srcMem.D,
                  alphaDeg: srcMem.alphaDeg,
                  fck: srcMem.fck,
                  fy: srcMem.fy,
                  fys: srcMem.fys,
                  cover: srcMem.cover,
                  groupTag: srcMem.groupTag,
                }
              : m
          ),
        },
        message: `Matched Vertical Member properties (${srcMem.b}×${srcMem.D}, α=${srcMem.alphaDeg}°, M${srcMem.fck}) from ${srcMem.label} -> ${dstMem.label}`,
      };
    }

    // Cross-category (Beam <-> Column): match material grades safely without corrupting dimensions!
    return {
      project: {
        ...project,
        members: project.members.map((m) =>
          m.id === dstMem.id ? { ...m, fck: srcMem.fck, fy: srcMem.fy, fys: srcMem.fys } : m
        ),
      },
      message: `Matched material grades (M${srcMem.fck}/Fe${srcMem.fy}) from ${srcMem.label} -> ${dstMem.label} (section dimensions kept safe across Beam/Column types)`,
    };
  }

  return {
    project,
    message: 'Cannot paste between Slab and Frame Member — click another element of the same type or click "Pick New Source".',
  };
}

/**
 * Removes any dangling loads, slab references, footing assignments, and design overrides
 * after joints or members are deleted.
 */
export function purgeDanglingReferences(project: StructuralProject): StructuralProject {
  const validJoints = new Set(project.joints.map((j) => j.id));
  const members = project.members.filter(
    (m) => validJoints.has(m.originJointId) && validJoints.has(m.terminalJointId)
  );
  const validMembers = new Set(members.map((m) => m.id));

  const slabs = project.slabs.filter((s) => {
    const allCornersOk = s.cornerJointIds.every((jid) => validJoints.has(jid));
    const hasSupportBeam = s.supportingBeamIds.some((bid) => validMembers.has(bid));
    return allCornersOk && (s.supportingBeamIds.length === 0 || hasSupportBeam);
  }).map((s) => ({
    ...s,
    supportingBeamIds: s.supportingBeamIds.filter((bid) => validMembers.has(bid)),
  }));

  const jointLoads = project.jointLoads.filter((jl) => validJoints.has(jl.jointId));
  const pointLoads = project.pointLoads.filter((pl) => validMembers.has(pl.memberId));
  const udLoads = project.udLoads.filter((ul) => validMembers.has(ul.memberId));
  const trapLoads = project.trapLoads.filter((tl) => validMembers.has(tl.memberId));
  const combinedFootingPairs = project.combinedFootingPairs.filter(
    (p) => validJoints.has(p.jointIdA) && validJoints.has(p.jointIdB)
  );

  const nextBeamsOv = { ...project.designOverrides.beams };
  Object.keys(nextBeamsOv).forEach((k) => {
    if (!validMembers.has(Number(k))) delete nextBeamsOv[Number(k)];
  });
  const nextColsOv = { ...project.designOverrides.columns };
  Object.keys(nextColsOv).forEach((k) => {
    if (!validMembers.has(Number(k))) delete nextColsOv[Number(k)];
  });
  const nextFtgsOv = { ...project.designOverrides.footings };
  Object.keys(nextFtgsOv).forEach((k) => {
    if (!validJoints.has(Number(k))) delete nextFtgsOv[Number(k)];
  });

  return {
    ...project,
    members,
    slabs,
    jointLoads,
    pointLoads,
    udLoads,
    trapLoads,
    combinedFootingPairs,
    designOverrides: {
      beams: nextBeamsOv,
      columns: nextColsOv,
      footings: nextFtgsOv,
    },
  };
}

export function renumberAllElementsSequentially(project: StructuralProject): StructuralProject {
  // Sort joints Y -> Z -> X
  const sortedJoints = [...project.joints].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  const jLabelMap = new Map<number, string>();
  sortedJoints.forEach((j, i) => jLabelMap.set(j.id, `J${i + 1}`));
  const joints = project.joints.map((j) => ({ ...j, label: jLabelMap.get(j.id) || j.label }));
  const jointMap = new Map(joints.map((j) => [j.id, j]));

  // Renumber columns consistently by (X, Z) plan position so collinear vertical stacks share C1, C2...
  const colPosMap = new Map<string, string>();
  let colIdx = 1;
  let swIdx = 1;
  const vertMembers = project.members
    .filter((m) => m.category !== 'beam')
    .sort((a, b) => {
      const ja = jointMap.get(a.originJointId)!;
      const jb = jointMap.get(b.originJointId)!;
      return ja.z - jb.z || ja.x - jb.x || ja.y - jb.y;
    });

  for (const vm of vertMembers) {
    const j = jointMap.get(vm.originJointId)!;
    const key = `${Math.round(j.x / 50)}_${Math.round(j.z / 50)}_${vm.category}`;
    if (!colPosMap.has(key)) {
      colPosMap.set(key, vm.category === 'shear_wall' ? `SW${swIdx++}` : `C${colIdx++}`);
    }
  }

  // Renumber beams per floor level sequentially B1, B2... (horizontal X-beams first, then Z-beams!)
  const levels = Array.from(new Set(joints.map((j) => Math.round(j.y)))).sort((a, b) => a - b);
  const beamLabelMap = new Map<number, string>();
  for (const ly of levels) {
    let bSeq = 1;
    const lvlBeams = project.members
      .filter((m) => {
        if (m.category !== 'beam') return false;
        const j1 = jointMap.get(m.originJointId)!;
        const j2 = jointMap.get(m.terminalJointId)!;
        return Math.abs(0.5 * (j1.y + j2.y) - ly) <= 45;
      })
      .sort((a, b) => {
        const a1 = jointMap.get(a.originJointId)!, a2 = jointMap.get(a.terminalJointId)!;
        const b1 = jointMap.get(b.originJointId)!, b2 = jointMap.get(b.terminalJointId)!;
        const aHoriz = Math.abs(a2.x - a1.x) >= Math.abs(a2.z - a1.z) ? 0 : 1;
        const bHoriz = Math.abs(b2.x - b1.x) >= Math.abs(b2.z - b1.z) ? 0 : 1;
        return aHoriz - bHoriz || Math.min(a1.z, a2.z) - Math.min(b1.z, b2.z) || Math.min(a1.x, a2.x) - Math.min(b1.x, b2.x);
      });
    lvlBeams.forEach((bm) => beamLabelMap.set(bm.id, `B${bSeq++}`));
  }

  const members = project.members.map((m) => {
    if (m.category === 'beam') {
      return { ...m, label: beamLabelMap.get(m.id) || m.label };
    }
    const j = jointMap.get(m.originJointId)!;
    const key = `${Math.round(j.x / 50)}_${Math.round(j.z / 50)}_${m.category}`;
    return { ...m, label: colPosMap.get(key) || m.label };
  });

  // Renumber slabs per floor S1, S2...
  const slabLabelMap = new Map<number, string>();
  for (const ly of levels) {
    let sSeq = 1;
    let csSeq = 1;
    project.slabs
      .filter((s) => Math.abs(s.levelY - ly) <= 45)
      .forEach((s) => {
        slabLabelMap.set(s.id, s.type === 'cantilever' ? `CS${csSeq++}` : `S${sSeq++}`);
      });
  }
  const slabs = project.slabs.map((s) => ({ ...s, label: slabLabelMap.get(s.id) || s.label }));

  return { ...project, joints, members, slabs };
}

// ============================================================================
// 5. PRE-DESIGN STRUCTURAL MODEL READINESS AUDIT & VALIDATOR
// ============================================================================

export interface ModelReadinessCheckItem {
  severity: 'pass' | 'warning' | 'error';
  category: string;
  message: string;
}

export interface ModelReadinessReport {
  isReadyForAnalysis: boolean;
  readyScorePercent: number;
  items: ModelReadinessCheckItem[];
}

export function validateModelReadiness(project: StructuralProject): ModelReadinessReport {
  const items: ModelReadinessCheckItem[] = [];
  const supports = project.joints.filter((j) => j.isSupport && j.restraints.some(Boolean));
  const beams = project.members.filter((m) => m.category === 'beam');
  const cols = project.members.filter((m) => m.category !== 'beam');

  // 1. Supports Check
  if (supports.length === 0) {
    items.push({
      severity: 'error',
      category: 'Boundary Supports',
      message: 'No restrained base supports found. Place columns from Level 0 or mark base joints as Fixed/Pinned Supports.',
    });
  } else if (supports.length < 3) {
    items.push({
      severity: 'warning',
      category: 'Boundary Supports',
      message: `Only ${supports.length} support(s) defined. Ensure 3D space-frame rotational stability.`,
    });
  } else {
    items.push({
      severity: 'pass',
      category: 'Boundary Supports',
      message: `${supports.length} base supports properly restrained.`,
    });
  }

  // 2. Members & Vertical Load Path Check
  if (project.members.length === 0) {
    items.push({
      severity: 'error',
      category: 'Structural Framing',
      message: 'No structural members drawn yet. Use Draw Beam / Place Column on the 2D CAD Plan or import a DXF.',
    });
  } else {
    items.push({
      severity: 'pass',
      category: 'Structural Framing',
      message: `${beams.length} Beams and ${cols.length} Columns / Shear Walls defined across building levels.`,
    });
  }

  // 3. Orphan / Disconnected Joints Check
  const connectedJointIds = new Set<number>();
  for (const m of project.members) {
    connectedJointIds.add(m.originJointId);
    connectedJointIds.add(m.terminalJointId);
  }
  const orphanJoints = project.joints.filter((j) => !connectedJointIds.has(j.id));
  if (orphanJoints.length > 0) {
    items.push({
      severity: 'warning',
      category: 'Connectivity',
      message: `${orphanJoints.length} isolated joint(s) (${orphanJoints.slice(0, 4).map((j) => j.label).join(', ')}) have no connected members.`,
    });
  } else if (project.joints.length > 0) {
    items.push({
      severity: 'pass',
      category: 'Connectivity',
      message: `All ${project.joints.length} joints are connected into the space frame.`,
    });
  }

  // 4. Slabs & Gravity Loads Description Check
  const beamsWithWallLoads = beams.filter((b) => b.wallBrickLoadKnPerM > 0).length;
  const totalManualLoads = project.jointLoads.length + project.pointLoads.length + project.udLoads.length + project.trapLoads.length;
  if (project.slabs.length === 0 && totalManualLoads === 0 && beamsWithWallLoads === 0) {
    items.push({
      severity: 'warning',
      category: 'Loads & Slabs',
      message: 'No floor slabs, masonry wall loads, or manual loads added yet (only member self-weight will act). Click inside beam bays with the Slab Tool or add Wall Loads.',
    });
  } else {
    items.push({
      severity: 'pass',
      category: 'Loads & Slabs',
      message: `${project.slabs.length} Slabs, ${project.staircases.length} Staircases, ${beamsWithWallLoads} Wall-loaded Beams, and ${totalManualLoads} custom loads described.`,
    });
  }

  // 5. IS 456 Exposure Condition vs Grade/Cover Check
  const exp = project.namePlate.exposureCondition || 'Moderate';
  const req = getExposureRequirements(exp);
  const lowFckCount = project.members.filter((m) => m.fck < req.minFck).length;
  if (lowFckCount > 0) {
    items.push({
      severity: 'warning',
      category: 'IS 456 Durability',
      message: `${lowFckCount} member(s) have concrete grade below M${req.minFck} recommended for '${exp}' exposure (IS 456 Table 5).`,
    });
  } else if (project.members.length > 0) {
    items.push({
      severity: 'pass',
      category: 'IS 456 Durability',
      message: `Material grades satisfy IS 456 '${exp}' exposure durability (min M${req.minFck}).`,
    });
  }

  const hasError = items.some((i) => i.severity === 'error');
  const warnCount = items.filter((i) => i.severity === 'warning').length;
  const score = hasError ? 35 : Math.max(65, 100 - warnCount * 10);

  return {
    isReadyForAnalysis: !hasError && project.joints.length >= 2 && project.members.length >= 1,
    readyScorePercent: score,
    items,
  };
}
