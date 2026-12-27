import { DOF6, Joint, Member, SlabPanel, StructuralProject } from '../types/structural';
import { BuildingDesignBundle } from './foundations';
import {
  addBeamWithAutoIntersectionSplit,
  findOrCreateJointAt,
  purgeDanglingReferences,
} from './cadOperations';

// ============================================================================
// 1. MULTI-SELECTION DATA MODEL & AUTOCAD WINDOW / CROSSING BOX SELECTION
// ============================================================================

export interface CadMultiSelection {
  memberIds: number[];
  slabIds: number[];
  jointIds: number[];
}

export const EMPTY_MULTI_SELECTION: CadMultiSelection = {
  memberIds: [],
  slabIds: [],
  jointIds: [],
};

export function countSelectedItems(sel: CadMultiSelection): number {
  return sel.memberIds.length + sel.slabIds.length + sel.jointIds.length;
}

function segmentIntersectsRect(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number
): boolean {
  // Liang-Barsky parametric clipping
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const checks: [number, number][] = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dz, z1 - minZ],
    [dz, maxZ - z1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

/**
 * AutoCAD-style Box Selection on active floor level `levelY`:
 * - `crossing = false` (Left -> Right Blue Window): strictly inside `[minX..maxX, minZ..maxZ]`
 * - `crossing = true`  (Right -> Left Green Dashed Crossing): inside OR touching/crossing box!
 */
export function computeBoxSelectionAtLevel(
  project: StructuralProject,
  levelY: number,
  startX: number,
  startZ: number,
  endX: number,
  endZ: number
): { selection: CadMultiSelection; isCrossing: boolean } {
  const isCrossing = endX < startX;
  const minX = Math.min(startX, endX);
  const maxX = Math.max(startX, endX);
  const minZ = Math.min(startZ, endZ);
  const maxZ = Math.max(startZ, endZ);

  const jointMap = new Map(project.joints.map((j) => [j.id, j]));
  const ptInside = (x: number, z: number) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;

  const jointIds: number[] = [];
  for (const j of project.joints) {
    if (Math.abs(j.y - levelY) > 45) continue;
    if (ptInside(j.x, j.z)) jointIds.push(j.id);
  }

  const memberIds: number[] = [];
  for (const m of project.members) {
    const j1 = jointMap.get(m.originJointId);
    const j2 = jointMap.get(m.terminalJointId);
    if (!j1 || !j2) continue;

    if (m.category === 'beam') {
      if (Math.abs(0.5 * (j1.y + j2.y) - levelY) > 45) continue;
      if (isCrossing) {
        if (segmentIntersectsRect(j1.x, j1.z, j2.x, j2.z, minX, minZ, maxX, maxZ)) {
          memberIds.push(m.id);
        }
      } else if (ptInside(j1.x, j1.z) && ptInside(j2.x, j2.z)) {
        memberIds.push(m.id);
      }
    } else {
      const yLo = Math.min(j1.y, j2.y);
      const yHi = Math.max(j1.y, j2.y);
      const onLvl = levelY === 0 ? yLo <= 25 : yHi >= levelY - 35 && yLo <= levelY + 35;
      if (!onLvl) continue;
      const cx = j2.x;
      const cz = j2.z;
      const halfW = (m.alphaDeg % 180 !== 0 ? m.b : m.D) / 2;
      const halfH = (m.alphaDeg % 180 !== 0 ? m.D : m.b) / 2;
      if (isCrossing) {
        if (cx + halfW >= minX && cx - halfW <= maxX && cz + halfH >= minZ && cz - halfH <= maxZ) {
          memberIds.push(m.id);
        }
      } else if (cx - halfW >= minX && cx + halfW <= maxX && cz - halfH >= minZ && cz + halfH <= maxZ) {
        memberIds.push(m.id);
      }
    }
  }

  const slabIds: number[] = [];
  for (const s of project.slabs) {
    if (Math.abs(s.levelY - levelY) > 45) continue;
    const pts = s.cornerJointIds.map((id) => jointMap.get(id)).filter((j): j is Joint => Boolean(j));
    if (pts.length === 0) continue;
    if (isCrossing) {
      const sMinX = Math.min(...pts.map((p) => p.x));
      const sMaxX = Math.max(...pts.map((p) => p.x));
      const sMinZ = Math.min(...pts.map((p) => p.z));
      const sMaxZ = Math.max(...pts.map((p) => p.z));
      if (sMaxX >= minX && sMinX <= maxX && sMaxZ >= minZ && sMinZ <= maxZ) {
        slabIds.push(s.id);
      }
    } else if (pts.every((p) => ptInside(p.x, p.z))) {
      slabIds.push(s.id);
    }
  }

  return { selection: { memberIds, slabIds, jointIds }, isCrossing };
}

export type SmartSelectionFilterKind =
  | 'all_floor_beams'
  | 'perimeter_floor_beams'
  | 'all_floor_columns'
  | 'all_building_columns'
  | 'all_floor_slabs'
  | 'same_section_size'
  | 'all_unsafe_elements';

export function selectBySmartFilter(
  project: StructuralProject,
  levelY: number,
  filter: SmartSelectionFilterKind,
  referenceMemberId?: number | null,
  designs?: BuildingDesignBundle | null
): CadMultiSelection {
  const jointMap = new Map(project.joints.map((j) => [j.id, j]));

  if (filter === 'all_floor_beams') {
    const memberIds = project.members
      .filter((m) => {
        if (m.category !== 'beam') return false;
        const j1 = jointMap.get(m.originJointId);
        const j2 = jointMap.get(m.terminalJointId);
        return j1 && j2 && Math.abs(0.5 * (j1.y + j2.y) - levelY) <= 45;
      })
      .map((m) => m.id);
    return { memberIds, slabIds: [], jointIds: [] };
  }

  if (filter === 'perimeter_floor_beams') {
    const floorBeams = project.members.filter((m) => {
      if (m.category !== 'beam') return false;
      const j1 = jointMap.get(m.originJointId);
      const j2 = jointMap.get(m.terminalJointId);
      return j1 && j2 && Math.abs(0.5 * (j1.y + j2.y) - levelY) <= 45;
    });
    const xs = floorBeams.flatMap((b) => [jointMap.get(b.originJointId)!.x, jointMap.get(b.terminalJointId)!.x]);
    const zs = floorBeams.flatMap((b) => [jointMap.get(b.originJointId)!.z, jointMap.get(b.terminalJointId)!.z]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const tol = 60;
    const memberIds = floorBeams
      .filter((b) => {
        const j1 = jointMap.get(b.originJointId)!;
        const j2 = jointMap.get(b.terminalJointId)!;
        return (
          (Math.abs(j1.x - minX) < tol && Math.abs(j2.x - minX) < tol) ||
          (Math.abs(j1.x - maxX) < tol && Math.abs(j2.x - maxX) < tol) ||
          (Math.abs(j1.z - minZ) < tol && Math.abs(j2.z - minZ) < tol) ||
          (Math.abs(j1.z - maxZ) < tol && Math.abs(j2.z - maxZ) < tol)
        );
      })
      .map((b) => b.id);
    return { memberIds, slabIds: [], jointIds: [] };
  }

  if (filter === 'all_floor_columns') {
    const memberIds = project.members
      .filter((m) => {
        if (m.category === 'beam') return false;
        const j1 = jointMap.get(m.originJointId);
        const j2 = jointMap.get(m.terminalJointId);
        if (!j1 || !j2) return false;
        const yLo = Math.min(j1.y, j2.y);
        const yHi = Math.max(j1.y, j2.y);
        return levelY === 0 ? yLo <= 25 : yHi >= levelY - 35 && yLo <= levelY + 35;
      })
      .map((m) => m.id);
    return { memberIds, slabIds: [], jointIds: [] };
  }

  if (filter === 'all_building_columns') {
    return {
      memberIds: project.members.filter((m) => m.category !== 'beam').map((m) => m.id),
      slabIds: [],
      jointIds: [],
    };
  }

  if (filter === 'all_floor_slabs') {
    return {
      memberIds: [],
      slabIds: project.slabs.filter((s) => Math.abs(s.levelY - levelY) <= 45).map((s) => s.id),
      jointIds: [],
    };
  }

  if (filter === 'same_section_size' && referenceMemberId) {
    const ref = project.members.find((m) => m.id === referenceMemberId);
    if (ref) {
      return {
        memberIds: project.members
          .filter((m) => m.category === ref.category && m.b === ref.b && m.D === ref.D)
          .map((m) => m.id),
        slabIds: [],
        jointIds: [],
      };
    }
  }

  if (filter === 'all_unsafe_elements' && designs) {
    const unsafeMems = [
      ...designs.beams.filter((b) => !b.isSafe).map((b) => b.memberId),
      ...designs.columns.filter((c) => !c.isSafe).map((c) => c.memberId),
      ...designs.shearWalls.filter((w) => !w.isSafe).map((w) => w.memberId),
    ];
    const unsafeSlabs = designs.slabs.filter((s) => !s.isSafe).map((s) => s.slabId);
    return { memberIds: unsafeMems, slabIds: unsafeSlabs, jointIds: [] };
  }

  return EMPTY_MULTI_SELECTION;
}

// ============================================================================
// 2. DYNAMIC COORDINATE / DISTANCE COMMAND PARSER (AutoCAD F12 Style)
// ============================================================================

/**
 * Parses precision CAD coordinate/distance strings:
 * - `"3450, 2100"`    -> Absolute `(X=3450, Z=2100)`
 * - `"@4200, 0"`      -> Relative `(anchor.x + 4200, anchor.z + 0)`
 * - `"@3500<45"`      -> Polar `(anchor.x + 3500*cos(45°), anchor.z + 3500*sin(45°))`
 * - `"3425"`          -> Direct Distance `3425 mm` from `anchor` along vector toward `cursorDirTarget`!
 */
export function parseCadCoordinateInput(
  rawInput: string,
  anchor: { x: number; z: number } | null,
  cursorTarget: { x: number; z: number }
): { x: number; z: number } | null {
  const s = rawInput.trim();
  if (!s) return null;

  const base = anchor || { x: 0, z: 0 };

  // Polar: @L<Ang or L<Ang
  const polarMatch = s.match(/^(@)?\s*(-?\d+(?:\.\d+)?)\s*<\s*(-?\d+(?:\.\d+)?)$/);
  if (polarMatch) {
    const isRel = Boolean(polarMatch[1]) || Boolean(anchor);
    const len = parseFloat(polarMatch[2]);
    const angRad = (parseFloat(polarMatch[3]) * Math.PI) / 180;
    const ox = isRel ? base.x : 0;
    const oz = isRel ? base.z : 0;
    return {
      x: Math.round(ox + len * Math.cos(angRad)),
      z: Math.round(oz + len * Math.sin(angRad)),
    };
  }

  // Cartesian: @dX, dZ or X, Z
  const cartMatch = s.match(/^(@)?\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (cartMatch) {
    const isRel = Boolean(cartMatch[1]);
    const vx = parseFloat(cartMatch[2]);
    const vz = parseFloat(cartMatch[3]);
    return {
      x: Math.round((isRel ? base.x : 0) + vx),
      z: Math.round((isRel ? base.z : 0) + vz),
    };
  }

  // Single number: Direct Distance Entry along current anchor -> cursorTarget direction!
  const numMatch = s.match(/^(-?\d+(?:\.\d+)?)$/);
  if (numMatch && anchor) {
    const dist = parseFloat(numMatch[1]);
    let dx = cursorTarget.x - anchor.x;
    let dz = cursorTarget.z - anchor.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) {
      dx = 1;
      dz = 0;
    } else {
      dx /= len;
      dz /= len;
    }
    return {
      x: Math.round(anchor.x + dist * dx),
      z: Math.round(anchor.z + dist * dz),
    };
  }

  return null;
}

// ============================================================================
// 3. PARALLEL OFFSET BEAM GENERATOR (AUTO-CONNECTS & SPLITS BOUNDING BEAMS!)
// ============================================================================

export function createParallelOffsetBeam(
  project: StructuralProject,
  sourceBeamId: number,
  offsetDistMm: number,
  cursorHint: { x: number; z: number }
): { project: StructuralProject; message: string } {
  const src = project.members.find((m) => m.id === sourceBeamId && m.category === 'beam');
  if (!src) return { project, message: 'Select or click a horizontal Beam to offset.' };

  const j1 = project.joints.find((j) => j.id === src.originJointId);
  const j2 = project.joints.find((j) => j.id === src.terminalJointId);
  if (!j1 || !j2) return { project, message: 'Source beam joints missing.' };

  const levelY = Math.round(0.5 * (j1.y + j2.y));
  const bx = j2.x - j1.x;
  const bz = j2.z - j1.z;
  const bLen = Math.max(Math.hypot(bx, bz), 1);

  // Unit perpendicular normal (-bz/bLen, bx/bLen)
  const nx = -bz / bLen;
  const nz = bx / bLen;

  const midX = 0.5 * (j1.x + j2.x);
  const midZ = 0.5 * (j1.z + j2.z);
  const dotSide = (cursorHint.x - midX) * nx + (cursorHint.z - midZ) * nz;
  const sign = dotSide >= 0 ? 1 : -1;

  const dist = Math.max(150, Math.abs(offsetDistMm));
  const dxOff = Math.round(nx * sign * dist) || 0;
  const dzOff = Math.round(nz * sign * dist) || 0;

  const x1New = j1.x + dxOff;
  const z1New = j1.z + dzOff;
  const x2New = j2.x + dxOff;
  const z2New = j2.z + dzOff;

  // Use addBeamWithAutoIntersectionSplit so the offset beam automatically splits & frames into perpendicular bounding beams!
  const updated = addBeamWithAutoIntersectionSplit(
    project,
    x1New,
    z1New,
    x2New,
    z2New,
    levelY,
    {
      b: src.b,
      D: src.D,
      fck: src.fck,
      fy: src.fy,
      wallBrickLoadKnPerM: src.wallBrickLoadKnPerM,
      groupTag: src.groupTag || 'Secondary Offset Beam',
    }
  );

  return {
    project: updated,
    message: `Created parallel offset beam from ${src.label} at ${dist} mm offset (auto-connected at intersections)`,
  };
}

// ============================================================================
// 4. PRECISION BATCH MOVE, COPY / LINEAR ARRAY, MIRROR & BATCH PROPERTY APPLY
// ============================================================================

export function batchUpdateSelectedElements(
  project: StructuralProject,
  selection: CadMultiSelection,
  patch: {
    b?: number;
    D?: number;
    fck?: number;
    fy?: number;
    alphaDeg?: number;
    wallBrickLoadKnPerM?: number;
    releasePreset?: 'rigid' | 'pinned' | 'secondary_torsion_free';
    slabThickness?: number;
    slabLiveLoad?: number;
  }
): StructuralProject {
  const memSet = new Set(selection.memberIds);
  const slabSet = new Set(selection.slabIds);

  const members = project.members.map((m) => {
    if (!memSet.has(m.id)) return m;
    let releasesOrigin = m.releasesOrigin;
    let releasesTerminal = m.releasesTerminal;
    if (patch.releasePreset === 'rigid') {
      releasesOrigin = [false, false, false, false, false, false];
      releasesTerminal = [false, false, false, false, false, false];
    } else if (patch.releasePreset === 'pinned') {
      releasesOrigin = [false, false, false, false, true, true];
      releasesTerminal = [false, false, false, false, true, true];
    } else if (patch.releasePreset === 'secondary_torsion_free') {
      releasesOrigin = [false, false, false, true, false, true];
      releasesTerminal = [false, false, false, true, false, true];
    }

    const nextB = patch.b !== undefined ? patch.b : m.b;
    const nextD =
      m.category === 'circular_column'
        ? nextB
        : patch.D !== undefined
        ? patch.D
        : m.D;

    return {
      ...m,
      b: nextB,
      D: nextD,
      fck: patch.fck !== undefined ? patch.fck : m.fck,
      fy: patch.fy !== undefined ? patch.fy : m.fy,
      alphaDeg: patch.alphaDeg !== undefined && m.category !== 'beam' ? patch.alphaDeg : m.alphaDeg,
      wallBrickLoadKnPerM:
        patch.wallBrickLoadKnPerM !== undefined && m.category === 'beam'
          ? patch.wallBrickLoadKnPerM
          : m.wallBrickLoadKnPerM,
      releasesOrigin,
      releasesTerminal,
    };
  });

  const slabs = project.slabs.map((s) => {
    if (!slabSet.has(s.id)) return s;
    return {
      ...s,
      thickness: patch.slabThickness !== undefined ? patch.slabThickness : s.thickness,
      liveLoad: patch.slabLiveLoad !== undefined ? patch.slabLiveLoad : s.liveLoad,
      fck: patch.fck !== undefined ? patch.fck : s.fck,
      fy: patch.fy !== undefined ? patch.fy : s.fy,
    };
  });

  return { ...project, members, slabs };
}

export function transformSelectedElements(
  project: StructuralProject,
  selection: CadMultiSelection,
  mode: 'move' | 'copy',
  dxMm: number,
  dyMm: number,
  dzMm: number,
  copiesCount = 1
): { project: StructuralProject; message: string } {
  if (Math.abs(dxMm) < 1 && Math.abs(dyMm) < 1 && Math.abs(dzMm) < 1) {
    return { project, message: 'Specify a non-zero ΔX, ΔY, or ΔZ offset in mm.' };
  }

  const memSet = new Set(selection.memberIds);
  const slabSet = new Set(selection.slabIds);
  const involvedJointIds = new Set<number>(selection.jointIds);

  for (const m of project.members) {
    if (memSet.has(m.id)) {
      involvedJointIds.add(m.originJointId);
      involvedJointIds.add(m.terminalJointId);
    }
  }
  for (const s of project.slabs) {
    if (slabSet.has(s.id)) {
      s.cornerJointIds.forEach((jid) => involvedJointIds.add(jid));
    }
  }

  if (involvedJointIds.size === 0) {
    return { project, message: 'No joints or members selected to transform.' };
  }

  if (mode === 'move') {
    const nextJoints = project.joints.map((j) =>
      involvedJointIds.has(j.id)
        ? { ...j, x: Math.round(j.x + dxMm), y: Math.round(j.y + dyMm), z: Math.round(j.z + dzMm) }
        : j
    );
    const nextSlabs = project.slabs.map((s) =>
      slabSet.has(s.id) || s.cornerJointIds.every((jid) => involvedJointIds.has(jid))
        ? { ...s, levelY: Math.round(s.levelY + dyMm) }
        : s
    );
    return {
      project: { ...project, joints: nextJoints, slabs: nextSlabs },
      message: `Moved ${involvedJointIds.size} joints & connected elements by (${dxMm}, ${dyMm}, ${dzMm}) mm`,
    };
  }

  // Copy / Linear Array (`copiesCount` repetitions at k * (dx, dy, dz))
  const nCopies = Math.max(1, Math.min(20, copiesCount));
  let joints = [...project.joints];
  const members = [...project.members];
  const slabs = [...project.slabs];
  let nextMid = Math.max(0, ...members.map((m) => m.id)) + 1;
  let nextSid = Math.max(0, ...slabs.map((s) => s.id)) + 1;
  const origJointMap = new Map(project.joints.map((j) => [j.id, j]));

  for (let rep = 1; rep <= nCopies; rep++) {
    const stepDx = dxMm * rep;
    const stepDy = dyMm * rep;
    const stepDz = dzMm * rep;

    const jRemap = new Map<number, number>();
    for (const jid of involvedJointIds) {
      const oj = origJointMap.get(jid);
      if (!oj) continue;
      const ny = Math.round(oj.y + stepDy);
      const res = findOrCreateJointAt(
        joints,
        oj.x + stepDx,
        ny,
        oj.z + stepDz,
        ny === 0 && oj.isSupport,
        30
      );
      joints = res.joints;
      jRemap.set(jid, res.jointId);
    }

    const mRemap = new Map<number, number>();
    for (const m of project.members) {
      if (!memSet.has(m.id)) continue;
      const nj1 = jRemap.get(m.originJointId);
      const nj2 = jRemap.get(m.terminalJointId);
      if (!nj1 || !nj2 || nj1 === nj2) continue;
      const dup = members.find(
        (ex) =>
          ex.category === m.category &&
          ((ex.originJointId === nj1 && ex.terminalJointId === nj2) ||
            (ex.originJointId === nj2 && ex.terminalJointId === nj1))
      );
      if (dup) {
        mRemap.set(m.id, dup.id);
        continue;
      }
      const newId = nextMid++;
      mRemap.set(m.id, newId);
      members.push({
        ...m,
        id: newId,
        label: `${m.label}_C${rep}`,
        originJointId: nj1,
        terminalJointId: nj2,
      });
    }

    for (const s of project.slabs) {
      if (!slabSet.has(s.id)) continue;
      const newCorners = s.cornerJointIds.map((cid) => jRemap.get(cid) || cid);
      const newBeams = s.supportingBeamIds.map((bid) => mRemap.get(bid) || bid);
      slabs.push({
        ...s,
        id: nextSid++,
        label: `${s.label}_C${rep}`,
        levelY: Math.round(s.levelY + stepDy),
        cornerJointIds: newCorners,
        supportingBeamIds: newBeams,
      });
    }
  }

  return {
    project: { ...project, joints, members, slabs },
    message: `Created ${nCopies} array copy/copies at spacing (${dxMm}, ${dyMm}, ${dzMm}) mm`,
  };
}

export function deleteMultiSelectedElements(
  project: StructuralProject,
  selection: CadMultiSelection
): StructuralProject {
  const memSet = new Set(selection.memberIds);
  const slabSet = new Set(selection.slabIds);
  const jntSet = new Set(selection.jointIds);

  return purgeDanglingReferences({
    ...project,
    joints: project.joints.filter((j) => !jntSet.has(j.id)),
    members: project.members.filter((m) => !memSet.has(m.id)),
    slabs: project.slabs.filter((s) => !slabSet.has(s.id)),
  });
}
