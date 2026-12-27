import {
  DOF6,
  Joint,
  Member,
  SlabPanel,
  StructuralProject,
} from '../types/structural';
import { BuildingDesignBundle } from './foundations';
import { createDefaultProjectSettings } from './presets';
import { computeCantileverProjectionOffsetMm } from './cadOperations';

// ============================================================================
// 1. CLEAN-ROOM ASCII .DXF CENTERLINE IMPORTER (AUTO-SPLITTING & MULTI-STOREY)
// ============================================================================

interface RawLine2D {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  layer: string;
}

interface RawPoint2D {
  x: number;
  z: number;
  layer: string;
}

export interface DxfImportOptions {
  projectName: string;
  numberOfStoreys: number;
  plinthHeightMm: number;
  storeyHeightMm: number;
  beamB: number;
  beamD: number;
  colB: number;
  colD: number;
  slabThicknessMm: number;
  fck: number;
  fy: number;
  wallBrickLoadKnPerM: number;
  targetLayerFilter?: string; // Optional CAD layer name filter (e.g. 'S_CENTERLINE'); blank imports primary structural layer or all geometry
}

export function parseDxfCenterlineToProject(
  dxfText: string,
  opts: DxfImportOptions
): StructuralProject {
  const rawLines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const pairs: { code: number; val: string }[] = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const c = parseInt(rawLines[i].trim(), 10);
    if (!Number.isNaN(c)) {
      pairs.push({ code: c, val: rawLines[i + 1].trim() });
    }
  }

  const lines2d: RawLine2D[] = [];
  const points2d: RawPoint2D[] = [];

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
    if (inEntities && p.code === 0 && p.val === 'ENDSEC') {
      break;
    }

    if (inEntities && p.code === 0) {
      const entType = p.val;
      idx++;
      let layer = '0';
      let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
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
        } else if (entType === 'POINT' || entType === 'CIRCLE') {
          if (ep.code === 10) x1 = parseFloat(ep.val);
          if (ep.code === 20) y1 = parseFloat(ep.val);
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

      if (entType === 'LINE' && Math.hypot(x2 - x1, y2 - y1) > 20) {
        lines2d.push({ x1, z1: y1, x2, z2: y2, layer });
      } else if (entType === 'POINT' || entType === 'CIRCLE') {
        points2d.push({ x: x1, z: y1, layer });
      } else if (entType === 'LWPOLYLINE' && polyPts.length >= 2) {
        for (let k = 0; k < polyPts.length - 1; k++) {
          lines2d.push({
            x1: polyPts[k].x,
            z1: polyPts[k].y,
            x2: polyPts[k + 1].x,
            z2: polyPts[k + 1].y,
            layer,
          });
        }
        if (isClosedPoly && polyPts.length >= 3) {
          const last = polyPts[polyPts.length - 1];
          lines2d.push({ x1: last.x, z1: last.y, x2: polyPts[0].x, z2: polyPts[0].y, layer });
        }
      }
      continue;
    }
    idx++;
  }

  // Auto-detect structural centerline layer if user left filter blank
  const preferredStructuralLayer = lines2d.find((l) =>
    /^(s_centerline|s_beams|struct|centerline|framing)$/i.test(l.layer)
  )?.layer;
  const activeFilter =
    opts.targetLayerFilter?.trim().toLowerCase() ||
    (preferredStructuralLayer ? preferredStructuralLayer.toLowerCase() : '');

  let useLines = activeFilter
    ? lines2d.filter((l) => l.layer.toLowerCase() === activeFilter)
    : lines2d;
  let usePoints = activeFilter
    ? points2d.filter((pt) => pt.layer.toLowerCase() === activeFilter)
    : points2d;

  if (useLines.length === 0) {
    useLines = lines2d;
    usePoints = points2d;
  }
  if (useLines.length === 0) {
    throw new Error('No beam centerline LINE or LWPOLYLINE entities found in DXF file.');
  }

  // Auto-detect if DXF was drawn in meters (span < 100) and scale to mm!
  const maxCoordSpan = Math.max(
    ...useLines.map((l) => Math.max(Math.abs(l.x1), Math.abs(l.x2), Math.abs(l.z1), Math.abs(l.z2)))
  );
  const unitScale = maxCoordSpan < 150 ? 1000 : 1;

  const normLines = useLines.map((l) => ({
    x1: Math.round(l.x1 * unitScale),
    z1: Math.round(l.z1 * unitScale),
    x2: Math.round(l.x2 * unitScale),
    z2: Math.round(l.z2 * unitScale),
  }));
  const normPoints = usePoints.map((pt) => ({
    x: Math.round(pt.x * unitScale),
    z: Math.round(pt.z * unitScale),
  }));

  // Normalize coordinate origin so minX = 0, minZ = 0
  const minX = Math.min(...normLines.flatMap((l) => [l.x1, l.x2]));
  const minZ = Math.min(...normLines.flatMap((l) => [l.z1, l.z2]));
  normLines.forEach((l) => {
    l.x1 -= minX; l.x2 -= minX;
    l.z1 -= minZ; l.z2 -= minZ;
  });
  normPoints.forEach((pt) => {
    pt.x -= minX;
    pt.z -= minZ;
  });

  // Split every line at intersections with any other line OR column point lying on it!
  const splitSegments: { x1: number; z1: number; x2: number; z2: number }[] = [];
  const tol = 25; // 25 mm CAD snap tolerance

  for (let i = 0; i < normLines.length; i++) {
    const L1 = normLines[i];
    const dx1 = L1.x2 - L1.x1;
    const dz1 = L1.z2 - L1.z1;
    const len1 = Math.hypot(dx1, dz1);
    if (len1 < tol) continue;

    const tCuts: number[] = [0, 1];

    // Intersect with all other lines
    for (let j = 0; j < normLines.length; j++) {
      if (i === j) continue;
      const L2 = normLines[j];
      const dx2 = L2.x2 - L2.x1;
      const dz2 = L2.z2 - L2.z1;
      const denom = dx1 * dz2 - dz1 * dx2;
      if (Math.abs(denom) > 1e-4) {
        const t = ((L2.x1 - L1.x1) * dz2 - (L2.z1 - L1.z1) * dx2) / denom;
        const u = ((L2.x1 - L1.x1) * dz1 - (L2.z1 - L1.z1) * dx1) / denom;
        if (t >= -0.01 && t <= 1.01 && u >= -0.01 && u <= 1.01) {
          tCuts.push(Math.min(1, Math.max(0, t)));
        }
      } else {
        // Check collinear endpoint projections
        for (const ep of [{ x: L2.x1, z: L2.z1 }, { x: L2.x2, z: L2.z2 }]) {
          const tProj = ((ep.x - L1.x1) * dx1 + (ep.z - L1.z1) * dz1) / (len1 * len1);
          if (tProj > 0.01 && tProj < 0.99) {
            const px = L1.x1 + tProj * dx1;
            const pz = L1.z1 + tProj * dz1;
            if (Math.hypot(ep.x - px, ep.z - pz) <= tol) tCuts.push(tProj);
          }
        }
      }
    }

    // Also split at column POINT entities lying on the beam line
    for (const cp of normPoints) {
      const tProj = ((cp.x - L1.x1) * dx1 + (cp.z - L1.z1) * dz1) / (len1 * len1);
      if (tProj > 0.01 && tProj < 0.99) {
        const px = L1.x1 + tProj * dx1;
        const pz = L1.z1 + tProj * dz1;
        if (Math.hypot(cp.x - px, cp.z - pz) <= tol) tCuts.push(tProj);
      }
    }

    tCuts.sort((a, b) => a - b);
    const uniqueT: number[] = [];
    for (const t of tCuts) {
      if (uniqueT.length === 0 || (t - uniqueT[uniqueT.length - 1]) * len1 > tol) {
        uniqueT.push(t);
      }
    }

    for (let k = 0; k < uniqueT.length - 1; k++) {
      const ta = uniqueT[k], tb = uniqueT[k + 1];
      splitSegments.push({
        x1: Math.round(L1.x1 + ta * dx1),
        z1: Math.round(L1.z1 + ta * dz1),
        x2: Math.round(L1.x1 + tb * dx1),
        z2: Math.round(L1.z1 + tb * dz1),
      });
    }
  }

  // Deduplicate 2D plan nodes
  const planNodes: { idx: number; x: number; z: number; isColumn: boolean }[] = [];
  const findOrAddPlanNode = (x: number, z: number): number => {
    for (const pn of planNodes) {
      if (Math.hypot(pn.x - x, pn.z - z) <= tol) return pn.idx;
    }
    const idxNew = planNodes.length;
    planNodes.push({ idx: idxNew, x, z, isColumn: false });
    return idxNew;
  };

  const planEdges: { u: number; v: number }[] = [];
  const edgeKeySet = new Set<string>();

  for (const seg of splitSegments) {
    const u = findOrAddPlanNode(seg.x1, seg.z1);
    const v = findOrAddPlanNode(seg.x2, seg.z2);
    if (u === v) continue;
    const key = u < v ? `${u}_${v}` : `${v}_${u}`;
    if (!edgeKeySet.has(key)) {
      edgeKeySet.add(key);
      planEdges.push({ u, v });
    }
  }

  // Mark column plan nodes (from POINT/CIRCLE entities if present, else degree >= 2 intersections)
  if (normPoints.length > 0) {
    for (const cp of normPoints) {
      for (const pn of planNodes) {
        if (Math.hypot(pn.x - cp.x, pn.z - cp.z) <= tol * 2) {
          pn.isColumn = true;
        }
      }
    }
  }
  if (!planNodes.some((p) => p.isColumn)) {
    const deg = new Array(planNodes.length).fill(0);
    planEdges.forEach((e) => { deg[e.u]++; deg[e.v]++; });
    planNodes.forEach((pn, idx) => {
      if (deg[idx] >= 2) pn.isColumn = true;
    });
  }

  // Build elevation levels: Base (0), Plinth (if > 0), and Storeys 1..N
  const levelsY: number[] = [0];
  let curY = 0;
  if (opts.plinthHeightMm > 0) {
    curY += opts.plinthHeightMm;
    levelsY.push(curY);
  }
  for (let s = 1; s <= opts.numberOfStoreys; s++) {
    curY += opts.storeyHeightMm;
    levelsY.push(curY);
  }

  const joints: Joint[] = [];
  const members: Member[] = [];
  const slabs: SlabPanel[] = [];

  let nextJointId = 1;
  let nextMemberId = 1;
  let nextSlabId = 1;

  // Map: levelIdx -> planNodeIdx -> jointId
  const nodeJointGrid = new Map<string, number>();
  const fixedRestraints: DOF6 = [true, true, true, true, true, true];
  const freeRestraints: DOF6 = [false, false, false, false, false, false];

  levelsY.forEach((lvlY, lvlIdx) => {
    for (const pn of planNodes) {
      // Base level (0) only needs joints at column locations!
      if (lvlIdx === 0 && !pn.isColumn) continue;
      const jid = nextJointId++;
      joints.push({
        id: jid,
        label: `J${jid}`,
        x: pn.x,
        y: lvlY,
        z: pn.z,
        isSupport: lvlIdx === 0,
        restraints: lvlIdx === 0 ? [...fixedRestraints] : [...freeRestraints],
      });
      nodeJointGrid.set(`${lvlIdx}_${pn.idx}`, jid);
    }
  });

  // Create Columns vertically across levels
  let colLabelIdx = 1;
  for (const pn of planNodes) {
    if (!pn.isColumn) continue;
    const cNum = colLabelIdx++;
    for (let lvlIdx = 0; lvlIdx < levelsY.length - 1; lvlIdx++) {
      const jBot = nodeJointGrid.get(`${lvlIdx}_${pn.idx}`)!;
      const jTop = nodeJointGrid.get(`${lvlIdx + 1}_${pn.idx}`)!;
      members.push({
        id: nextMemberId++,
        label: `C${cNum}`,
        category: 'column',
        originJointId: jBot,
        terminalJointId: jTop,
        b: opts.colB,
        D: opts.colD,
        fck: opts.fck,
        fy: opts.fy,
        fys: 415,
        cover: 40,
        alphaDeg: 0,
        releasesOrigin: [...freeRestraints],
        releasesTerminal: [...freeRestraints],
        wallBrickLoadKnPerM: 0,
        includeSelfWeight: true,
      });
    }
  }

  // Create Beams & Detect Rectangular Slab Loops at every elevated floor
  // Build adjacency for 4-cycle minimal rectangular slab face detection
  const adj = new Map<number, Set<number>>();
  planNodes.forEach((p) => adj.set(p.idx, new Set()));
  planEdges.forEach((e) => {
    adj.get(e.u)!.add(e.v);
    adj.get(e.v)!.add(e.u);
  });

  // Detect minimal axis-aligned or general 4-node chordless cycles without interior nodes
  const detectedQuads: number[][] = [];
  const quadKeySet = new Set<string>();
  for (let a = 0; a < planNodes.length; a++) {
    const nbrA = Array.from(adj.get(a)!);
    for (const b of nbrA) {
      if (b <= a) continue;
      for (const c of adj.get(b)!) {
        if (c <= a || c === b) continue;
        for (const d of adj.get(c)!) {
          if (d <= b || d === a) continue;
          if (!adj.get(d)!.has(a)) continue;
          const sorted = [a, b, c, d].sort((x, y) => x - y);
          const qKey = sorted.join('_');
          if (quadKeySet.has(qKey)) continue;

          const xsQ = [a, b, c, d].map((i) => planNodes[i].x);
          const zsQ = [a, b, c, d].map((i) => planNodes[i].z);
          const minQx = Math.min(...xsQ), maxQx = Math.max(...xsQ);
          const minQz = Math.min(...zsQ), maxQz = Math.max(...zsQ);
          if (maxQx - minQx < 600 || maxQz - minQz < 600) continue;

          // Ensure no other plan node lies strictly inside the bounding box (minimal cell check)
          const hasInterior = planNodes.some(
            (pn) =>
              !sorted.includes(pn.idx) &&
              pn.x > minQx + tol &&
              pn.x < maxQx - tol &&
              pn.z > minQz + tol &&
              pn.z < maxQz - tol
          );
          if (!hasInterior) {
            quadKeySet.add(qKey);
            detectedQuads.push([a, b, c, d]);
          }
        }
      }
    }
  }

  for (let lvlIdx = 1; lvlIdx < levelsY.length; lvlIdx++) {
    const lvlY = levelsY[lvlIdx];
    const isPlinth = opts.plinthHeightMm > 0 && lvlIdx === 1;
    const isRoof = lvlIdx === levelsY.length - 1;
    const edgeToBeamId = new Map<string, number>();

    planEdges.forEach((e, bIdx) => {
      const jO = nodeJointGrid.get(`${lvlIdx}_${e.u}`)!;
      const jT = nodeJointGrid.get(`${lvlIdx}_${e.v}`)!;
      const bid = nextMemberId++;
      members.push({
        id: bid,
        label: `B${bIdx + 1}`,
        category: 'beam',
        originJointId: jO,
        terminalJointId: jT,
        b: opts.beamB,
        D: opts.beamD,
        fck: opts.fck,
        fy: opts.fy,
        fys: 415,
        cover: 25,
        alphaDeg: 0,
        releasesOrigin: [...freeRestraints],
        releasesTerminal: [...freeRestraints],
        wallBrickLoadKnPerM: isRoof ? opts.wallBrickLoadKnPerM * 0.35 : opts.wallBrickLoadKnPerM,
        includeSelfWeight: true,
      });
      const eKey = e.u < e.v ? `${e.u}_${e.v}` : `${e.v}_${e.u}`;
      edgeToBeamId.set(eKey, bid);
    });

    if (!isPlinth) {
      detectedQuads.forEach((quad, sIdx) => {
        const [a, b, c, d] = quad;
        const xsQ = quad.map((i) => planNodes[i].x);
        const zsQ = quad.map((i) => planNodes[i].z);
        const dx = Math.max(...xsQ) - Math.min(...xsQ);
        const dz = Math.max(...zsQ) - Math.min(...zsQ);
        const lx = Math.min(dx, dz);
        const ly = Math.max(dx, dz);

        const cycEdges = [
          [a, b],
          [b, c],
          [c, d],
          [d, a],
        ];
        const beamIds = cycEdges
          .map(([u, v]) => edgeToBeamId.get(u < v ? `${u}_${v}` : `${v}_${u}`))
          .filter((id): id is number => id !== undefined);

        slabs.push({
          id: nextSlabId++,
          label: `S${sIdx + 1}`,
          type: ly / Math.max(lx, 1) > 2.0 ? 'one_way' : 'two_way',
          levelY: lvlY,
          cornerJointIds: quad.map((pnIdx) => nodeJointGrid.get(`${lvlIdx}_${pnIdx}`)!),
          supportingBeamIds: beamIds,
          lx,
          ly,
          thickness: opts.slabThicknessMm,
          liveLoad: isRoof ? 1.5 : 2.5,
          floorFinish: 1.0,
          fck: opts.fck,
          fy: opts.fy,
          cover: 20,
          edgeCondition: 'two_adjacent_discontinuous',
        });
      });
    }
  }

  const baseProj = createDefaultProjectSettings(opts.projectName);
  return {
    ...baseProj,
    joints,
    members,
    slabs,
  };
}

// ============================================================================
// 2. MULTI-LAYER INDIAN SITE DRAWING .DXF CAD EXPORTER
// ============================================================================

class DxfBuilder {
  private entities: string[] = [];
  private layers: Map<string, number> = new Map();

  addLayer(name: string, colorIndex: number) {
    this.layers.set(name, colorIndex);
  }

  line(layer: string, x1: number, y1: number, x2: number, y2: number) {
    this.entities.push(
      `0\nLINE\n8\n${layer}\n10\n${x1.toFixed(2)}\n20\n${y1.toFixed(2)}\n30\n0.0\n11\n${x2.toFixed(2)}\n21\n${y2.toFixed(2)}\n31\n0.0`
    );
  }

  rect(layer: string, x: number, y: number, w: number, h: number) {
    this.line(layer, x, y, x + w, y);
    this.line(layer, x + w, y, x + w, y + h);
    this.line(layer, x + w, y + h, x, y + h);
    this.line(layer, x, y + h, x, y);
  }

  circle(layer: string, cx: number, cy: number, r: number) {
    this.entities.push(
      `0\nCIRCLE\n8\n${layer}\n10\n${cx.toFixed(2)}\n20\n${cy.toFixed(2)}\n30\n0.0\n40\n${r.toFixed(2)}`
    );
  }

  text(layer: string, x: number, y: number, height: number, str: string, rotationDeg = 0) {
    const clean = str.replace(/[\r\n]/g, ' ');
    this.entities.push(
      `0\nTEXT\n8\n${layer}\n10\n${x.toFixed(2)}\n20\n${y.toFixed(2)}\n30\n0.0\n40\n${height.toFixed(2)}\n50\n${rotationDeg.toFixed(1)}\n1\n${clean}`
    );
  }

  table(
    layer: string,
    originX: number,
    topY: number,
    title: string,
    colWidths: number[],
    headers: string[],
    rows: string[][],
    rowH = 380,
    textH = 150
  ) {
    const totalW = colWidths.reduce((a, b) => a + b, 0);
    // Title banner
    this.rect(layer, originX, topY - rowH * 1.3, totalW, rowH * 1.3);
    this.text(layer, originX + 120, topY - rowH * 0.95, textH * 1.25, title);

    let curY = topY - rowH * 1.3;
    const allRows = [headers, ...rows];
    for (const r of allRows) {
      const nextY = curY - rowH;
      this.line(layer, originX, nextY, originX + totalW, nextY);
      let cx = originX;
      for (let c = 0; c < colWidths.length; c++) {
        this.line(layer, cx, curY, cx, nextY);
        this.text(layer, cx + 80, nextY + rowH * 0.28, textH, r[c] || '-');
        cx += colWidths[c];
      }
      this.line(layer, originX + totalW, curY, originX + totalW, nextY);
      curY = nextY;
    }
    return curY;
  }

  build(): string {
    const layerRecords = Array.from(this.layers.entries())
      .map(
        ([name, col]) =>
          `0\nLAYER\n2\n${name}\n70\n0\n62\n${col}\n6\nCONTINUOUS`
      )
      .join('\n');

    return [
      '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n4\n0\nENDSEC',
      `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n70\n1\n0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n0\nTABLE\n2\nLAYER\n70\n${this.layers.size}\n${layerRecords}\n0\nENDTAB\n0\nENDSEC`,
      `0\nSECTION\n2\nENTITIES\n${this.entities.join('\n')}\n0\nENDSEC\n0\nEOF\n`,
    ].join('\n');
  }
}

export function exportIndianSiteDrawingDxf(
  project: StructuralProject,
  designs: BuildingDesignBundle
): string {
  const dxf = new DxfBuilder();
  dxf.addLayer('C_KEY_PLAN_LEVEL_0', 3); // Green
  dxf.addLayer('FOOTING_LAYOUT', 6); // Magenta
  dxf.addLayer('SCH_OF_SLABS', 4); // Cyan
  dxf.addLayer('SCH_OF_BEAMS', 2); // Yellow
  dxf.addLayer('SCH_OF_COLUMNS', 3); // Green
  dxf.addLayer('SCH_OF_FOOTINGS', 6); // Magenta
  dxf.addLayer('SCH_OF_WALLS', 1); // Red
  dxf.addLayer('SEC_OF_BEAMS_13920', 2);
  dxf.addLayer('SEC_OF_COLUMNS_13920', 3);
  dxf.addLayer('SEC_OF_FOOTINGS', 6);
  dxf.addLayer('NAME_PLATE', 7); // White

  const jointMap = new Map(project.joints.map((j) => [j.id, j]));
  const xs = project.joints.map((j) => j.x);
  const zs = project.joints.map((j) => j.z);
  const planW = Math.max(...xs, 6000) - Math.min(...xs, 0);
  const planH = Math.max(...zs, 6000) - Math.min(...zs, 0);
  const pitchX = planW + 5500;

  // 1. Foundation & Column Centerline Layout Plan at Origin (0, 0)
  dxf.text('FOOTING_LAYOUT', 0, -1400, 320, 'FOUNDATION & COLUMN CENTERLINE LAYOUT PLAN (LEVEL 0)');
  dxf.rect('FOOTING_LAYOUT', -1000, -1800, planW + 2000, planH + 2800);

  for (const f of designs.footings) {
    dxf.rect('FOOTING_LAYOUT', f.xMm - f.widthWMm / 2, f.zMm - f.lengthLMm / 2, f.widthWMm, f.lengthLMm);
    dxf.rect('C_KEY_PLAN_LEVEL_0', f.xMm - f.colD / 2, f.zMm - f.colB / 2, f.colD, f.colB);
    dxf.text('FOOTING_LAYOUT', f.xMm - f.widthWMm / 2 + 80, f.zMm + f.lengthLMm / 2 - 240, 150, `${f.label} (${f.widthWMm}x${f.lengthLMm})`);
    dxf.text('C_KEY_PLAN_LEVEL_0', f.xMm + 120, f.zMm + 120, 170, f.columnLabel);
  }

  // 2. Floor Framing Key Plans at all elevated levels
  const levels = Array.from(new Set(project.joints.map((j) => Math.round(j.y))))
    .sort((a, b) => a - b)
    .filter((y) => y > 10);

  levels.forEach((lvlY, idx) => {
    const layer = `KEY_PLAN_LEVEL_${lvlY}`;
    dxf.addLayer(layer, 5); // Blue/Cyan CAD framing layer per storey level
    const offX = (idx + 1) * pitchX;

    dxf.rect(layer, offX - 1000, -1800, planW + 2000, planH + 2800);
    dxf.text(layer, offX, -1400, 300, `FRAMING KEY PLAN AT LEVEL +${lvlY} MM`);

    // Beams at this level
    for (const m of project.members) {
      const j1 = jointMap.get(m.originJointId)!;
      const j2 = jointMap.get(m.terminalJointId)!;
      if (m.category === 'beam' && Math.abs(0.5 * (j1.y + j2.y) - lvlY) <= 30) {
        dxf.line(layer, offX + j1.x, j1.z, offX + j2.x, j2.z);
        const mx = offX + 0.5 * (j1.x + j2.x);
        const mz = 0.5 * (j1.z + j2.z);
        const rot = Math.abs(j2.z - j1.z) > Math.abs(j2.x - j1.x) ? 90 : 0;
        dxf.text(layer, mx + 60, mz + 60, 145, `${m.label} (${m.b}x${m.D})`, rot);
      } else if (m.category !== 'beam' && Math.max(j1.y, j2.y) >= lvlY - 20 && Math.min(j1.y, j2.y) <= lvlY + 20) {
        if (m.category === 'circular_column') {
          dxf.circle(layer, offX + j2.x, j2.z, m.b / 2);
        } else {
          dxf.rect(layer, offX + j2.x - m.D / 2, j2.z - m.b / 2, m.D, m.b);
        }
        dxf.text(layer, offX + j2.x + 140, j2.z + 140, 150, m.label);
      }
    }

    // Slabs at this level (including Cantilever balcony outlines!)
    const lvlJoints = project.joints.filter((j) => Math.abs(j.y - lvlY) <= 45);
    const bldgCx = lvlJoints.length ? lvlJoints.reduce((a, j) => a + j.x, 0) / lvlJoints.length : 0;
    const bldgCz = lvlJoints.length ? lvlJoints.reduce((a, j) => a + j.z, 0) / lvlJoints.length : 0;

    for (const s of project.slabs.filter((sl) => Math.abs(sl.levelY - lvlY) <= 30)) {
      const cJoints = s.cornerJointIds.map((id) => jointMap.get(id)).filter((j): j is Joint => Boolean(j));
      if (s.type === 'cantilever' && cJoints.length >= 2) {
        const span = s.cantileverSpanMm || 1200;
        const { dxMm, dzMm } = computeCantileverProjectionOffsetMm(
          cJoints[0],
          cJoints[1],
          span,
          s.cantileverDirection || 'AUTO',
          s.cantileverSideSign,
          undefined,
          { x: bldgCx, z: bldgCz }
        );
        const x1 = offX + cJoints[0].x, z1 = cJoints[0].z;
        const x2 = offX + cJoints[1].x, z2 = cJoints[1].z;
        const x3 = x2 + dxMm, z3 = z2 + dzMm;
        const x4 = x1 + dxMm, z4 = z1 + dzMm;
        dxf.line(layer, x1, z1, x4, z4);
        dxf.line(layer, x4, z4, x3, z3);
        dxf.line(layer, x3, z3, x2, z2);
        const cx = (x1 + x2 + x3 + x4) / 4;
        const cz = (z1 + z2 + z3 + z4) / 4;
        dxf.circle(layer, cx, cz, 220);
        dxf.text(layer, cx - 150, cz - 60, 130, `${s.label}(${s.thickness})`);
      } else if (cJoints.length > 0) {
        const cx = offX + cJoints.reduce((a, j) => a + j.x, 0) / cJoints.length;
        const cz = cJoints.reduce((a, j) => a + j.z, 0) / cJoints.length;
        dxf.circle(layer, cx, cz, 240);
        dxf.text(layer, cx - 150, cz - 60, 140, `${s.label}(${s.thickness})`);
      }
    }
  });

  // 3. Schedules Section (Below Key Plans at Y = -3500)
  let schY = -3200;
  schY = dxf.table(
    'SCH_OF_SLABS',
    0,
    schY,
    'SCHEDULE OF RCC SLABS (IS 456:2000)',
    [1600, 1600, 2200, 1600, 2800, 2800, 2200],
    ['SLAB', 'LEVEL', 'SPAN (Lx x Ly)', 'THK', 'SHORT SPAN STEEL', 'LONG SPAN STEEL', 'REMARKS'],
    designs.slabs.map((s) => [
      s.label,
      `+${s.levelY}`,
      `${s.lxMm}x${s.lyMm}`,
      `${s.thicknessMm} mm`,
      `T${s.shortBarDia}@${s.shortSpacingMm} c/c`,
      `T${s.longBarDia}@${s.longSpacingMm} c/c`,
      s.torsionMeshRequired ? 'Corner Torsion Mesh' : s.resolvedType,
    ])
  ) - 1000;

  schY = dxf.table(
    'SCH_OF_BEAMS',
    0,
    schY,
    'SCHEDULE OF RCC DUCTILE BEAMS (IS 456 & IS 13920:2016)',
    [1500, 1500, 1800, 2800, 2800, 2800, 3400],
    ['BEAM', 'LEVEL', 'SIZE (bxD)', 'LEFT (TOP / BOT)', 'MID (TOP / BOT)', 'RIGHT (TOP / BOT)', 'STIRRUPS (2d ZONE / MID)'],
    designs.beams.slice(0, 60).map((b) => [
      b.label,
      `+${b.levelY}`,
      `${b.b}x${b.D}`,
      `${b.left.topCount}-T${b.left.topDia} / ${b.left.botCount}-T${b.left.botDia}`,
      `${b.mid.topCount}-T${b.mid.topDia} / ${b.mid.botCount}-T${b.mid.botDia}`,
      `${b.right.topCount}-T${b.right.topDia} / ${b.right.botCount}-T${b.right.botDia}`,
      `${b.stirrupLegs}L-T${b.stirrupDia}@${b.stirrupSpacingZoneMm} / @${b.stirrupSpacingMidMm}`,
    ])
  ) - 1000;

  let rightTableY = -3200;
  const rightTableX = 18000;
  rightTableY = dxf.table(
    'SCH_OF_COLUMNS',
    rightTableX,
    rightTableY,
    'SCHEDULE OF RCC DUCTILE COLUMNS (IS 13920:2016)',
    [1600, 1600, 1800, 1600, 2600, 3400],
    ['COL', 'LEVEL', 'SIZE', 'GRADE', 'MAIN BARS', 'SPECIAL CONFINING LINKS'],
    designs.columns.slice(0, 60).map((c) => [
      c.label,
      `+${c.levelY}`,
      c.isCircular ? `DIA ${c.b}` : `${c.b}x${c.D}`,
      `M${c.fck}/Fe${c.fy}`,
      `${c.barCount} Nos. T${c.barDia}`,
      `T${c.tieDia}@${c.confiningSpacingSoMm} (lo=${c.confiningZoneLoMm}) / @${c.midTieSpacingMm}`,
    ])
  ) - 1000;

  rightTableY = dxf.table(
    'SCH_OF_FOOTINGS',
    rightTableX,
    rightTableY,
    'SCHEDULE OF RCC FOUNDATIONS',
    [1500, 1500, 2200, 2200, 2000, 3200, 3200],
    ['FTG', 'COL', 'TYPE', 'PLAN W x L', 'DEPTH T/t', 'STEEL ALONG X', 'STEEL ALONG Z'],
    designs.footings.map((f) => [
      f.label,
      f.columnLabel,
      f.type.toUpperCase(),
      `${f.widthWMm}x${f.lengthLMm}`,
      `${f.depthMaxTMm}/${f.depthEdgeMm}`,
      `${f.barsCountX}-T${f.barDiaX}@${f.spacingXMm}`,
      `${f.barsCountZ}-T${f.barDiaZ}@${f.spacingZMm}`,
    ])
  ) - 1000;

  if (designs.shearWalls.length > 0) {
    rightTableY = dxf.table(
      'SCH_OF_WALLS',
      rightTableX,
      rightTableY,
      'SCHEDULE OF DUCTILE SHEAR WALLS (IS 13920 Cl. 10)',
      [1500, 1500, 2200, 3200, 3200],
      ['WALL', 'LEVEL', 'SIZE tw x lw', 'WEB STEEL (V & H)', 'BOUNDARY ELEMENTS'],
      designs.shearWalls.map((w) => [
        w.label,
        `+${w.levelY}`,
        `${w.tw}x${w.lw}`,
        `2L-T${w.webVertDia}@${w.webVertSpacingMm} V, T${w.webHorizDia}@${w.webHorizSpacingMm} H`,
        w.needsBoundaryElement ? `BE ${w.boundaryLengthMm}mm (${w.boundaryBarsEachEnd}-T${w.boundaryBarDia})` : 'Nominal End Bars',
      ])
    ) - 1000;
  }

  // 4. Typical IS 13920 Ductile Cross Sections + Name Plate Title Block
  const detX = 35500;
  let detY = -3200;

  // Typical Beam Ductile Detailing Box
  dxf.rect('SEC_OF_BEAMS_13920', detX, detY - 4000, 8500, 4000);
  dxf.text('SEC_OF_BEAMS_13920', detX + 300, detY - 450, 220, 'TYPICAL DUCTILE BEAM DETAIL (IS 13920:2016 CL. 6)');
  // Beam elevation sketch
  dxf.rect('SEC_OF_BEAMS_13920', detX + 800, detY - 2400, 6800, 900);
  dxf.rect('SEC_OF_BEAMS_13920', detX + 400, detY - 3400, 400, 2600);
  dxf.rect('SEC_OF_BEAMS_13920', detX + 7600, detY - 3400, 400, 2600);
  // Top & Bottom bars + stirrup zone ticks
  dxf.line('SEC_OF_BEAMS_13920', detX + 520, detY - 1620, detX + 7880, detY - 1620);
  dxf.line('SEC_OF_BEAMS_13920', detX + 520, detY - 2280, detX + 7880, detY - 2280);
  for (let sx = 900; sx <= 2500; sx += 200) {
    dxf.line('SEC_OF_BEAMS_13920', detX + sx, detY - 1620, detX + sx, detY - 2280);
    dxf.line('SEC_OF_BEAMS_13920', detX + 8400 - sx, detY - 1620, detX + 8400 - sx, detY - 2280);
  }
  dxf.text('SEC_OF_BEAMS_13920', detX + 900, detY - 2800, 150, '2d CONFINING ZONE (HOOPS <= min(d/4, 8db, 100mm), 135 DEG HOOKS)');

  // Typical Column + Sloped Footing Section Box
  detY -= 4600;
  dxf.rect('SEC_OF_FOOTINGS', detX, detY - 4500, 8500, 4500);
  dxf.text('SEC_OF_FOOTINGS', detX + 300, detY - 450, 220, 'TYPICAL COLUMN & FOOTING SECTION (IS 13920 CL. 7)');
  // Footing trapezoid + column shaft
  dxf.rect('SEC_OF_FOOTINGS', detX + 1800, detY - 4000, 4800, 500);
  dxf.line('SEC_OF_FOOTINGS', detX + 1800, detY - 3500, detX + 3700, detY - 2900);
  dxf.line('SEC_OF_FOOTINGS', detX + 6600, detY - 3500, detX + 4700, detY - 2900);
  dxf.rect('SEC_OF_COLUMNS_13920', detX + 3700, detY - 2900, 1000, 2000);
  dxf.line('SEC_OF_FOOTINGS', detX + 1950, detY - 3880, detX + 6450, detY - 3880);
  dxf.text('SEC_OF_COLUMNS_13920', detX + 4850, detY - 1800, 145, 'SPECIAL CONFINING ZONE lo = max(D, L/6, 450)');
  dxf.text('SEC_OF_FOOTINGS', detX + 1800, detY - 4320, 145, '75MM PCC M10 LEVELLING COURSE | CLEAR COVER 50MM');

  // 5. Name Plate / Title Block
  detY -= 5100;
  const np = project.namePlate;
  dxf.rect('NAME_PLATE', detX, detY - 3600, 8500, 3600);
  dxf.text('NAME_PLATE', detX + 300, detY - 500, 260, `PROJECT: ${np.projectTitle}`);
  dxf.text('NAME_PLATE', detX + 300, detY - 950, 180, `CLIENT: ${np.clientName}   |   ARCHITECT: ${np.architectName}`);
  dxf.text('NAME_PLATE', detX + 300, detY - 1350, 180, `STRUCTURAL CONSULTANT: ${np.structuralEngineer} (${np.licenseRegNo})`);
  dxf.text('NAME_PLATE', detX + 300, detY - 1750, 165, `SOIL SBC: ${np.soilSbcKpa} kN/m2   |   FOUNDATION DEPTH: ${np.foundationDepthMm} mm`);
  dxf.text('NAME_PLATE', detX + 300, detY - 2150, 155, 'CODES: IS 456:2000, IS 1893(PT-1):2016, IS 13920:2016, IS 875(PT-3):2015');
  dxf.text('NAME_PLATE', detX + 300, detY - 2550, 150, 'ALL DIMENSIONS ARE IN MILLIMETERS. DO NOT SCALE THE DRAWING.');
  dxf.text('NAME_PLATE', detX + 300, detY - 3050, 175, 'GENERATED BY OPENRCC STUDIO — OPEN-SOURCE 3D FEM & RCC DESIGN SUITE');

  return dxf.build();
}
