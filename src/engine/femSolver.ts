import {
  AnalysisResults,
  FloorDiaphragmSummary,
  Joint,
  LoadCaseId,
  Member,
  MemberEndForceResult,
  MemberPointLoad,
  MemberStationForce,
  MemberTrapezoidalLoad,
  MemberUDLoad,
  ModalModeResult,
  SeismicConfig,
  SlabPanel,
  StaircaseUnit,
  StructuralProject,
  WindConfig,
} from '../types/structural';

// ============================================================================
// 1. LINEAR ALGEBRA HELPERS (BANDED SOLVER + SMALL DENSE + JACOBI EIGEN)
// ============================================================================

/**
 * Solves A * X = B for symmetric/general banded system with half-bandwidth `bw`
 * A is n x n; B is n x nrhs (stored column-major or array of Float64Array).
 * Banded storage: row i, col j (|j - i| <= bw) -> index i * width + (j - i + bw)
 */
function solveBandedMultiRhs(
  n: number,
  bw: number,
  bandA: Float64Array,
  rhsCols: Float64Array[]
): Float64Array[] {
  const width = 2 * bw + 1;
  const nrhs = rhsCols.length;
  const X = rhsCols.map((col) => new Float64Array(col));

  // In-place banded LU elimination within band [i - bw .. i + bw]
  for (let k = 0; k < n; k++) {
    let diag = bandA[k * width + bw];
    if (Math.abs(diag) < 1e-12) {
      // Tiny spring stabilization for isolated unrestrained mechanism DOFs
      diag = 1e-6;
      bandA[k * width + bw] = diag;
    }
    const iMax = Math.min(n - 1, k + bw);
    const jMax = Math.min(n - 1, k + bw);

    for (let i = k + 1; i <= iMax; i++) {
      const ikIdx = i * width + (k - i + bw);
      const factor = bandA[ikIdx] / diag;
      if (factor === 0) continue;
      bandA[ikIdx] = 0;
      const rowOffsetI = i * width + bw - i;
      const rowOffsetK = k * width + bw - k;
      for (let j = k + 1; j <= jMax; j++) {
        bandA[rowOffsetI + j] -= factor * bandA[rowOffsetK + j];
      }
      for (let r = 0; r < nrhs; r++) {
        X[r][i] -= factor * X[r][k];
      }
    }
  }

  // Back-substitution
  for (let i = n - 1; i >= 0; i--) {
    const jMax = Math.min(n - 1, i + bw);
    const diag = bandA[i * width + bw] || 1e-6;
    const rowOffsetI = i * width + bw - i;
    for (let r = 0; r < nrhs; r++) {
      let sum = X[r][i];
      for (let j = i + 1; j <= jMax; j++) {
        sum -= bandA[rowOffsetI + j] * X[r][j];
      }
      X[r][i] = sum / diag;
    }
  }

  return X;
}

function invertSmallMatrix(mat: number[][]): number[][] {
  const n = mat.length;
  const aug = mat.map((row, i) => {
    const r = [...row];
    if (Math.abs(r[i]) < 1e-9) r[i] += 1e-6;
    for (let j = 0; j < n; j++) r.push(i === j ? 1 : 0);
    return r;
  });

  for (let k = 0; k < n; k++) {
    let maxRow = k;
    for (let i = k + 1; i < n; i++) {
      if (Math.abs(aug[i][k]) > Math.abs(aug[maxRow][k])) maxRow = i;
    }
    [aug[k], aug[maxRow]] = [aug[maxRow], aug[k]];
    const piv = Math.abs(aug[k][k]) < 1e-12 ? 1e-12 : aug[k][k];
    for (let j = k; j < 2 * n; j++) aug[k][j] /= piv;
    for (let i = 0; i < n; i++) {
      if (i === k) continue;
      const f = aug[i][k];
      for (let j = k; j < 2 * n; j++) aug[i][j] -= f * aug[k][j];
    }
  }
  return aug.map((row) => row.slice(n, 2 * n));
}

/**
 * Symmetric Generalized Eigenproblem: K * phi = omega^2 * M * phi
 * where M is diagonal positive lumped floor mass vector (size m).
 * Transforms to standard symmetric A * y = lambda * y with A_ij = K_ij / sqrt(M_i * M_j),
 * solves via cyclic Jacobi rotations, and returns sorted ascending (omega^2, phi).
 */
function solveGeneralizedSymmetricEigen(
  K: number[][],
  Mdiag: number[]
): { omega2: number[]; vectors: number[][] } {
  const n = Mdiag.length;
  if (n === 0) return { omega2: [], vectors: [] };
  const invSqrtM = Mdiag.map((m) => 1 / Math.sqrt(Math.max(m, 1e-9)));
  const A: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => 0.5 * (K[i][j] + K[j][i]) * invSqrtM[i] * invSqrtM[j])
  );
  const V: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1 : 0))
  );

  for (let sweep = 0; sweep < 60; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        maxOff = Math.max(maxOff, Math.abs(A[p][q]));
      }
    }
    if (maxOff < 1e-11) break;

    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-13) continue;
        const app = A[p][p];
        const aqq = A[q][q];
        const tau = (aqq - app) / (2 * apq);
        const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        A[p][p] = app - t * apq;
        A[q][q] = aqq + t * apq;
        A[p][q] = 0;
        A[q][p] = 0;

        for (let r = 0; r < n; r++) {
          if (r !== p && r !== q) {
            const arp = A[r][p];
            const arq = A[r][q];
            A[r][p] = c * arp - s * arq;
            A[p][r] = A[r][p];
            A[r][q] = s * arp + c * arq;
            A[q][r] = A[r][q];
          }
          const vrp = V[r][p];
          const vrq = V[r][q];
          V[r][p] = c * vrp - s * vrq;
          V[r][q] = s * vrp + c * vrq;
        }
      }
    }
  }

  const modes = Array.from({ length: n }, (_, k) => {
    const lam = Math.max(A[k][k], 1e-6);
    const phi = Array.from({ length: n }, (__, i) => V[i][k] * invSqrtM[i]);
    return { lam, phi };
  }).sort((a, b) => a.lam - b.lam);

  return {
    omega2: modes.map((m) => m.lam),
    vectors: modes.map((m) => m.phi),
  };
}

// ============================================================================
// 2. ELEMENT GEOMETRY, TRANSFORMATION & LOCAL 12x12 STIFFNESS
// ============================================================================

interface MemberGeometry {
  member: Member;
  jO: Joint;
  jT: Joint;
  L: number; // mm
  E: number; // MPa = N/mm^2
  G: number; // MPa
  A: number; // mm^2
  Iy: number; // mm^4
  Iz: number; // mm^4
  J: number; // mm^4
  R3: number[][]; // 3x3 global-to-local rotation matrix (v_local = R3 * v_global)
  T12: number[][]; // 12x12 transformation matrix
}

export function computeMemberGeometry(
  member: Member,
  jointMap: Map<number, Joint>,
  crackedModifiers: boolean
): MemberGeometry {
  const jO = jointMap.get(member.originJointId)!;
  const jT = jointMap.get(member.terminalJointId)!;
  const dx = jT.x - jO.x;
  const dy = jT.y - jO.y;
  const dz = jT.z - jO.z;
  const L = Math.max(Math.hypot(dx, dy, dz), 1.0);

  const cx = dx / L;
  const cy = dy / L;
  const cz = dz / L;

  // Base local axes before roll angle alpha
  let ex = [cx, cy, cz];
  let ey: number[];
  let ez: number[];

  const horizLen = Math.hypot(cx, cz);
  if (horizLen < 1e-4) {
    // Vertical member (column or shear wall)
    const signY = cy >= 0 ? 1 : -1;
    ex = [0, signY, 0];
    // For signY = +1: ex=(0,1,0), ey=(-1,0,0), ez=(0,0,1) -> ex x ey = ez
    // Major bending about local z bends in global X-Y plane (D along X, b along Z when alpha=0)
    ey = [-signY, 0, 0];
    ez = [0, 0, 1];
  } else {
    // Horizontal or inclined member: ez = (ex x GlobalY) / |...|
    ez = [-cz / horizLen, 0, cx / horizLen];
    // ey = ez x ex
    ey = [
      ez[1] * ex[2] - ez[2] * ex[1],
      ez[2] * ex[0] - ez[0] * ex[2],
      ez[0] * ex[1] - ez[1] * ex[0],
    ];
  }

  // Apply roll angle alpha about local X axis
  const alpha = (member.alphaDeg * Math.PI) / 180;
  if (Math.abs(alpha) > 1e-8) {
    const ca = Math.cos(alpha);
    const sa = Math.sin(alpha);
    const eyRot = [ca * ey[0] + sa * ez[0], ca * ey[1] + sa * ez[1], ca * ey[2] + sa * ez[2]];
    const ezRot = [-sa * ey[0] + ca * ez[0], -sa * ey[1] + ca * ez[1], -sa * ey[2] + ca * ez[2]];
    ey = eyRot;
    ez = ezRot;
  }

  const R3 = [ex, ey, ez];
  const T12: number[][] = Array.from({ length: 12 }, () => new Array(12).fill(0));
  for (let blk = 0; blk < 4; blk++) {
    const off = blk * 3;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        T12[off + r][off + c] = R3[r][c];
      }
    }
  }

  // IS 456 Cl 6.2.3.1: Ec = 5000 * sqrt(fck)
  const E = 5000 * Math.sqrt(Math.max(member.fck, 15));
  const G = E / 2.4;

  let A: number;
  let Iy: number;
  let Iz: number;
  let J: number;

  if (member.category === 'circular_column') {
    const dia = member.b;
    A = (Math.PI * dia * dia) / 4;
    Iz = (Math.PI * Math.pow(dia, 4)) / 64;
    Iy = Iz;
    J = (Math.PI * Math.pow(dia, 4)) / 32;
  } else {
    const b = member.b;
    const D = member.D;
    A = b * D;
    Iz = (b * Math.pow(D, 3)) / 12;
    Iy = (D * Math.pow(b, 3)) / 12;
    const bMin = Math.min(b, D);
    const bMax = Math.max(b, D);
    const ratio = bMin / bMax;
    const betaSv = (1 / 3) * (1 - 0.63 * ratio + 0.052 * Math.pow(ratio, 5));
    J = betaSv * Math.pow(bMin, 3) * bMax;
  }

  if (crackedModifiers) {
    // IS 1893 (Part 1): 2016 Clause 6.4.3.1
    if (member.category === 'beam') {
      Iz *= 0.35;
      Iy *= 0.35;
      J *= 0.15;
    } else {
      Iz *= 0.70;
      Iy *= 0.70;
      J *= 0.35;
    }
  }

  return { member, jO, jT, L, E, G, A, Iy, Iz, J, R3, T12 };
}

function buildLocalStiffness12(g: MemberGeometry, axialForceN = 0): number[][] {
  const { L, E, G, A, Iy, Iz, J } = g;
  const k: number[][] = Array.from({ length: 12 }, () => new Array(12).fill(0));

  const eaL = (E * A) / L;
  const gjL = (G * J) / L;

  const eizL = (E * Iz) / L;
  const eizL2 = eizL / L;
  const eizL3 = eizL2 / L;

  const eiyL = (E * Iy) / L;
  const eiyL2 = eiyL / L;
  const eiyL3 = eiyL2 / L;

  // Axial (0, 6)
  k[0][0] = eaL; k[0][6] = -eaL;
  k[6][0] = -eaL; k[6][6] = eaL;

  // Torsion (3, 9)
  k[3][3] = gjL; k[3][9] = -gjL;
  k[9][3] = -gjL; k[9][9] = gjL;

  // Bending in local x-y plane (uy1=1, rz1=5, uy2=7, rz2=11)
  k[1][1] = 12 * eizL3;  k[1][5] = 6 * eizL2;   k[1][7] = -12 * eizL3; k[1][11] = 6 * eizL2;
  k[5][1] = 6 * eizL2;   k[5][5] = 4 * eizL;    k[5][7] = -6 * eizL2;  k[5][11] = 2 * eizL;
  k[7][1] = -12 * eizL3; k[7][5] = -6 * eizL2;  k[7][7] = 12 * eizL3;  k[7][11] = -6 * eizL2;
  k[11][1] = 6 * eizL2;  k[11][5] = 2 * eizL;   k[11][7] = -6 * eizL2; k[11][11] = 4 * eizL;

  // Bending in local x-z plane (uz1=2, ry1=4, uz2=8, ry2=10)
  // Note right-hand rule: positive rotation ry moves +x toward -z, so signs of ry coupling are reversed!
  k[2][2] = 12 * eiyL3;  k[2][4] = -6 * eiyL2;  k[2][8] = -12 * eiyL3; k[2][10] = -6 * eiyL2;
  k[4][2] = -6 * eiyL2;  k[4][4] = 4 * eiyL;    k[4][8] = 6 * eiyL2;   k[4][10] = 2 * eiyL;
  k[8][2] = -12 * eiyL3; k[8][4] = 6 * eiyL2;   k[8][8] = 12 * eiyL3;  k[8][10] = 6 * eiyL2;
  k[10][2] = -6 * eiyL2; k[10][4] = 2 * eiyL;   k[10][8] = 6 * eiyL2;  k[10][10] = 4 * eiyL;

  // Geometric stiffness Kg for P-Delta second-order effect (axialForceN: positive = tension, negative = compression)
  if (Math.abs(axialForceN) > 1.0) {
    const pL = axialForceN / (30 * L);
    // Transverse y-plane geometric terms (1, 5, 7, 11)
    const g11 = 36 * pL;
    const g15 = 3 * L * pL;
    const g55 = 4 * L * L * pL;
    const g511 = -L * L * pL;

    k[1][1] += g11;  k[1][5] += g15;  k[1][7] -= g11;  k[1][11] += g15;
    k[5][1] += g15;  k[5][5] += g55;  k[5][7] -= g15;  k[5][11] += g511;
    k[7][1] -= g11;  k[7][5] -= g15;  k[7][7] += g11;  k[7][11] -= g15;
    k[11][1] += g15; k[11][5] += g511; k[11][7] -= g15; k[11][11] += g55;

    // Transverse z-plane geometric terms (2, 4, 8, 10)
    k[2][2] += g11;  k[2][4] -= g15;  k[2][8] -= g11;  k[2][10] -= g15;
    k[4][2] -= g15;  k[4][4] += g55;  k[4][8] += g15;  k[4][10] += g511;
    k[8][2] -= g11;  k[8][4] += g15;  k[8][8] += g11;  k[8][10] += g15;
    k[10][2] -= g15; k[10][4] += g511; k[10][8] += g15; k[10][10] += g55;
  }

  return k;
}

// Static condensation of member end releases
function condenseMemberReleases(
  kRaw: number[][],
  feRaw: number[],
  member: Member
): {
  kCond: number[][];
  feCond: number[];
  releasedIndices: number[];
  retainedIndices: number[];
  kRRInv: number[][];
  kRA: number[][];
} {
  const relFlags = [...member.releasesOrigin, ...member.releasesTerminal];
  const releasedIndices: number[] = [];
  const retainedIndices: number[] = [];
  relFlags.forEach((isRel, idx) => {
    if (isRel) releasedIndices.push(idx);
    else retainedIndices.push(idx);
  });

  if (releasedIndices.length === 0) {
    return {
      kCond: kRaw,
      feCond: feRaw,
      releasedIndices,
      retainedIndices,
      kRRInv: [],
      kRA: [],
    };
  }

  const kRR = releasedIndices.map((r) => releasedIndices.map((c) => kRaw[r][c]));
  const kRA = releasedIndices.map((r) => retainedIndices.map((c) => kRaw[r][c]));
  const kAR = retainedIndices.map((r) => releasedIndices.map((c) => kRaw[r][c]));
  const kRRInv = invertSmallMatrix(kRR);

  // kRRInv * kRA
  const invTimesKRA = kRRInv.map((row) =>
    retainedIndices.map((_, colIdx) => row.reduce((acc, v, mIdx) => acc + v * kRA[mIdx][colIdx], 0))
  );
  // kRRInv * feR
  const feR = releasedIndices.map((r) => feRaw[r]);
  const invTimesFeR = kRRInv.map((row) => row.reduce((acc, v, mIdx) => acc + v * feR[mIdx], 0));

  const kCond: number[][] = Array.from({ length: 12 }, () => new Array(12).fill(0));
  const feCond = new Array(12).fill(0);

  retainedIndices.forEach((rIdx, a) => {
    let fSub = 0;
    for (let m = 0; m < releasedIndices.length; m++) {
      fSub += kAR[a][m] * invTimesFeR[m];
    }
    feCond[rIdx] = feRaw[rIdx] - fSub;

    retainedIndices.forEach((cIdx, b) => {
      let sub = 0;
      for (let m = 0; m < releasedIndices.length; m++) {
        sub += kAR[a][m] * invTimesKRA[m][b];
      }
      kCond[rIdx][cIdx] = kRaw[rIdx][cIdx] - sub;
    });
  });

  return { kCond, feCond, releasedIndices, retainedIndices, kRRInv, kRA };
}

function transformMatrixToGlobal(kLocal: number[][], T: number[][]): number[][] {
  // K_global = T^T * kLocal * T
  const temp: number[][] = Array.from({ length: 12 }, () => new Array(12).fill(0));
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      let s = 0;
      for (let m = 0; m < 12; m++) s += kLocal[i][m] * T[m][j];
      temp[i][j] = s;
    }
  }
  const kGlob: number[][] = Array.from({ length: 12 }, () => new Array(12).fill(0));
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      let s = 0;
      for (let m = 0; m < 12; m++) s += T[m][i] * temp[m][j];
      kGlob[i][j] = s;
    }
  }
  return kGlob;
}

function transformVectorToGlobal(vLocal: number[], T: number[][]): number[] {
  const vGlob = new Array(12).fill(0);
  for (let i = 0; i < 12; i++) {
    let s = 0;
    for (let m = 0; m < 12; m++) s += T[m][i] * vLocal[m];
    vGlob[i] = s;
  }
  return vGlob;
}

// ============================================================================
// 3. AUTOMATIC SLAB YIELD-LINE & STAIRCASE & WALL LOAD GENERATION
// ============================================================================

export function generateTributaryMemberLoads(project: StructuralProject): {
  udLoads: MemberUDLoad[];
  trapLoads: MemberTrapezoidalLoad[];
} {
  const autoUdl: MemberUDLoad[] = [];
  const autoTrap: MemberTrapezoidalLoad[] = [];
  const jointMap = new Map(project.joints.map((j) => [j.id, j]));
  const memberMap = new Map(project.members.map((m) => [m.id, m]));
  let nextUdlId = 100000;
  let nextTrapId = 200000;

  // 1. Brick / Partition wall UDL directly specified on beams
  for (const m of project.members) {
    if (m.category === 'beam' && m.wallBrickLoadKnPerM > 0) {
      autoUdl.push({
        id: nextUdlId++,
        memberId: m.id,
        loadCase: 'SIDL',
        coordSystem: 'global',
        direction: 'Y',
        wKnPerM: -Math.abs(m.wallBrickLoadKnPerM),
        source: 'wall',
        sourceRef: `${m.label} wall`,
      });
    }
  }

  // 2. Slab yield-line tributary loads onto supporting beams (IS 456 Cl. 24.5)
  // Unit weight of reinforced concrete = 25 kN/m^3
  for (const slab of project.slabs) {
    const selfWtKpa = (slab.thickness / 1000) * 25;
    const sunkenFillKpa = ((slab.sunkenDepthMm || 0) / 1000) * 14; // Brick-bat coba / cinder sunken fill
    const dlKpa = selfWtKpa + sunkenFillKpa + slab.floorFinish;
    const llKpa = slab.liveLoad;
    const lxM = Math.max(slab.lx / 1000, 0.3);
    const lyM = Math.max(slab.ly / 1000, lxM);

    const beams = slab.supportingBeamIds
      .map((id) => memberMap.get(id))
      .filter((b): b is Member => Boolean(b));

    if (beams.length === 0) continue;

    if (slab.type === 'cantilever') {
      const cantSpanM = (slab.cantileverSpanMm || slab.lx) / 1000;
      for (const b of beams) {
        if (dlKpa > 0) {
          autoUdl.push({
            id: nextUdlId++,
            memberId: b.id,
            loadCase: 'DL',
            coordSystem: 'global',
            direction: 'Y',
            wKnPerM: -(dlKpa * cantSpanM),
            source: 'slab_yield_line',
            sourceRef: `${slab.label} (Cantilever DL)`,
          });
        }
        if (llKpa > 0) {
          autoUdl.push({
            id: nextUdlId++,
            memberId: b.id,
            loadCase: 'LL',
            coordSystem: 'global',
            direction: 'Y',
            wKnPerM: -(llKpa * cantSpanM),
            source: 'slab_yield_line',
            sourceRef: `${slab.label} (Cantilever LL)`,
          });
        }
      }
      continue;
    }

    if (slab.type === 'one_way' || lyM / lxM > 2.0) {
      // Distribute to the two long-edge beams (or all listed beams proportionally)
      const sorted = [...beams].sort((a, b) => {
        const la = memberLenMm(a, jointMap);
        const lb = memberLenMm(b, jointMap);
        return lb - la;
      });
      const mainBeams = sorted.slice(0, Math.min(2, sorted.length));
      const shareFactor = mainBeams.length === 1 ? lxM : lxM / 2;
      for (const b of mainBeams) {
        autoUdl.push({
          id: nextUdlId++,
          memberId: b.id,
          loadCase: 'DL',
          coordSystem: 'global',
          direction: 'Y',
          wKnPerM: -(dlKpa * shareFactor),
          source: 'slab_yield_line',
          sourceRef: `${slab.label} (1-Way DL)`,
        });
        if (llKpa > 0) {
          autoUdl.push({
            id: nextUdlId++,
            memberId: b.id,
            loadCase: 'LL',
            coordSystem: 'global',
            direction: 'Y',
            wKnPerM: -(llKpa * shareFactor),
            source: 'slab_yield_line',
            sourceRef: `${slab.label} (1-Way LL)`,
          });
        }
      }
    } else {
      // Two-way slab yield-line load distribution (IS 456 Clause 24.5):
      // Short-span beams carry symmetric triangular load with peak w * lx / 2
      // Long-span beams carry symmetric trapezoidal load with peak w * lx / 2
      for (const b of beams) {
        const lenM = memberLenMm(b, jointMap) / 1000;
        const isShortBeam = Math.abs(lenM - lxM) <= Math.abs(lenM - lyM);
        const shape = isShortBeam ? 'triangular_sym' : 'trapezoidal_sym';
        autoTrap.push({
          id: nextTrapId++,
          memberId: b.id,
          loadCase: 'DL',
          coordSystem: 'global',
          direction: 'Y',
          w1KnPerM: 0,
          wMaxKnPerM: -(dlKpa * (lxM / 2)),
          shape,
          source: 'slab_yield_line',
          sourceRef: `${slab.label} (2-Way DL)`,
        });
        if (llKpa > 0) {
          autoTrap.push({
            id: nextTrapId++,
            memberId: b.id,
            loadCase: 'LL',
            coordSystem: 'global',
            direction: 'Y',
            w1KnPerM: 0,
            wMaxKnPerM: -(llKpa * (lxM / 2)),
            shape,
            source: 'slab_yield_line',
            sourceRef: `${slab.label} (2-Way LL)`,
          });
        }
      }
    }
  }

  // 3. Staircase reaction UDL onto supporting landing beams
  for (const st of project.staircases) {
    const slopeFactor = Math.hypot(st.riserMm, st.treadMm) / Math.max(st.treadMm, 100);
    const waistDlKpa = (st.waistThicknessMm / 1000) * 25 * slopeFactor;
    const stepsDlKpa = ((st.riserMm / 2) / 1000) * 25;
    const totalDlKpa = waistDlKpa + stepsDlKpa + st.floorFinish;
    const spanM = st.goingSpanMm / 1000;
    const beams = st.supportBeamIds
      .map((id) => memberMap.get(id))
      .filter((b): b is Member => Boolean(b));
    if (beams.length === 0) continue;
    const share = spanM / beams.length;
    for (const b of beams) {
      autoUdl.push({
        id: nextUdlId++,
        memberId: b.id,
        loadCase: 'DL',
        coordSystem: 'global',
        direction: 'Y',
        wKnPerM: -(totalDlKpa * share),
        source: 'staircase',
        sourceRef: `${st.label} (Stair DL)`,
      });
      autoUdl.push({
        id: nextUdlId++,
        memberId: b.id,
        loadCase: 'LL',
        coordSystem: 'global',
        direction: 'Y',
        wKnPerM: -(st.liveLoad * share),
        source: 'staircase',
        sourceRef: `${st.label} (Stair LL)`,
      });
    }
  }

  return { udLoads: autoUdl, trapLoads: autoTrap };
}

function memberLenMm(m: Member, jointMap: Map<number, Joint>): number {
  const j1 = jointMap.get(m.originJointId);
  const j2 = jointMap.get(m.terminalJointId);
  if (!j1 || !j2) return 1000;
  return Math.hypot(j2.x - j1.x, j2.y - j1.y, j2.z - j1.z);
}

// ============================================================================
// 4. FIXED-END FORCES & INTERNAL STATION INTERPOLATION FOR ARBITRARY LOADS
// ============================================================================

interface LocalResolvedMemberLoads {
  wx: number; // N/mm uniform axial
  wy: number; // N/mm uniform local y
  wz: number; // N/mm uniform local z
  trapLoads: { dir: 'y' | 'z'; wPeak: number; shape: 'triangular_sym' | 'trapezoidal_sym' | 'linear_ramp'; lxRatio: number }[];
  pointLoads: { fx: number; fy: number; fz: number; a: number }[]; // N at distance a (mm)
}

function collectLocalMemberLoads(
  g: MemberGeometry,
  loadCase: 'DL' | 'LL' | 'SIDL',
  allUdl: MemberUDLoad[],
  allTrap: MemberTrapezoidalLoad[],
  allPt: MemberPointLoad[]
): LocalResolvedMemberLoads {
  let wx = 0;
  let wy = 0;
  let wz = 0;
  const trapLoads: LocalResolvedMemberLoads['trapLoads'] = [];
  const pointLoads: LocalResolvedMemberLoads['pointLoads'] = [];

  // Self-weight of member in DL (concrete density = 25 kN/m^3 = 25e-6 N/mm^3)
  if (loadCase === 'DL' && g.member.includeSelfWeight) {
    const swGlobalY = -25e-6 * g.A; // N/mm downward along Global Y
    wx += g.R3[0][1] * swGlobalY;
    wy += g.R3[1][1] * swGlobalY;
    wz += g.R3[2][1] * swGlobalY;
  }

  for (const u of allUdl) {
    if (u.memberId !== g.member.id || u.loadCase !== loadCase) continue;
    // 1 kN/m === 1 N/mm
    const w = u.wKnPerM;
    if (u.coordSystem === 'local') {
      if (u.direction === 'X') wx += w;
      else if (u.direction === 'Y') wy += w;
      else wz += w;
    } else {
      const gv = [u.direction === 'X' ? w : 0, u.direction === 'Y' ? w : 0, u.direction === 'Z' ? w : 0];
      wx += g.R3[0][0] * gv[0] + g.R3[0][1] * gv[1] + g.R3[0][2] * gv[2];
      wy += g.R3[1][0] * gv[0] + g.R3[1][1] * gv[1] + g.R3[1][2] * gv[2];
      wz += g.R3[2][0] * gv[0] + g.R3[2][1] * gv[1] + g.R3[2][2] * gv[2];
    }
  }

  for (const tr of allTrap) {
    if (tr.memberId !== g.member.id || tr.loadCase !== loadCase) continue;
    const wPeak = tr.wMaxKnPerM; // N/mm
    let wyPeak = 0;
    let wzPeak = 0;
    if (tr.coordSystem === 'local') {
      if (tr.direction === 'Y') wyPeak = wPeak;
      if (tr.direction === 'Z') wzPeak = wPeak;
    } else {
      const gv = [tr.direction === 'X' ? wPeak : 0, tr.direction === 'Y' ? wPeak : 0, tr.direction === 'Z' ? wPeak : 0];
      wyPeak = g.R3[1][0] * gv[0] + g.R3[1][1] * gv[1] + g.R3[1][2] * gv[2];
      wzPeak = g.R3[2][0] * gv[0] + g.R3[2][1] * gv[1] + g.R3[2][2] * gv[2];
    }
    if (Math.abs(wyPeak) > 1e-9) {
      trapLoads.push({ dir: 'y', wPeak: wyPeak, shape: tr.shape, lxRatio: 0.75 });
    }
    if (Math.abs(wzPeak) > 1e-9) {
      trapLoads.push({ dir: 'z', wPeak: wzPeak, shape: tr.shape, lxRatio: 0.75 });
    }
  }

  for (const pt of allPt) {
    if (pt.memberId !== g.member.id || pt.loadCase !== loadCase) continue;
    const P = pt.magnitudeKn * 1000; // N
    const a = Math.min(Math.max(pt.distanceFromOriginMm, 0), g.L);
    if (pt.coordSystem === 'local') {
      pointLoads.push({
        fx: pt.direction === 'X' ? P : 0,
        fy: pt.direction === 'Y' ? P : 0,
        fz: pt.direction === 'Z' ? P : 0,
        a,
      });
    } else {
      const gv = [pt.direction === 'X' ? P : 0, pt.direction === 'Y' ? P : 0, pt.direction === 'Z' ? P : 0];
      pointLoads.push({
        fx: g.R3[0][0] * gv[0] + g.R3[0][1] * gv[1] + g.R3[0][2] * gv[2],
        fy: g.R3[1][0] * gv[0] + g.R3[1][1] * gv[1] + g.R3[1][2] * gv[2],
        fz: g.R3[2][0] * gv[0] + g.R3[2][1] * gv[1] + g.R3[2][2] * gv[2],
        a,
      });
    }
  }

  return { wx, wy, wz, trapLoads, pointLoads };
}

/**
 * Computes fixed-end reaction vector fe (12x1) in local coords such that:
 * f_member_ends = k_local * u_local + fe
 * Note sign: for downward load wy < 0, fixed-end upward reaction Fy1 = -wy*L/2 > 0, Mz1 = -wy*L^2/12 > 0, Mz2 = +wy*L^2/12 < 0.
 */
function computeFixedEndForcesLocal(g: MemberGeometry, loads: LocalResolvedMemberLoads): number[] {
  const L = g.L;
  const fe = new Array(12).fill(0);

  // Uniform loads
  fe[0] -= (loads.wx * L) / 2;
  fe[6] -= (loads.wx * L) / 2;

  fe[1] -= (loads.wy * L) / 2;
  fe[5] -= (loads.wy * L * L) / 12;
  fe[7] -= (loads.wy * L) / 2;
  fe[11] += (loads.wy * L * L) / 12;

  fe[2] -= (loads.wz * L) / 2;
  fe[4] += (loads.wz * L * L) / 12;
  fe[8] -= (loads.wz * L) / 2;
  fe[10] -= (loads.wz * L * L) / 12;

  // Triangular / Trapezoidal yield-line & ramp loads
  for (const tr of loads.trapLoads) {
    const w = tr.wPeak;
    let R1 = 0;
    let R2 = 0;
    let M1 = 0;
    let M2 = 0;
    if (tr.shape === 'triangular_sym') {
      // Peak w at midspan: Total load = w*L/2; Fixed end moment = 5*w*L^2 / 96
      R1 = (w * L) / 4;
      R2 = (w * L) / 4;
      M1 = (5 * w * L * L) / 96;
      M2 = -(5 * w * L * L) / 96;
    } else if (tr.shape === 'trapezoidal_sym') {
      // IS 456 Yield line trapezoidal (beta = ly/lx ~ 1.33 -> alpha = lx/(2*ly) ~ 0.375):
      // Total load = w*L*(1 - alpha); FEM = w*L^2*(1 - 2*alpha^2 + alpha^3)/12
      const alpha = 0.33;
      R1 = (w * L * (1 - alpha)) / 2;
      R2 = R1;
      M1 = (w * L * L * (1 - 2 * alpha * alpha + alpha * alpha * alpha)) / 12;
      M2 = -M1;
    } else {
      // Linear ramp 0 at origin -> w at terminal (UIL)
      R1 = (3 * w * L) / 20;
      R2 = (7 * w * L) / 20;
      M1 = (w * L * L) / 30;
      M2 = -(w * L * L) / 20;
    }

    if (tr.dir === 'y') {
      fe[1] -= R1;
      fe[5] -= M1;
      fe[7] -= R2;
      fe[11] -= M2;
    } else {
      fe[2] -= R1;
      fe[4] += M1;
      fe[8] -= R2;
      fe[10] += M2;
    }
  }

  // Point loads at distance a from origin
  for (const pt of loads.pointLoads) {
    const a = pt.a;
    const b = L - a;
    fe[0] -= (pt.fx * b) / L;
    fe[6] -= (pt.fx * a) / L;

    const ry1 = (pt.fy * b * b * (3 * a + b)) / Math.pow(L, 3);
    const ry2 = (pt.fy * a * a * (a + 3 * b)) / Math.pow(L, 3);
    const mz1 = (pt.fy * a * b * b) / (L * L);
    const mz2 = -(pt.fy * a * a * b) / (L * L);
    fe[1] -= ry1;
    fe[5] -= mz1;
    fe[7] -= ry2;
    fe[11] -= mz2;

    const rz1 = (pt.fz * b * b * (3 * a + b)) / Math.pow(L, 3);
    const rz2 = (pt.fz * a * a * (a + 3 * b)) / Math.pow(L, 3);
    const my1 = -(pt.fz * a * b * b) / (L * L);
    const my2 = (pt.fz * a * a * b) / (L * L);
    fe[2] -= rz1;
    fe[4] -= my1;
    fe[8] -= rz2;
    fe[10] -= my2;
  }

  return fe;
}

function evaluateLoadIntensityAtX(x: number, L: number, loads: LocalResolvedMemberLoads): { qx: number; qy: number; qz: number } {
  let qx = loads.wx;
  let qy = loads.wy;
  let qz = loads.wz;
  const xi = x / L;
  for (const tr of loads.trapLoads) {
    let factor = 0;
    if (tr.shape === 'triangular_sym') {
      factor = xi <= 0.5 ? 2 * xi : 2 * (1 - xi);
    } else if (tr.shape === 'trapezoidal_sym') {
      const a = 0.33;
      if (xi < a) factor = xi / a;
      else if (xi > 1 - a) factor = (1 - xi) / a;
      else factor = 1;
    } else {
      factor = xi;
    }
    if (tr.dir === 'y') qy += tr.wPeak * factor;
    else qz += tr.wPeak * factor;
  }
  return { qx, qy, qz };
}

function buildMemberStations(
  g: MemberGeometry,
  endForcesLocalN: number[], // 12 values in N and N-mm
  uLocalFull: number[], // 12 local displacements (mm and rad, AFTER recovering end releases!)
  loads: LocalResolvedMemberLoads
): MemberStationForce[] {
  const nSeg = 20;
  const L = g.L;
  const dx = L / nSeg;

  // At x = 0 (origin):
  // Axial compression +N = +endForcesLocalN[0] (since local force pushing into origin toward +x is compression!)
  // Shear Vy(0) = endForcesLocalN[1]
  // Shear Vz(0) = endForcesLocalN[2]
  // Torsion Tx(0) = endForcesLocalN[3]
  // Bending Mz(0) = -endForcesLocalN[5] (Engineering convention: +Mz = sagging / tension at bottom -y face! At fixed support under downward load, endForcesLocalN[5] > 0 CCW, which is hogging tension on top -> Mz_eng = -endForcesLocalN[5] < 0 hogging!)
  // Bending My(0) = endForcesLocalN[4]
  let N = endForcesLocalN[0];
  let Vy = endForcesLocalN[1];
  let Vz = endForcesLocalN[2];
  const Tx = endForcesLocalN[3];
  let Mz = -endForcesLocalN[5];
  let My = endForcesLocalN[4];

  // Hermite cubic beam deflection + double integration of distributed span load
  const v1 = uLocalFull[1], thz1 = uLocalFull[5], v2 = uLocalFull[7], thz2 = uLocalFull[11];
  const w1 = uLocalFull[2], thy1 = uLocalFull[4], w2 = uLocalFull[8], thy2 = uLocalFull[10];

  const stations: MemberStationForce[] = [];
  let prevQ = evaluateLoadIntensityAtX(0, L, loads);

  for (let s = 0; s <= nSeg; s++) {
    const x = s * dx;
    const xi = x / L;
    if (s > 0) {
      const xPrev = (s - 1) * dx;
      const curQ = evaluateLoadIntensityAtX(x, L, loads);
      const avgQx = 0.5 * (prevQ.qx + curQ.qx);
      const avgQy = 0.5 * (prevQ.qy + curQ.qy);
      const avgQz = 0.5 * (prevQ.qz + curQ.qz);

      const VyPrev = Vy;
      const VzPrev = Vz;

      // Apply any point loads falling inside (xPrev, x]
      for (const pt of loads.pointLoads) {
        if ((s === 1 && pt.a >= 0 && pt.a <= x) || (pt.a > xPrev && pt.a <= x)) {
          const distBefore = pt.a - xPrev;
          const distAfter = x - pt.a;
          // Integrate moment smoothly across point load jump
          Mz += VyPrev * distBefore + (VyPrev + pt.fy) * distAfter + 0.5 * avgQy * dx * dx - (VyPrev * dx + 0.5 * avgQy * dx * dx);
          My += VzPrev * distBefore + (VzPrev + pt.fz) * distAfter + 0.5 * avgQz * dx * dx - (VzPrev * dx + 0.5 * avgQz * dx * dx);
          N += pt.fx;
          Vy += pt.fy;
          Vz += pt.fz;
        }
      }

      N += avgQx * dx;
      Mz += VyPrev * dx + 0.5 * avgQy * dx * dx;
      My += VzPrev * dx + 0.5 * avgQz * dx * dx;
      Vy += avgQy * dx;
      Vz += avgQz * dx;
      prevQ = curQ;
    }

    // Hermite shape interpolation + fixed-fixed midspan sag term w*x^2*(L-x)^2 / (24*EI)
    const h1 = 1 - 3 * xi * xi + 2 * xi * xi * xi;
    const h2 = L * (xi - 2 * xi * xi + xi * xi * xi);
    const h3 = 3 * xi * xi - 2 * xi * xi * xi;
    const h4 = L * (-xi * xi + xi * xi * xi);

    const fixedSagY = (prevQ.qy * x * x * (L - x) * (L - x)) / (24 * g.E * g.Iz);
    const fixedSagZ = (prevQ.qz * x * x * (L - x) * (L - x)) / (24 * g.E * g.Iy);

    const dyMm = h1 * v1 + h2 * thz1 + h3 * v2 + h4 * thz2 + fixedSagY;
    const dzMm = h1 * w1 - h2 * thy1 + h3 * w2 - h4 * thy2 + fixedSagZ;

    stations.push({
      xRatio: xi,
      xMm: x,
      N: N / 1000, // kN
      Vy: Vy / 1000, // kN
      Vz: Vz / 1000, // kN
      Tx: Tx / 1e6, // kN-m
      My: My / 1e6, // kN-m
      Mz: Mz / 1e6, // kN-m
      dyMm,
      dzMm,
    });
  }

  return stations;
}

// ============================================================================
// 5. IS 1893 (PART 1): 2016 SEISMIC & IS 875 (PART 3): 2015 WIND ENGINE
// ============================================================================

const ZONE_FACTORS: Record<SeismicConfig['zone'], number> = {
  II: 0.10,
  III: 0.16,
  IV: 0.24,
  V: 0.36,
};

export function computeSaOverG(
  periodT: number,
  soilType: SeismicConfig['soilType'],
  dampingPercent: number,
  isResponseSpectrum: boolean
): number {
  const T = Math.max(periodT, 0.001);
  let sa = 2.5;

  // IS 1893 (Part 1): 2016 Clause 6.4.2 (ESM vs RSA plateau at short period)
  if (soilType === 'I_Rocky') {
    if (T < 0.10) sa = isResponseSpectrum ? 1 + 15 * T : 2.5;
    else if (T <= 0.40) sa = 2.5;
    else if (T <= 4.0) sa = 1.0 / T;
    else sa = 0.25;
  } else if (soilType === 'II_Medium') {
    if (T < 0.10) sa = isResponseSpectrum ? 1 + 15 * T : 2.5;
    else if (T <= 0.55) sa = 2.5;
    else if (T <= 4.0) sa = 1.36 / T;
    else sa = 0.34;
  } else {
    if (T < 0.10) sa = isResponseSpectrum ? 1 + 15 * T : 2.5;
    else if (T <= 0.67) sa = 2.5;
    else if (T <= 4.0) sa = 1.67 / T;
    else sa = 0.42;
  }

  // Damping multiplier per IS 1893 Table 3 (5% = 1.0)
  const dampFactor =
    dampingPercent <= 2 ? 1.40 :
    dampingPercent <= 5 ? 1.00 :
    dampingPercent <= 7 ? 0.90 :
    0.80;

  return sa * dampFactor;
}

/**
 * IS 875 (Part 3): 2015 Terrain & Height Multiplier k2(z)
 */
export function computeWindK2(heightM: number, category: WindConfig['terrainCategory']): number {
  const tableH = [10, 15, 20, 30, 50, 100];
  const tableK2: Record<1 | 2 | 3 | 4, number[]> = {
    1: [1.05, 1.09, 1.12, 1.15, 1.20, 1.26],
    2: [1.00, 1.05, 1.07, 1.12, 1.17, 1.24],
    3: [0.91, 0.97, 1.01, 1.06, 1.12, 1.20],
    4: [0.80, 0.80, 0.80, 0.97, 1.10, 1.20],
  };
  const vals = tableK2[category];
  if (heightM <= 10) return vals[0];
  if (heightM >= 100) return vals[vals.length - 1];
  for (let i = 0; i < tableH.length - 1; i++) {
    if (heightM >= tableH[i] && heightM <= tableH[i + 1]) {
      const t = (heightM - tableH[i]) / (tableH[i + 1] - tableH[i]);
      return vals[i] + t * (vals[i + 1] - vals[i]);
    }
  }
  return 1.0;
}

// ============================================================================
// 6. FULL 3D SPACE FRAME + P-DELTA + RSA + COMBINATION ENVELOPE SOLVER
// ============================================================================

export function runFullStructuralAnalysis(project: StructuralProject): AnalysisResults {
  const codeWarnings: string[] = [];

  if (project.joints.length < 2 || project.members.length === 0) {
    throw new Error('Model must contain at least 2 joints and 1 structural member.');
  }

  // IS 1893:2016 Table 9 seismic frame system eligibility check
  if (
    project.seismic.enabled &&
    project.seismic.frameSystem === 'OMRF' &&
    project.seismic.zone !== 'II'
  ) {
    codeWarnings.push(
      `IS 1893:2016 Table 9 Violation: Ordinary Moment Resisting Frames (OMRF) are prohibited in Seismic Zone ${project.seismic.zone}. Auto-applying SMRF checks is strongly recommended.`
    );
  }

  // Auto-generate slab yield-line, brick wall, and staircase member loads
  const autoGen = generateTributaryMemberLoads(project);
  const allUdl = [...project.udLoads.filter((u) => u.source !== 'slab_yield_line' && u.source !== 'staircase'), ...autoGen.udLoads];
  const allTrap = [...project.trapLoads.filter((t) => t.source !== 'slab_yield_line'), ...autoGen.trapLoads];
  const allPt = project.pointLoads;

  // Bandwidth-reducing spatial sort of joints (Y -> X -> Z)
  const sortedJoints = [...project.joints].sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
  const jointMap = new Map(project.joints.map((j) => [j.id, j]));
  const jointToNodeIdx = new Map<number, number>();
  sortedJoints.forEach((j, idx) => jointToNodeIdx.set(j.id, idx));

  const nNodes = sortedJoints.length;
  const nDof = nNodes * 6;

  // Precompute member geometries
  const geoms = project.members.map((m) =>
    computeMemberGeometry(m, jointMap, project.seismic.crackedSectionModifiers)
  );

  // Compute half-bandwidth bw
  let bw = 6;
  for (const g of geoms) {
    const i1 = jointToNodeIdx.get(g.jO.id)!;
    const i2 = jointToNodeIdx.get(g.jT.id)!;
    const maxDiff = (Math.abs(i2 - i1) + 1) * 6;
    if (maxDiff > bw) bw = maxDiff;
  }

  // If rigid floor diaphragm is enabled, link horizontal plane joints via penalty master-slave or compute floor levels
  const levelsY = Array.from(new Set(project.joints.map((j) => Math.round(j.y)))).sort((a, b) => a - b);
  const baseY = levelsY[0] ?? 0;
  const elevatedLevels = levelsY.filter((y) => y > baseY + 10);

  // Floor plan bounding box
  const xs = project.joints.map((j) => j.x);
  const zs = project.joints.map((j) => j.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const planDimDxM = Math.max((maxX - minX) / 1000, 1.0);
  const planDimDzM = Math.max((maxZ - minZ) / 1000, 1.0);
  const totalHeightHM = Math.max(((levelsY[levelsY.length - 1] ?? baseY) - baseY) / 1000, 3.0);

  // --------------------------------------------------------------------------
  // Compute Lumped Joint Seismic Weights, CM, CS, Storey Stiffness, EQ & Wind!
  // --------------------------------------------------------------------------
  const jointGravityWeightKn = new Map<number, { dl: number; ll: number }>();
  project.joints.forEach((j) => jointGravityWeightKn.set(j.id, { dl: 0, ll: 0 }));

  // Lumped member self-weight + member DL/SIDL/LL to end joints
  for (const g of geoms) {
    const dlLoads = collectLocalMemberLoads(g, 'DL', allUdl, allTrap, allPt);
    const sidlLoads = collectLocalMemberLoads(g, 'SIDL', allUdl, allTrap, allPt);
    const llLoads = collectLocalMemberLoads(g, 'LL', allUdl, allTrap, allPt);

    const feDl = computeFixedEndForcesLocal(g, dlLoads);
    const feSidl = computeFixedEndForcesLocal(g, sidlLoads);
    const feLl = computeFixedEndForcesLocal(g, llLoads);

    const gDl = transformVectorToGlobal(feDl, g.T12);
    const gSidl = transformVectorToGlobal(feSidl, g.T12);
    const gLl = transformVectorToGlobal(feLl, g.T12);

    const w1 = jointGravityWeightKn.get(g.jO.id)!;
    const w2 = jointGravityWeightKn.get(g.jT.id)!;
    // Fixed-end global Y reaction > 0 means upward support reaction against downward gravity weight
    w1.dl += Math.max(0, (gDl[1] + gSidl[1]) / 1000);
    w2.dl += Math.max(0, (gDl[7] + gSidl[7]) / 1000);
    w1.ll += Math.max(0, gLl[1] / 1000);
    w2.ll += Math.max(0, gLl[7] / 1000);
  }

  for (const jl of project.jointLoads) {
    const entry = jointGravityWeightKn.get(jl.jointId);
    if (!entry) continue;
    const downKn = Math.max(0, -jl.fy);
    if (jl.loadCase === 'LL') entry.ll += downKn;
    else entry.dl += downKn;
  }

  const roofLevelY = elevatedLevels[elevatedLevels.length - 1] ?? baseY;

  // Compute floor diaphragm metrics (Wi, CM, CS, Kx, Kz, Io)
  interface RawFloorData {
    levelY: number;
    prevLevelY: number;
    hFromBaseM: number;
    storeyHeightMm: number;
    WiKn: number;
    cmX: number;
    cmZ: number;
    csX: number;
    csZ: number;
    KxKnPerM: number; // kN/m
    KzKnPerM: number; // kN/m
    IoKnM2: number;
    jointWeights: { joint: Joint; wKn: number }[];
  }

  const rawFloors: RawFloorData[] = elevatedLevels.map((lvlY, idx) => {
    const prevY = idx === 0 ? baseY : elevatedLevels[idx - 1];
    const hStoreyMm = Math.max(lvlY - prevY, 500);
    const hFromBaseM = (lvlY - baseY) / 1000;
    const isRoof = lvlY === roofLevelY;
    // IS 1893 Cl. 7.3.2: Roof imposed load is not included in seismic weight
    const llFactor = isRoof ? 0 : project.seismic.liveLoadReductionFactor;

    const lvlJoints = project.joints.filter((j) => Math.abs(j.y - lvlY) <= 15);
    let sumW = 0;
    let sumWX = 0;
    let sumWZ = 0;
    const jointWeights: { joint: Joint; wKn: number }[] = [];

    for (const j of lvlJoints) {
      const gw = jointGravityWeightKn.get(j.id) || { dl: 0, ll: 0 };
      const wj = gw.dl + llFactor * gw.ll;
      jointWeights.push({ joint: j, wKn: wj });
      sumW += wj;
      sumWX += wj * j.x;
      sumWZ += wj * j.z;
    }

    const cmX = sumW > 0 ? sumWX / sumW : (minX + maxX) / 2;
    const cmZ = sumW > 0 ? sumWZ / sumW : (minZ + maxZ) / 2;

    let IoKnM2 = 0;
    for (const jw of jointWeights) {
      const rxM = (jw.joint.x - cmX) / 1000;
      const rzM = (jw.joint.z - cmZ) / 1000;
      IoKnM2 += jw.wKn * (rxM * rxM + rzM * rzM);
    }

    // Columns / Shear walls spanning into this level (between prevY and lvlY)
    let sumKxNPerMm = 0;
    let sumKzNPerMm = 0;
    let sumKxZ = 0;
    let sumKzX = 0;

    for (const g of geoms) {
      if (g.member.category === 'beam') continue;
      const yMin = Math.min(g.jO.y, g.jT.y);
      const yMax = Math.max(g.jO.y, g.jT.y);
      if (yMax >= lvlY - 25 && yMin <= prevY + 25) {
        // Lateral shear stiffness 12*E*I / h^3 projected onto Global X and Global Z
        const kLocalY = (12 * g.E * g.Iz) / Math.pow(g.L, 3);
        const kLocalZ = (12 * g.E * g.Iy) / Math.pow(g.L, 3);
        // Global X projection of local y & z axes:
        const kx = kLocalY * g.R3[1][0] * g.R3[1][0] + kLocalZ * g.R3[2][0] * g.R3[2][0];
        const kz = kLocalY * g.R3[1][2] * g.R3[1][2] + kLocalZ * g.R3[2][2] * g.R3[2][2];
        const colX = 0.5 * (g.jO.x + g.jT.x);
        const colZ = 0.5 * (g.jO.z + g.jT.z);
        sumKxNPerMm += kx;
        sumKzNPerMm += kz;
        sumKxZ += kx * colZ;
        sumKzX += kz * colX;
      }
    }

    const csZ = sumKxNPerMm > 0 ? sumKxZ / sumKxNPerMm : cmZ;
    const csX = sumKzNPerMm > 0 ? sumKzX / sumKzNPerMm : cmX;

    return {
      levelY: lvlY,
      prevLevelY: prevY,
      hFromBaseM,
      storeyHeightMm: hStoreyMm,
      WiKn: sumW,
      cmX,
      cmZ,
      csX,
      csZ,
      KxKnPerM: sumKxNPerMm, // 1 N/mm === 1 kN/m!
      KzKnPerM: sumKzNPerMm,
      IoKnM2,
      jointWeights,
    };
  });

  // --------------------------------------------------------------------------
  // IS 1893:2016 Equivalent Static + Dynamic Response Spectrum (SRSS & CQC)
  // --------------------------------------------------------------------------
  const Z = ZONE_FACTORS[project.seismic.zone];
  const I = project.seismic.importanceFactor;
  const R = Math.max(project.seismic.responseReductionR, 1.0);

  // IS 1893 Cl. 7.6.1 / 7.6.2 Fundamental Natural Period Ta
  const TaX =
    project.seismic.buildingTypeForTa === 'bare_rc_frame'
      ? 0.075 * Math.pow(totalHeightHM, 0.75)
      : (0.09 * totalHeightHM) / Math.sqrt(planDimDxM);
  const TaZ =
    project.seismic.buildingTypeForTa === 'bare_rc_frame'
      ? 0.075 * Math.pow(totalHeightHM, 0.75)
      : (0.09 * totalHeightHM) / Math.sqrt(planDimDzM);

  const saEsmX = computeSaOverG(TaX, project.seismic.soilType, project.seismic.dampingPercent, false);
  const saEsmZ = computeSaOverG(TaZ, project.seismic.soilType, project.seismic.dampingPercent, false);

  // Cl. 6.4.2: Ah shall not be taken less than (Z/2)*(I/R)*min
  const ahX = project.seismic.enabled ? (Z / 2) * (I / R) * saEsmX : 0;
  const ahZ = project.seismic.enabled ? (Z / 2) * (I / R) * saEsmZ : 0;

  const totalWKn = rawFloors.reduce((s, f) => s + f.WiKn, 0);
  const esmVbX = ahX * totalWKn;
  const esmVbZ = ahZ * totalWKn;

  // ESM vertical parabolic distribution Qi = Vb * (Wi * hi^2) / sum(Wj * hj^2)
  const sumWh2 = Math.max(rawFloors.reduce((s, f) => s + f.WiKn * f.hFromBaseM * f.hFromBaseM, 0), 1e-6);
  const esmQix = rawFloors.map((f) => (esmVbX * f.WiKn * f.hFromBaseM * f.hFromBaseM) / sumWh2);
  const esmQiz = rawFloors.map((f) => (esmVbZ * f.WiKn * f.hFromBaseM * f.hFromBaseM) / sumWh2);

  // Dynamic Multi-Storey Shear-Building Condensation + Eigenvalue RSA (SRSS & CQC)
  const nFl = rawFloors.length;
  const buildModalAnalysis = (dir: 'X' | 'Z'): { modes: ModalModeResult[]; combinedQi: number[]; rawVb: number } => {
    if (nFl === 0 || !project.seismic.enabled) return { modes: [], combinedQi: new Array(nFl).fill(0), rawVb: 0 };
    const Kmat: number[][] = Array.from({ length: nFl }, () => new Array(nFl).fill(0));
    const Mvec: number[] = rawFloors.map((f) => Math.max(f.WiKn / 9.81, 0.01)); // Mass in tonnes (kN / m/s^2 -> kN*s^2/m)
    for (let i = 0; i < nFl; i++) {
      const ki = Math.max(dir === 'X' ? rawFloors[i].KxKnPerM : rawFloors[i].KzKnPerM, 100);
      Kmat[i][i] += ki;
      if (i > 0) {
        Kmat[i - 1][i - 1] += ki;
        Kmat[i - 1][i] -= ki;
        Kmat[i][i - 1] -= ki;
      }
    }

    const { omega2, vectors } = solveGeneralizedSymmetricEigen(Kmat, Mvec);
    const modes: ModalModeResult[] = [];
    const gAcc = 9.81;

    for (let k = 0; k < nFl; k++) {
      const w = Math.sqrt(Math.max(omega2[k], 1e-4));
      const Tk = (2 * Math.PI) / w;
      const phi = vectors[k];
      let num = 0;
      let den = 0;
      for (let i = 0; i < nFl; i++) {
        num += rawFloors[i].WiKn * phi[i];
        den += rawFloors[i].WiKn * phi[i] * phi[i];
      }
      const Pk = den > 0 ? num / den : 0;
      const MkWeightKn = den > 0 ? (num * num) / den : 0;
      const modalMassPct = totalWKn > 0 ? (MkWeightKn / totalWKn) * 100 : 0;
      const saG = computeSaOverG(Tk, project.seismic.soilType, project.seismic.dampingPercent, true);
      const Ak = (Z / 2) * (I / R) * saG;

      const maxAbsPhi = Math.max(...phi.map((v) => Math.abs(v)), 1e-9);
      const shapeByLvl: Record<number, number> = {};
      const forcesByLvl: Record<number, number> = {};
      let vbk = 0;

      for (let i = 0; i < nFl; i++) {
        shapeByLvl[rawFloors[i].levelY] = phi[i] / maxAbsPhi;
        // IS 1893 Cl. 7.7.5.4: Qik = Ak * phi_ik * Pk * Wi
        const qik = Ak * phi[i] * Pk * rawFloors[i].WiKn;
        forcesByLvl[rawFloors[i].levelY] = qik;
        vbk += qik;
      }

      modes.push({
        modeNumber: k + 1,
        direction: dir,
        periodSec: Tk,
        frequencyRadSec: w,
        saOverG: saG,
        participationFactorPk: Pk,
        modalMassKn: MkWeightKn,
        modalMassPercent: modalMassPct,
        modeShapeByLevel: shapeByLvl,
        modalStoreyForcesKn: forcesByLvl,
        modalBaseShearKn: Math.abs(vbk),
      });
    }

    // Combine modal storey shears Vik via SRSS or CQC (IS 1893 Cl. 7.7.5.3)
    const xiDamp = project.seismic.dampingPercent / 100;
    const modalShears: number[][] = modes.map((m) => {
      const v: number[] = new Array(nFl).fill(0);
      let cum = 0;
      for (let i = nFl - 1; i >= 0; i--) {
        cum += m.modalStoreyForcesKn[rawFloors[i].levelY] || 0;
        v[i] = cum;
      }
      return v;
    });

    const combinedShear = new Array(nFl).fill(0);
    for (let lvl = 0; lvl < nFl; lvl++) {
      let sum2 = 0;
      for (let r = 0; r < modes.length; r++) {
        for (let s = 0; s < modes.length; s++) {
          let rho = r === s ? 1 : 0;
          if (project.seismic.method === 'RSA_CQC' && r !== s) {
            const beta = modes[s].frequencyRadSec / modes[r].frequencyRadSec;
            const numCqc = 8 * xiDamp * xiDamp * Math.pow(1 + beta, 1.5) * Math.pow(beta, 1.5);
            const denCqc =
              Math.pow(1 - beta * beta, 2) +
              4 * xiDamp * xiDamp * beta * Math.pow(1 + beta, 2);
            rho = denCqc > 0 ? numCqc / denCqc : 0;
          }
          sum2 += rho * modalShears[r][lvl] * modalShears[s][lvl];
        }
      }
      combinedShear[lvl] = Math.sqrt(Math.max(sum2, 0));
    }

    const combinedQi = combinedShear.map((vi, idx) =>
      idx === nFl - 1 ? vi : Math.max(vi - combinedShear[idx + 1], 0)
    );
    return { modes, combinedQi, rawVb: combinedShear[0] ?? 0 };
  };

  const rsaX = buildModalAnalysis('X');
  const rsaZ = buildModalAnalysis('Z');

  // IS 1893:2016 Cl. 7.7.3 Base Shear Scaling: if VB_dynamic < VB_empirical, scale up by VB_bar / VB!
  const rsaScaleX = rsaX.rawVb > 0 && rsaX.rawVb < esmVbX ? esmVbX / rsaX.rawVb : 1.0;
  const rsaScaleZ = rsaZ.rawVb > 0 && rsaZ.rawVb < esmVbZ ? esmVbZ / rsaZ.rawVb : 1.0;

  const finalQix =
    project.seismic.method === 'ESM'
      ? esmQix
      : rsaX.combinedQi.map((q) => q * rsaScaleX);
  const finalQiz =
    project.seismic.method === 'ESM'
      ? esmQiz
      : rsaZ.combinedQi.map((q) => q * rsaScaleZ);

  // --------------------------------------------------------------------------
  // IS 875 (Part 3): 2015 Wind Lateral Force Per Floor
  // --------------------------------------------------------------------------
  let topWindPressurePa = 0;
  const windForcesX: number[] = [];
  const windForcesZ: number[] = [];

  for (let i = 0; i < nFl; i++) {
    if (!project.wind.enabled) {
      windForcesX.push(0);
      windForcesZ.push(0);
      continue;
    }
    const f = rawFloors[i];
    const nextH = i < nFl - 1 ? (rawFloors[i + 1].levelY - f.levelY) / 1000 : 0;
    const tribHeightM = (f.storeyHeightMm / 1000) * 0.5 + nextH * 0.5 + (i === nFl - 1 ? 1.0 : 0); // +1m parapet at roof
    const k2 = computeWindK2(f.hFromBaseM, project.wind.terrainCategory);
    const Vz =
      project.wind.basicWindSpeedVb *
      project.wind.k1RiskCoeff *
      k2 *
      project.wind.k3TopographyFactor *
      project.wind.k4ImportanceCyclonic;
    const pzPa = 0.6 * Vz * Vz; // N/m^2
    // IS 875:2015 Cl. 7.2: pd = max(kd * ka * kc * pz, 0.70 * pz) ~ 0.9 * 0.9 * 0.9 * pz >= 0.70 pz
    const pdPa = Math.max(0.73 * pzPa, 0.70 * pzPa);
    topWindPressurePa = Math.max(topWindPressurePa, pdPa);

    // Wind along X hits Z-width facade; Wind along Z hits X-width facade
    const fxKn = (pdPa * project.wind.dragForceCoeffCf * (planDimDzM * tribHeightM)) / 1000;
    const fzKn = (pdPa * project.wind.dragForceCoeffCf * (planDimDxM * tribHeightM)) / 1000;
    windForcesX.push(fxKn);
    windForcesZ.push(fzKn);
  }

  // --------------------------------------------------------------------------
  // Assemble Banded Global Stiffness Matrix & Load Case Force Vectors
  // --------------------------------------------------------------------------
  const primaryCases: LoadCaseId[] = ['DL', 'LL', 'SIDL', 'EQX', 'EQZ', 'WLX', 'WLZ'];

  // Build RHS load vectors (in N and N-mm) for the 7 primary cases
  const baseFVectors: Record<LoadCaseId, Float64Array> = {
    DL: new Float64Array(nDof),
    LL: new Float64Array(nDof),
    SIDL: new Float64Array(nDof),
    EQX: new Float64Array(nDof),
    EQZ: new Float64Array(nDof),
    WLX: new Float64Array(nDof),
    WLZ: new Float64Array(nDof),
  };

  // Direct nodal loads
  for (const jl of project.jointLoads) {
    const idx = jointToNodeIdx.get(jl.jointId);
    if (idx === undefined) continue;
    const off = idx * 6;
    const vec = baseFVectors[jl.loadCase];
    vec[off + 0] += jl.fx * 1000;
    vec[off + 1] += jl.fy * 1000;
    vec[off + 2] += jl.fz * 1000;
    vec[off + 3] += jl.mx * 1e6;
    vec[off + 4] += jl.my * 1e6;
    vec[off + 5] += jl.mz * 1e6;
  }

  // Seismic & Wind floor lateral forces distributed proportionally by joint mass (with accidental torsional moment per IS 1893 Cl. 7.8.2!)
  rawFloors.forEach((fl, fIdx) => {
    const qxN = (finalQix[fIdx] || 0) * 1000;
    const qzN = (finalQiz[fIdx] || 0) * 1000;
    const wxN = (windForcesX[fIdx] || 0) * 1000;
    const wzN = (windForcesZ[fIdx] || 0) * 1000;

    const lvlJoints = fl.jointWeights;
    if (lvlJoints.length === 0) return;
    const wTot = fl.WiKn;

    // Accidental torsion +/- 0.05 * b_i about vertical Y axis
    const eAccZ = project.seismic.accidentalEccentricity ? 0.05 * (maxZ - minZ) : 0;
    const eAccX = project.seismic.accidentalEccentricity ? 0.05 * (maxX - minX) : 0;
    const mtFromEqx = qxN * eAccZ; // N-mm torsional moment about CM
    const mtFromEqz = qzN * eAccX;
    const sumR2 = Math.max(
      lvlJoints.reduce(
        (s, jw) =>
          s +
          (wTot > 0 ? jw.wKn : 1) *
            (Math.pow(jw.joint.x - fl.cmX, 2) + Math.pow(jw.joint.z - fl.cmZ, 2)),
        0
      ),
      1.0
    );

    for (const jw of lvlJoints) {
      const idx = jointToNodeIdx.get(jw.joint.id)!;
      const off = idx * 6;
      const share = wTot > 0 ? jw.wKn / wTot : 1 / lvlJoints.length;
      const wFactor = wTot > 0 ? jw.wKn : 1;
      const dxCm = jw.joint.x - fl.cmX;
      const dzCm = jw.joint.z - fl.cmZ;

      // Lateral translation share + torsional couple share
      baseFVectors.EQX[off + 0] += qxN * share - (mtFromEqx * wFactor * dzCm) / sumR2;
      baseFVectors.EQX[off + 2] += (mtFromEqx * wFactor * dxCm) / sumR2;

      baseFVectors.EQZ[off + 2] += qzN * share + (mtFromEqz * wFactor * dxCm) / sumR2;
      baseFVectors.EQZ[off + 0] -= (mtFromEqz * wFactor * dzCm) / sumR2;

      baseFVectors.WLX[off + 0] += wxN * (1 / lvlJoints.length);
      baseFVectors.WLZ[off + 2] += wzN * (1 / lvlJoints.length);
    }
  });

  // Precompute member fixed-end forces for gravity cases (DL, LL, SIDL)
  interface PreparedMemberCaseData {
    loadsLocal: Record<'DL' | 'LL' | 'SIDL', LocalResolvedMemberLoads>;
    feRawLocal: Record<'DL' | 'LL' | 'SIDL', number[]>;
  }

  const memberCaseData: PreparedMemberCaseData[] = geoms.map((g) => {
    const dlL = collectLocalMemberLoads(g, 'DL', allUdl, allTrap, allPt);
    const llL = collectLocalMemberLoads(g, 'LL', allUdl, allTrap, allPt);
    const sidlL = collectLocalMemberLoads(g, 'SIDL', allUdl, allTrap, allPt);
    return {
      loadsLocal: { DL: dlL, LL: llL, SIDL: sidlL },
      feRawLocal: {
        DL: computeFixedEndForcesLocal(g, dlL),
        LL: computeFixedEndForcesLocal(g, llL),
        SIDL: computeFixedEndForcesLocal(g, sidlL),
      },
    };
  });

  // Iterative P-Delta Loop (1 iteration for linear first-order, up to pDeltaMaxIter for second-order!)
  const memberAxialForPDelta = new Float64Array(geoms.length); // N (+ tension, - compression under 1.2(DL+SIDL+LL))
  const maxIter = project.analysisConfig.pDeltaEnabled ? Math.max(project.analysisConfig.pDeltaMaxIter, 3) : 1;
  let pDeltaIterations = 1;
  let firstIterTopDisp = 0;
  let finalIterTopDisp = 0;

  let solvedPrimaryDisplacements: Record<LoadCaseId, Float64Array> = {
    DL: new Float64Array(nDof),
    LL: new Float64Array(nDof),
    SIDL: new Float64Array(nDof),
    EQX: new Float64Array(nDof),
    EQZ: new Float64Array(nDof),
    WLX: new Float64Array(nDof),
    WLZ: new Float64Array(nDof),
  };

  // Diaphragm constraint extra bandwidth check: if rigidDiaphragm is active, link consecutive floor joints in chain!
  // Wait: linking consecutive floor joints (j_0 <-> j_1 <-> j_2 ...) in X and Z with high diaphragm slab in-plane axial links keeps the bandwidth small while enforcing uniform in-plane diaphragm stiffness!
  for (const fl of rawFloors) {
    if (!project.seismic.rigidDiaphragm) break;
    const jIds = fl.jointWeights.map((jw) => jointToNodeIdx.get(jw.joint.id)!).sort((a, b) => a - b);
    for (let k = 0; k < jIds.length - 1; k++) {
      const diff = (Math.abs(jIds[k + 1] - jIds[k]) + 1) * 6;
      if (diff > bw) bw = diff;
    }
  }

  const width = 2 * bw + 1;

  for (let iter = 0; iter < maxIter; iter++) {
    pDeltaIterations = iter + 1;
    const bandK = new Float64Array(nDof * width);
    const rhsList = primaryCases.map((cid) => new Float64Array(baseFVectors[cid]));

    // Assemble all 3D space frame elements
    for (let mIdx = 0; mIdx < geoms.length; mIdx++) {
      const g = geoms[mIdx];
      const kRaw = buildLocalStiffness12(g, iter > 0 ? memberAxialForPDelta[mIdx] : 0);

      // Condense member end releases for stiffness and each gravity load case
      const zeroFe = new Array(12).fill(0);
      const { kCond } = condenseMemberReleases(kRaw, zeroFe, g.member);
      const kGlob = transformMatrixToGlobal(kCond, g.T12);

      const n1 = jointToNodeIdx.get(g.jO.id)!;
      const n2 = jointToNodeIdx.get(g.jT.id)!;
      const dofMap = [
        n1 * 6 + 0, n1 * 6 + 1, n1 * 6 + 2, n1 * 6 + 3, n1 * 6 + 4, n1 * 6 + 5,
        n2 * 6 + 0, n2 * 6 + 1, n2 * 6 + 2, n2 * 6 + 3, n2 * 6 + 4, n2 * 6 + 5,
      ];

      for (let a = 0; a < 12; a++) {
        const ga = dofMap[a];
        const rowOff = ga * width + bw - ga;
        for (let b = 0; b < 12; b++) {
          const gb = dofMap[b];
          bandK[rowOff + gb] += kGlob[a][b];
        }
      }

      // Equivalent nodal loads (-T^T * feCond) for DL, LL, SIDL
      (['DL', 'LL', 'SIDL'] as const).forEach((gCase) => {
        const cIdx = primaryCases.indexOf(gCase);
        const { feCond } = condenseMemberReleases(kRaw, memberCaseData[mIdx].feRawLocal[gCase], g.member);
        const feGlob = transformVectorToGlobal(feCond, g.T12);
        for (let a = 0; a < 12; a++) {
          rhsList[cIdx][dofMap[a]] -= feGlob[a];
        }
      });
    }

    // In-plane RC Slab Diaphragm stiffness coupling across floor nodes when rigidDiaphragm is ON
    if (project.seismic.rigidDiaphragm) {
      const kDiaph = 5e7; // High in-plane RC slab membrane stiffness (N/mm)
      for (const fl of rawFloors) {
        const jNodes = fl.jointWeights.map((jw) => jointToNodeIdx.get(jw.joint.id)!).sort((a, b) => a - b);
        for (let k = 0; k < jNodes.length - 1; k++) {
          const u1x = jNodes[k] * 6 + 0, u2x = jNodes[k + 1] * 6 + 0;
          const u1z = jNodes[k] * 6 + 2, u2z = jNodes[k + 1] * 6 + 2;
          bandK[u1x * width + bw] += kDiaph;
          bandK[u2x * width + bw] += kDiaph;
          bandK[u1x * width + (u2x - u1x + bw)] -= kDiaph;
          bandK[u2x * width + (u1x - u2x + bw)] -= kDiaph;

          bandK[u1z * width + bw] += kDiaph;
          bandK[u2z * width + bw] += kDiaph;
          bandK[u1z * width + (u2z - u1z + bw)] -= kDiaph;
          bandK[u2z * width + (u1z - u2z + bw)] -= kDiaph;
        }
      }
    }

    // Apply Support Boundary Restraints accurately (Zeroing row & col, setting diag = 1, rhs = 0)
    for (let nIdx = 0; nIdx < nNodes; nIdx++) {
      const j = sortedJoints[nIdx];
      if (!j.isSupport) continue;
      for (let d = 0; d < 6; d++) {
        if (!j.restraints[d]) continue;
        const gd = nIdx * 6 + d;
        const jMin = Math.max(0, gd - bw);
        const jMax = Math.min(nDof - 1, gd + bw);
        for (let col = jMin; col <= jMax; col++) {
          bandK[gd * width + (col - gd + bw)] = 0;
          bandK[col * width + (gd - col + bw)] = 0;
        }
        bandK[gd * width + bw] = 1.0;
        for (let r = 0; r < rhsList.length; r++) {
          rhsList[r][gd] = 0;
        }
      }
    }

    // Solve all 7 load cases simultaneously!
    const solCols = solveBandedMultiRhs(nDof, bw, bandK, rhsList);
    primaryCases.forEach((cid, idx) => {
      solvedPrimaryDisplacements[cid] = solCols[idx];
    });

    // Measure top lateral displacement under EQX for P-Delta convergence & amplification tracking
    let maxTopX = 0;
    for (let nIdx = 0; nIdx < nNodes; nIdx++) {
      maxTopX = Math.max(maxTopX, Math.abs(solvedPrimaryDisplacements.EQX[nIdx * 6 + 0]));
    }
    if (iter === 0) firstIterTopDisp = maxTopX;
    finalIterTopDisp = maxTopX;

    if (!project.analysisConfig.pDeltaEnabled) break;

    // Update axial forces N (tension +, compression -) under 1.2*(DL + SIDL + LL) for P-Delta geometric stiffness
    let maxRelChange = 0;
    for (let mIdx = 0; mIdx < geoms.length; mIdx++) {
      const g = geoms[mIdx];
      const n1 = jointToNodeIdx.get(g.jO.id)!;
      const n2 = jointToNodeIdx.get(g.jT.id)!;
      const u12Glob = new Array(12).fill(0);
      for (let d = 0; d < 6; d++) {
        u12Glob[d] =
          1.2 *
          (solvedPrimaryDisplacements.DL[n1 * 6 + d] +
            solvedPrimaryDisplacements.SIDL[n1 * 6 + d] +
            solvedPrimaryDisplacements.LL[n1 * 6 + d]);
        u12Glob[6 + d] =
          1.2 *
          (solvedPrimaryDisplacements.DL[n2 * 6 + d] +
            solvedPrimaryDisplacements.SIDL[n2 * 6 + d] +
            solvedPrimaryDisplacements.LL[n2 * 6 + d]);
      }
      // Local axial extension delta_u = u_x2 - u_x1
      let ux1 = 0, ux2 = 0;
      for (let c = 0; c < 3; c++) {
        ux1 += g.R3[0][c] * u12Glob[c];
        ux2 += g.R3[0][c] * u12Glob[6 + c];
      }
      const axialTensionN = ((g.E * g.A) / g.L) * (ux2 - ux1);
      const prev = memberAxialForPDelta[mIdx];
      if (Math.abs(axialTensionN) > 100) {
        maxRelChange = Math.max(maxRelChange, Math.abs(axialTensionN - prev) / Math.abs(axialTensionN));
      }
      memberAxialForPDelta[mIdx] = axialTensionN;
    }

    if (iter > 0 && maxRelChange < project.analysisConfig.pDeltaTolerance) {
      break;
    }
  }

  // --------------------------------------------------------------------------
  // Recover Member End Forces, Support Reactions, Load Combinations & Envelopes
  // --------------------------------------------------------------------------
  const displacementsByCase: AnalysisResults['displacementsByCase'] = {};
  const reactionsByCase: AnalysisResults['reactionsByCase'] = {};
  const memberForcesByCase: AnalysisResults['memberForcesByCase'] = {};

  const computeCaseOutputs = (
    caseKey: string,
    uVec: Float64Array,
    factorMap: Partial<Record<LoadCaseId, number>>
  ) => {
    const dispMap: Record<number, [number, number, number, number, number, number]> = {};
    const reactMap: Record<number, [number, number, number, number, number, number]> = {};
    const memMap: Record<number, MemberEndForceResult> = {};

    for (let nIdx = 0; nIdx < nNodes; nIdx++) {
      const j = sortedJoints[nIdx];
      const off = nIdx * 6;
      dispMap[j.id] = [
        uVec[off + 0],
        uVec[off + 1],
        uVec[off + 2],
        uVec[off + 3],
        uVec[off + 4],
        uVec[off + 5],
      ];
      if (j.isSupport) {
        // Initialize reaction with minus direct applied nodal loads
        let rx = 0, ry = 0, rz = 0, mx = 0, my = 0, mz = 0;
        for (const cid of primaryCases) {
          const f = factorMap[cid] || 0;
          if (f === 0) continue;
          rx -= f * baseFVectors[cid][off + 0];
          ry -= f * baseFVectors[cid][off + 1];
          rz -= f * baseFVectors[cid][off + 2];
          mx -= f * baseFVectors[cid][off + 3];
          my -= f * baseFVectors[cid][off + 4];
          mz -= f * baseFVectors[cid][off + 5];
        }
        reactMap[j.id] = [rx, ry, rz, mx, my, mz];
      }
    }

    for (let mIdx = 0; mIdx < geoms.length; mIdx++) {
      const g = geoms[mIdx];
      const n1 = jointToNodeIdx.get(g.jO.id)!;
      const n2 = jointToNodeIdx.get(g.jT.id)!;
      const uGlob12 = [
        uVec[n1 * 6 + 0], uVec[n1 * 6 + 1], uVec[n1 * 6 + 2], uVec[n1 * 6 + 3], uVec[n1 * 6 + 4], uVec[n1 * 6 + 5],
        uVec[n2 * 6 + 0], uVec[n2 * 6 + 1], uVec[n2 * 6 + 2], uVec[n2 * 6 + 3], uVec[n2 * 6 + 4], uVec[n2 * 6 + 5],
      ];

      // uLocal = T12 * uGlob12
      const uLocal12 = new Array(12).fill(0);
      for (let r = 0; r < 12; r++) {
        let s = 0;
        for (let c = 0; c < 12; c++) s += g.T12[r][c] * uGlob12[c];
        uLocal12[r] = s;
      }

      // Superpose raw fixed-end forces and local span loads for this combination
      const feRawCombined = new Array(12).fill(0);
      const combinedSpanLoads: LocalResolvedMemberLoads = {
        wx: 0,
        wy: 0,
        wz: 0,
        trapLoads: [],
        pointLoads: [],
      };

      (['DL', 'LL', 'SIDL'] as const).forEach((gCase) => {
        const fac = factorMap[gCase] || 0;
        if (fac === 0) return;
        const feG = memberCaseData[mIdx].feRawLocal[gCase];
        for (let i = 0; i < 12; i++) feRawCombined[i] += fac * feG[i];
        const ld = memberCaseData[mIdx].loadsLocal[gCase];
        combinedSpanLoads.wx += fac * ld.wx;
        combinedSpanLoads.wy += fac * ld.wy;
        combinedSpanLoads.wz += fac * ld.wz;
        for (const tr of ld.trapLoads) {
          combinedSpanLoads.trapLoads.push({ ...tr, wPeak: tr.wPeak * fac });
        }
        for (const pt of ld.pointLoads) {
          combinedSpanLoads.pointLoads.push({
            fx: pt.fx * fac,
            fy: pt.fy * fac,
            fz: pt.fz * fac,
            a: pt.a,
          });
        }
      });

      const kRaw = buildLocalStiffness12(
        g,
        project.analysisConfig.pDeltaEnabled ? memberAxialForPDelta[mIdx] : 0
      );
      const { kCond, feCond, releasedIndices, retainedIndices, kRRInv, kRA } = condenseMemberReleases(
        kRaw,
        feRawCombined,
        g.member
      );

      // End forces in local coords (N and N-mm)
      const fLocalN = new Array(12).fill(0);
      for (let r = 0; r < 12; r++) {
        let s = feCond[r];
        for (let c = 0; c < 12; c++) s += kCond[r][c] * uLocal12[c];
        fLocalN[r] = s;
      }

      // Recover released internal rotations/displacements for exact deflection curve!
      const uLocalFull = [...uLocal12];
      if (releasedIndices.length > 0) {
        const rhsR = releasedIndices.map((rIdx, m) => {
          let s = feRawCombined[rIdx];
          retainedIndices.forEach((aIdx, col) => {
            s += kRA[m][col] * uLocal12[aIdx];
          });
          return -s;
        });
        releasedIndices.forEach((rIdx, row) => {
          let val = 0;
          for (let col = 0; col < releasedIndices.length; col++) {
            val += kRRInv[row][col] * rhsR[col];
          }
          uLocalFull[rIdx] = val;
        });
      }

      // Accumulate global member end forces into support reactions
      const fGlobN = transformVectorToGlobal(fLocalN, g.T12);
      if (reactMap[g.jO.id]) {
        for (let d = 0; d < 6; d++) reactMap[g.jO.id][d] += fGlobN[d];
      }
      if (reactMap[g.jT.id]) {
        for (let d = 0; d < 6; d++) reactMap[g.jT.id][d] += fGlobN[6 + d];
      }

      const stations = buildMemberStations(g, fLocalN, uLocalFull, combinedSpanLoads);
      memMap[g.member.id] = {
        memberId: g.member.id,
        originForces: [
          fLocalN[0] / 1000,
          fLocalN[1] / 1000,
          fLocalN[2] / 1000,
          fLocalN[3] / 1e6,
          fLocalN[4] / 1e6,
          fLocalN[5] / 1e6,
        ],
        terminalForces: [
          fLocalN[6] / 1000,
          fLocalN[7] / 1000,
          fLocalN[8] / 1000,
          fLocalN[9] / 1e6,
          fLocalN[10] / 1e6,
          fLocalN[11] / 1e6,
        ],
        stations,
      };
    }

    // Convert reaction units from N & N-mm to kN & kN-m
    for (const jId of Object.keys(reactMap)) {
      const r = reactMap[Number(jId)];
      reactMap[Number(jId)] = [r[0] / 1000, r[1] / 1000, r[2] / 1000, r[3] / 1e6, r[4] / 1e6, r[5] / 1e6];
    }

    displacementsByCase[caseKey] = dispMap;
    reactionsByCase[caseKey] = reactMap;
    memberForcesByCase[caseKey] = memMap;
  };

  // Compute outputs for each primary case
  for (const cid of primaryCases) {
    computeCaseOutputs(cid, solvedPrimaryDisplacements[cid], { [cid]: 1.0 });
  }

  // Compute outputs for each enabled Load Combination
  const activeCombos = project.analysisConfig.combinations.filter((c) => c.enabled);
  for (const combo of activeCombos) {
    const uCombo = new Float64Array(nDof);
    // Note: In our data model SIDL joins DL factor whenever DL is factored unless explicitly overridden
    const effectiveFactors: Partial<Record<LoadCaseId, number>> = { ...combo.factors };
    if (effectiveFactors.DL !== undefined && effectiveFactors.SIDL === undefined) {
      effectiveFactors.SIDL = effectiveFactors.DL;
    }
    for (const cid of primaryCases) {
      const fac = effectiveFactors[cid] || 0;
      if (fac === 0) continue;
      const src = solvedPrimaryDisplacements[cid];
      for (let i = 0; i < nDof; i++) uCombo[i] += fac * src[i];
    }
    computeCaseOutputs(combo.id, uCombo, effectiveFactors);
  }

  // --------------------------------------------------------------------------
  // Build Governing ULS & SLS Member Force Envelopes for RCC Design
  // --------------------------------------------------------------------------
  const ulsCombos = activeCombos.filter((c) => !c.isServiceability);
  const slsCombos = activeCombos.filter((c) => c.isServiceability);
  const designComboIds = ulsCombos.length > 0 ? ulsCombos.map((c) => c.id) : ['DL'];
  const deflComboIds = slsCombos.length > 0 ? slsCombos.map((c) => c.id) : ['DL'];

  const memberEnvelopes: AnalysisResults['memberEnvelopes'] = {};

  for (const m of project.members) {
    let maxComp = 0;
    let maxTens = 0;
    let maxVy = 0;
    let maxVz = 0;
    let maxTx = 0;
    let leftHog = 0, leftSag = 0;
    let midHog = 0, midSag = 0;
    let rightHog = 0, rightSag = 0;
    let maxMy = 0, maxMz = 0;
    let maxDefl = 0;
    let govCombo = designComboIds[0];
    let govPeakMetric = -1;

    for (const cid of designComboIds) {
      const mf = memberForcesByCase[cid]?.[m.id];
      if (!mf) continue;
      for (const st of mf.stations) {
        if (st.N > maxComp) maxComp = st.N;
        if (-st.N > maxTens) maxTens = -st.N;
        if (Math.abs(st.Vy) > maxVy) maxVy = Math.abs(st.Vy);
        if (Math.abs(st.Vz) > maxVz) maxVz = Math.abs(st.Vz);
        if (Math.abs(st.Tx) > maxTx) maxTx = Math.abs(st.Tx);
        if (Math.abs(st.My) > maxMy) maxMy = Math.abs(st.My);
        if (Math.abs(st.Mz) > maxMz) {
          maxMz = Math.abs(st.Mz);
        }

        const metric = Math.abs(st.N) + 5 * (Math.abs(st.Mz) + Math.abs(st.My));
        if (metric > govPeakMetric) {
          govPeakMetric = metric;
          govCombo = cid;
        }

        // Left zone [0 .. 0.25], Mid zone [0.25 .. 0.75], Right zone [0.75 .. 1.0]
        // Recall: Mz > 0 = Sagging (bottom tension); Mz < 0 = Hogging (top tension)
        if (st.xRatio <= 0.25) {
          if (st.Mz < 0) leftHog = Math.max(leftHog, -st.Mz);
          if (st.Mz > 0) leftSag = Math.max(leftSag, st.Mz);
        }
        if (st.xRatio >= 0.25 && st.xRatio <= 0.75) {
          if (st.Mz < 0) midHog = Math.max(midHog, -st.Mz);
          if (st.Mz > 0) midSag = Math.max(midSag, st.Mz);
        }
        if (st.xRatio >= 0.75) {
          if (st.Mz < 0) rightHog = Math.max(rightHog, -st.Mz);
          if (st.Mz > 0) rightSag = Math.max(rightSag, st.Mz);
        }
      }
    }

    for (const cid of deflComboIds) {
      const mf = memberForcesByCase[cid]?.[m.id];
      if (!mf) continue;
      for (const st of mf.stations) {
        maxDefl = Math.max(maxDefl, Math.hypot(st.dyMm, st.dzMm));
      }
    }

    memberEnvelopes[m.id] = {
      maxCompressionKn: maxComp,
      maxTensionKn: maxTens,
      maxShearVyKn: maxVy,
      maxShearVzKn: maxVz,
      maxTorsionKnM: maxTx,
      leftHoggingMzKnM: leftHog,
      leftSaggingMzKnM: leftSag,
      midHoggingMzKnM: midHog,
      midSaggingMzKnM: midSag,
      rightHoggingMzKnM: rightHog,
      rightSaggingMzKnM: rightSag,
      maxAbsMyKnM: maxMy,
      maxAbsMzKnM: maxMz,
      maxDeflectionMm: maxDefl,
      governingComboId: govCombo,
    };
  }

  // --------------------------------------------------------------------------
  // Floor Diaphragm Summaries: Storey Shear, Drift (< 0.004h), Torsional Irregularity, Soft Storey
  // --------------------------------------------------------------------------
  const floorSummaries: FloorDiaphragmSummary[] = rawFloors.map((fl, idx) => {
    let vx = 0, vz = 0;
    for (let k = idx; k < nFl; k++) {
      vx += finalQix[k] || 0;
      vz += finalQiz[k] || 0;
    }

    const eqxDisp = displacementsByCase.EQX || {};
    const eqzDisp = displacementsByCase.EQZ || {};

    const lvlDispX = fl.jointWeights.map((jw) => Math.abs(eqxDisp[jw.joint.id]?.[0] || 0));
    const lvlDispZ = fl.jointWeights.map((jw) => Math.abs(eqzDisp[jw.joint.id]?.[2] || 0));

    const maxDx = lvlDispX.length > 0 ? Math.max(...lvlDispX) : 0;
    const minDx = lvlDispX.length > 0 ? Math.max(Math.min(...lvlDispX), 1e-6) : 1e-6;
    const maxDz = lvlDispZ.length > 0 ? Math.max(...lvlDispZ) : 0;
    const minDz = lvlDispZ.length > 0 ? Math.max(Math.min(...lvlDispZ), 1e-6) : 1e-6;

    const prevDispX =
      idx === 0
        ? 0
        : Math.max(...rawFloors[idx - 1].jointWeights.map((jw) => Math.abs(eqxDisp[jw.joint.id]?.[0] || 0)), 0);
    const prevDispZ =
      idx === 0
        ? 0
        : Math.max(...rawFloors[idx - 1].jointWeights.map((jw) => Math.abs(eqzDisp[jw.joint.id]?.[2] || 0)), 0);

    const driftX = Math.abs(maxDx - prevDispX) / fl.storeyHeightMm;
    const driftZ = Math.abs(maxDz - prevDispZ) / fl.storeyHeightMm;
    // IS 1893:2016 Cl. 7.11.1: Storey drift limit = 0.004 * hs
    const driftSafe = driftX <= 0.004 && driftZ <= 0.004;
    if (!driftSafe && project.seismic.enabled) {
      codeWarnings.push(
        `IS 1893 Cl. 7.11.1 Drift Exceedance at Level ${fl.levelY} mm: max drift ratio = ${Math.max(driftX, driftZ).toFixed(5)} > 0.004.`
      );
    }

    const torsRatioX = maxDx > 0.01 ? maxDx / minDx : 1.0;
    const torsRatioZ = maxDz > 0.01 ? maxDz / minDz : 1.0;
    if ((torsRatioX > 1.5 || torsRatioZ > 1.5) && project.seismic.enabled) {
      codeWarnings.push(
        `IS 1893 Table 5 Torsional Irregularity at Level ${fl.levelY} mm: max/min floor edge displacement ratio = ${Math.max(torsRatioX, torsRatioZ).toFixed(2)} > 1.50.`
      );
    }

    // Soft storey check (IS 1893 Table 6: lateral stiffness Ki < 0.70 K_{i+1})
    const isSoftX = idx < nFl - 1 && fl.KxKnPerM < 0.70 * rawFloors[idx + 1].KxKnPerM;
    const isSoftZ = idx < nFl - 1 && fl.KzKnPerM < 0.70 * rawFloors[idx + 1].KzKnPerM;
    if ((isSoftX || isSoftZ) && project.seismic.enabled) {
      codeWarnings.push(
        `IS 1893 Table 6 Soft Storey Detected at Level ${fl.levelY} mm (Stiffness < 70% of storey above).`
      );
    }

    const ex = fl.cmX - fl.csX;
    const ez = fl.cmZ - fl.csZ;
    // IS 1893 Cl. 7.8.2: edi = 1.5 * esi + 0.05 * bi
    const edxMax = 1.5 * Math.abs(ex) + 0.05 * (maxX - minX);
    const edzMax = 1.5 * Math.abs(ez) + 0.05 * (maxZ - minZ);

    return {
      levelY: fl.levelY,
      heightFromBaseM: fl.hFromBaseM,
      seismicWeightWiKn: fl.WiKn,
      centerOfMassX: fl.cmX,
      centerOfMassZ: fl.cmZ,
      centerOfStiffnessX: fl.csX,
      centerOfStiffnessZ: fl.csZ,
      eccentricityExMm: ex,
      eccentricityEzMm: ez,
      designEccEdxMaxMm: edxMax,
      designEccEdzMaxMm: edzMax,
      massPolarInertiaKnM2: fl.IoKnM2,
      storeyStiffnessKxKnPerM: fl.KxKnPerM,
      storeyStiffnessKzKnPerM: fl.KzKnPerM,
      eqLateralForceQixKn: finalQix[idx] || 0,
      eqLateralForceQizKn: finalQiz[idx] || 0,
      storeyShearVxKn: vx,
      storeyShearVzKn: vz,
      windForceWxKn: windForcesX[idx] || 0,
      windForceWzKn: windForcesZ[idx] || 0,
      maxDispXMm: maxDx,
      maxDispZMm: maxDz,
      storeyDriftXRatio: driftX,
      storeyDriftZRatio: driftZ,
      driftSafe,
      torsionalIrregularityRatioX: torsRatioX,
      torsionalIrregularityRatioZ: torsRatioZ,
      isSoftStoreyX: isSoftX,
      isSoftStoreyZ: isSoftZ,
    };
  });

  const designVbX = finalQix.reduce((a, b) => a + b, 0);
  const designVbZ = finalQiz.reduce((a, b) => a + b, 0);

  return {
    timestamp: new Date().toISOString(),
    pDeltaIterations,
    pDeltaAmplificationFactor: firstIterTopDisp > 1e-6 ? finalIterTopDisp / firstIterTopDisp : 1.0,
    generatedSlabLoadsCount: autoGen.udLoads.length + autoGen.trapLoads.length,
    displacementsByCase,
    reactionsByCase,
    memberForcesByCase,
    memberEnvelopes,
    floorSummaries,
    seismicSummary: {
      zoneFactorZ: Z,
      fundamentalPeriodTaXSec: TaX,
      fundamentalPeriodTaZSec: TaZ,
      ahX,
      ahZ,
      totalSeismicWeightWKn: totalWKn,
      esmBaseShearVbXKn: esmVbX,
      esmBaseShearVbZKn: esmVbZ,
      rsaRawBaseShearXKn: rsaX.rawVb,
      rsaRawBaseShearZKn: rsaZ.rawVb,
      rsaScaleFactorX: rsaScaleX,
      rsaScaleFactorZ: rsaScaleZ,
      designBaseShearXKn: designVbX,
      designBaseShearZKn: designVbZ,
      modesX: rsaX.modes,
      modesZ: rsaZ.modes,
      codeWarnings,
    },
    windSummary: {
      totalWindBaseShearXKn: windForcesX.reduce((a, b) => a + b, 0),
      totalWindBaseShearZKn: windForcesZ.reduce((a, b) => a + b, 0),
      topDesignWindPressurePa: topWindPressurePa,
    },
  };
}
