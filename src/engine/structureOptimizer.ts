import {
  AnalysisResults,
  AppliedOptimizationStamp,
  BeamManualOverride,
  ColumnManualOverride,
  Member,
  SlabPanel,
  StructuralProject,
} from '../types/structural';
import { runFullStructuralAnalysis } from './femSolver';
import { BuildingDesignBundle, runCompleteBuildingDesign } from './foundations';
import { BoqSummary, generateBbsAndBoq } from './bbsBoqReport';
import {
  barAreaMm2,
  snapSlabToStandardThickness,
  STANDARD_BEAM_SIZES,
  STANDARD_CIRC_COL_DIAS,
  STANDARD_RECT_COL_SIZES,
} from './rccDesign';

export type OptimizationGoalMode = 'economy_min_cost' | 'balanced_grouped' | 'high_stiffness_drift';

export interface WholeStructureOptimizationOptions {
  mode: OptimizationGoalMode;
  enforcePracticalBeamGrouping: boolean;
  enforceColumnTelescoping: boolean;
  optimizeSlabThickness: boolean;
  resetSpanBasedTrialSizes: boolean;
  standardizeGroupReinforcement?: boolean; // Uniform standard TMT rebar schedule per grouped beam/column mark!
}

export interface StructureOptimizationReport {
  iterationsRun: number;
  convergedAllSafe: boolean;
  before: {
    concreteM3: number;
    steelKg: number;
    costInr: number;
    unsafeCount: number;
    maxDriftRatio: number;
  };
  after: {
    concreteM3: number;
    steelKg: number;
    costInr: number;
    unsafeCount: number;
    maxDriftRatio: number;
  };
  beamsResizedCount: number;
  columnsResizedCount: number;
  slabsResizedCount: number;
  groupedBeamSizesSummary: string[];
  groupedColumnSizesSummary: string[];
}

const BEAM_CATALOG = STANDARD_BEAM_SIZES;
const RECT_COL_CATALOG = STANDARD_RECT_COL_SIZES;
const CIRC_COL_CATALOG = STANDARD_CIRC_COL_DIAS;

function findNearestBeamCatalogIdx(b: number, D: number, seismicEnabled: boolean): number {
  const minB = seismicEnabled ? 200 : 150;
  const exactIdx = BEAM_CATALOG.findIndex((c) => c.b === b && c.D === D && c.b >= minB);
  if (exactIdx >= 0) return exactIdx;
  const targetZ = b * D * D;
  for (let i = 0; i < BEAM_CATALOG.length; i++) {
    const c = BEAM_CATALOG[i];
    if (c.b >= minB && c.D >= D && c.b * c.D * c.D >= targetZ) {
      return i;
    }
  }
  return BEAM_CATALOG.length - 1;
}

function findNearestRectColCatalogIdx(b: number, D: number, seismicEnabled: boolean): number {
  const minDim = seismicEnabled ? 300 : 230;
  const exactIdx = RECT_COL_CATALOG.findIndex((c) => c.b === b && c.D === D && c.b >= minDim);
  if (exactIdx >= 0) return exactIdx;
  const targetArea = b * D;
  for (let i = 0; i < RECT_COL_CATALOG.length; i++) {
    const c = RECT_COL_CATALOG[i];
    if (c.b >= minDim && c.b * c.D >= targetArea) {
      return i;
    }
  }
  return RECT_COL_CATALOG.length - 1;
}

function findNearestCircColCatalogIdx(dia: number, seismicEnabled: boolean): number {
  const minDia = seismicEnabled ? 300 : 230;
  for (let i = 0; i < CIRC_COL_CATALOG.length; i++) {
    if (CIRC_COL_CATALOG[i] >= Math.max(dia, minDia)) return i;
  }
  return CIRC_COL_CATALOG.length - 1;
}

function maxDriftOf(analysis: AnalysisResults): number {
  if (analysis.floorSummaries.length === 0) return 0;
  return Math.max(
    ...analysis.floorSummaries.map((f) => Math.max(f.storeyDriftXRatio, f.storeyDriftZRatio)),
    0
  );
}

/**
 * Enforces vertical column telescoping (lower storey column >= upper storey column along same X-Z stack)
 */
function enforceVerticalColumnTelescoping(
  members: Member[],
  jointMap: Map<number, { x: number; y: number; z: number }>
): Member[] {
  const stacks = new Map<string, Member[]>();
  for (const m of members) {
    if (m.category !== 'column' && m.category !== 'circular_column') continue;
    const j1 = jointMap.get(m.originJointId);
    const j2 = jointMap.get(m.terminalJointId);
    if (!j1 || !j2) continue;
    const key = `${Math.round(j1.x / 60)}_${Math.round(j1.z / 60)}_${m.category}`;
    if (!stacks.has(key)) stacks.set(key, []);
    stacks.get(key)!.push(m);
  }

  const sizePatch = new Map<number, { b: number; D: number }>();
  for (const stack of stacks.values()) {
    stack.sort((a, b) => {
      const ya = Math.max(jointMap.get(a.originJointId)!.y, jointMap.get(a.terminalJointId)!.y);
      const yb = Math.max(jointMap.get(b.originJointId)!.y, jointMap.get(b.terminalJointId)!.y);
      return yb - ya;
    });
    let reqB = 0;
    let reqD = 0;
    for (const col of stack) {
      reqB = Math.max(col.b, reqB);
      reqD = col.category === 'circular_column' ? reqB : Math.max(col.D, reqD);
      sizePatch.set(col.id, { b: reqB, D: reqD });
    }
  }

  return members.map((m) => {
    const p = sizePatch.get(m.id);
    return p ? { ...m, b: p.b, D: p.D } : m;
  });
}

/**
 * Practical floor-wise span bracket grouping so beams on the same floor with similar spans
 * share uniform standard site shuttering sizes (max 2-3 beam sizes per floor!)
 */
function enforcePracticalFloorBeamGrouping(
  members: Member[],
  jointMap: Map<number, { x: number; y: number; z: number }>
): Member[] {
  const groups = new Map<string, Member[]>();
  for (const m of members) {
    if (m.category !== 'beam') continue;
    const j1 = jointMap.get(m.originJointId);
    const j2 = jointMap.get(m.terminalJointId);
    if (!j1 || !j2) continue;
    const lvlBucket = Math.round((0.5 * (j1.y + j2.y)) / 200);
    const spanMm = Math.hypot(j2.x - j1.x, j2.z - j1.z);
    const spanBracket = spanMm < 3600 ? 'short' : spanMm <= 5200 ? 'med' : 'long';
    const key = `${lvlBucket}_${spanBracket}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }

  const patch = new Map<number, { b: number; D: number }>();
  for (const grp of groups.values()) {
    let maxB = 0;
    let maxD = 0;
    for (const bm of grp) {
      if (bm.b * bm.D * bm.D > maxB * maxD * maxD) {
        maxB = bm.b;
        maxD = bm.D;
      }
    }
    for (const bm of grp) {
      patch.set(bm.id, { b: maxB, D: maxD });
    }
  }

  return members.map((m) => {
    const p = patch.get(m.id);
    return p ? { ...m, b: p.b, D: p.D } : m;
  });
}

/**
 * Standardizes practical group reinforcement schedules across beams in the same
 * (floor, spanBracket, b, D, fck, fy) group and columns in the same (storey, category, b, D, fck, fy) group
 * so site bar-benders receive clean, uniform, standard TMT bar schedules!
 */
function applyPracticalGroupReinforcementStandardization(
  project: StructuralProject,
  analysis: AnalysisResults,
  designs: BuildingDesignBundle,
  jointMap: Map<number, { x: number; y: number; z: number }>
): StructuralProject {
  const beamDesMap = new Map(designs.beams.map((b) => [b.memberId, b]));
  const colDesMap = new Map(designs.columns.map((c) => [c.memberId, c]));

  const beamGroups = new Map<string, Member[]>();
  const colGroups = new Map<string, Member[]>();

  for (const m of project.members) {
    const j1 = jointMap.get(m.originJointId);
    const j2 = jointMap.get(m.terminalJointId);
    if (!j1 || !j2) continue;

    if (m.category === 'beam') {
      const lvlBucket = Math.round((0.5 * (j1.y + j2.y)) / 200);
      const spanMm = Math.hypot(j2.x - j1.x, j2.z - j1.z);
      const spanBracket = spanMm < 3600 ? 'short' : spanMm <= 5200 ? 'med' : 'long';
      const key = `${lvlBucket}_${spanBracket}_${m.b}_${m.D}_${m.fck}_${m.fy}`;
      if (!beamGroups.has(key)) beamGroups.set(key, []);
      beamGroups.get(key)!.push(m);
    } else if (m.category === 'column' || m.category === 'circular_column') {
      const lvlBucket = Math.round(Math.max(j1.y, j2.y) / 200);
      const key = `${lvlBucket}_${m.category}_${m.b}_${m.D}_${m.fck}_${m.fy}`;
      if (!colGroups.has(key)) colGroups.set(key, []);
      colGroups.get(key)!.push(m);
    }
  }

  const beamOverrides: Record<number, BeamManualOverride> = {};
  for (const grp of beamGroups.values()) {
    if (grp.length <= 1) continue;
    const bds = grp.map((m) => beamDesMap.get(m.id)).filter(Boolean);
    if (bds.length !== grp.length) continue;

    const ref = bds[0]!;
    const topDia = Math.max(...bds.map((d) => Math.max(d!.left.topDia, d!.mid.topDia, d!.right.topDia)));
    const botDia = Math.max(...bds.map((d) => Math.max(d!.left.botDia, d!.mid.botDia, d!.right.botDia)));

    const maxTopLAst = Math.max(...bds.map((d) => d!.left.topAstProvidedMm2));
    const maxTopMAst = Math.max(...bds.map((d) => d!.mid.topAstProvidedMm2));
    const maxTopRAst = Math.max(...bds.map((d) => d!.right.topAstProvidedMm2));

    const maxBotLAst = Math.max(...bds.map((d) => d!.left.botAstProvidedMm2));
    const maxBotMAst = Math.max(...bds.map((d) => d!.mid.botAstProvidedMm2));
    const maxBotRAst = Math.max(...bds.map((d) => d!.right.botAstProvidedMm2));

    // Check max horizontal bar count fits inside width b (max 2 layers)
    const innerW = Math.max(ref.b - 2 * 25 - 20, 60);
    const maxTopBarsAllowed = Math.min(8, 2 * Math.max(2, Math.floor((innerW + Math.max(topDia, 25)) / (topDia + Math.max(topDia, 25)))));
    const maxBotBarsAllowed = Math.min(8, 2 * Math.max(2, Math.floor((innerW + Math.max(botDia, 25)) / (botDia + Math.max(botDia, 25)))));

    const topLCount = Math.max(2, Math.ceil((maxTopLAst - 1) / barAreaMm2(topDia)));
    const topMCount = Math.max(2, Math.ceil((maxTopMAst - 1) / barAreaMm2(topDia)));
    const topRCount = Math.max(2, Math.ceil((maxTopRAst - 1) / barAreaMm2(topDia)));
    const botLCount = Math.max(2, Math.ceil((maxBotLAst - 1) / barAreaMm2(botDia)));
    const botMCount = Math.max(2, Math.ceil((maxBotMAst - 1) / barAreaMm2(botDia)));
    const botRCount = Math.max(2, Math.ceil((maxBotRAst - 1) / barAreaMm2(botDia)));

    if (
      Math.max(topLCount, topMCount, topRCount) > maxTopBarsAllowed ||
      Math.max(botLCount, botMCount, botRCount) > maxBotBarsAllowed
    ) {
      continue;
    }

    // Symmetrize Left & Right support top/bottom counts for clean site execution
    const symTopSupport = Math.max(topLCount, topRCount);
    const symBotSupport = Math.max(botLCount, botRCount);

    const ov: BeamManualOverride = {
      b: ref.b,
      D: ref.D,
      fck: ref.fck,
      fy: ref.fy,
      topLeftDia: topDia,
      topLeftCount: symTopSupport,
      botLeftDia: botDia,
      botLeftCount: symBotSupport,
      topMidDia: topDia,
      topMidCount: topMCount,
      botMidDia: botDia,
      botMidCount: botMCount,
      topRightDia: topDia,
      topRightCount: symTopSupport,
      botRightDia: botDia,
      botRightCount: symBotSupport,
      stirrupDia: Math.max(...bds.map((d) => d!.stirrupDia)),
      stirrupLegs: Math.max(...bds.map((d) => d!.stirrupLegs)),
      stirrupSpacingZoneMm: Math.min(...bds.map((d) => d!.stirrupSpacingZoneMm)),
      stirrupSpacingMidMm: Math.min(...bds.map((d) => d!.stirrupSpacingMidMm)),
    };

    for (const m of grp) {
      beamOverrides[m.id] = ov;
    }
  }

  const colOverrides: Record<number, ColumnManualOverride> = {};
  for (const grp of colGroups.values()) {
    if (grp.length <= 1) continue;
    const cds = grp.map((m) => colDesMap.get(m.id)).filter(Boolean);
    if (cds.length !== grp.length) continue;

    // Pick governing column steel schedule in this storey/size group
    let gov = cds[0]!;
    for (const c of cds) {
      if (c!.astProvidedMm2 > gov.astProvidedMm2) gov = c!;
    }
    const ov: ColumnManualOverride = {
      b: gov.b,
      D: gov.D,
      fck: gov.fck,
      fy: gov.fy,
      barDia: gov.barDia,
      barCount: gov.barCount,
      tieDia: Math.max(...cds.map((c) => c!.tieDia)),
      tieSpacingMm: Math.min(...cds.map((c) => c!.confiningSpacingSoMm)),
    };
    for (const m of grp) {
      colOverrides[m.id] = ov;
    }
  }

  const candidateProj: StructuralProject = {
    ...project,
    designOverrides: {
      beams: beamOverrides,
      columns: colOverrides,
      footings: {},
    },
  };

  // Verify every overridden member remains 100% safe (including SCWB joint capacity checks!)
  const verifyDes = runCompleteBuildingDesign(candidateProj, analysis);
  if (verifyDes.allElementsSafe) {
    return candidateProj;
  }

  // Fallback: drop any individual override that caused an SCWB or over-reinforcement exceedance
  const safeBeamOv = { ...beamOverrides };
  const safeColOv = { ...colOverrides };
  for (const b of verifyDes.beams) {
    if (!b.isSafe) delete safeBeamOv[b.memberId];
  }
  for (const c of verifyDes.columns) {
    if (!c.isSafe) {
      delete safeColOv[c.memberId];
      // If SCWB failed due to over-grouped beam steel framing into this column, relax those beams' overrides
      const colMem = project.members.find((m) => m.id === c.memberId);
      if (colMem) {
        for (const bm of project.members) {
          if (
            bm.category === 'beam' &&
            (bm.originJointId === colMem.terminalJointId || bm.terminalJointId === colMem.terminalJointId)
          ) {
            delete safeBeamOv[bm.id];
          }
        }
      }
    }
  }

  return {
    ...project,
    designOverrides: {
      beams: safeBeamOv,
      columns: safeColOv,
      footings: {},
    },
  };
}

/**
 * Multi-Pass Coupled 3D FEM + IS 456 / IS 13920 / IS 1893 Whole-Structure Auto-Sizer & Standard Steel Optimizer!
 */
export function optimizeWholeStructure(
  initialProject: StructuralProject,
  opts: WholeStructureOptimizationOptions = {
    mode: 'balanced_grouped',
    enforcePracticalBeamGrouping: true,
    enforceColumnTelescoping: true,
    optimizeSlabThickness: true,
    resetSpanBasedTrialSizes: true,
    standardizeGroupReinforcement: true,
  }
): {
  optimizedProject: StructuralProject;
  analysis: AnalysisResults;
  designs: BuildingDesignBundle;
  boq: BoqSummary;
  report: StructureOptimizationReport;
} {
  // 1. Measure Baseline ("Before") Metrics
  const baseAna = runFullStructuralAnalysis(initialProject);
  const baseDes = runCompleteBuildingDesign(initialProject, baseAna);
  const baseBoq = generateBbsAndBoq(initialProject, baseDes);

  const beforeStats = {
    concreteM3: baseBoq.totalConcreteM3,
    steelKg: baseBoq.totalSteelKg,
    costInr: baseBoq.totalEstimatedCostInr,
    unsafeCount: baseDes.unsafeCount,
    maxDriftRatio: maxDriftOf(baseAna),
  };

  const jointMap = new Map(initialProject.joints.map((j) => [j.id, j]));
  const seismicOn = initialProject.seismic.enabled;

  // Clear manual rebar overrides so the engine can freely decide fresh optimal steel for every new standard section size
  let working: StructuralProject = {
    ...initialProject,
    designOverrides: { beams: {}, columns: {}, footings: {} },
  };

  // 2. Pass 0 — Span & Tributary-Storey Smart Initial Sizing using 100% Standard Modular Dimensions!
  if (opts.resetSpanBasedTrialSizes) {
    const topY = Math.max(3000, ...working.joints.map((j) => j.y));
    working = {
      ...working,
      slabs: opts.optimizeSlabThickness
        ? working.slabs.map((s): SlabPanel => {
            if (s.type === 'cantilever') {
              const sp = s.cantileverSpanMm || s.lx;
              const optThk = snapSlabToStandardThickness(Math.max(150, Math.ceil(sp / 9.8)));
              return { ...s, thickness: optThk };
            }
            const ratio = s.ly / Math.max(s.lx, 1);
            const div = ratio > 2.0 || s.type === 'one_way' ? 27 : 32;
            const optThk = snapSlabToStandardThickness(Math.max(125, Math.ceil(s.lx / div)));
            return { ...s, thickness: optThk };
          })
        : working.slabs.map((s) => ({ ...s, thickness: snapSlabToStandardThickness(s.thickness) })),
      members: working.members.map((m) => {
        const j1 = jointMap.get(m.originJointId);
        const j2 = jointMap.get(m.terminalJointId);
        if (!j1 || !j2) return m;

        if (m.category === 'beam') {
          const spanMm = Math.hypot(j2.x - j1.x, j2.z - j1.z);
          const spanDiv =
            opts.mode === 'economy_min_cost' ? 13.2 :
            opts.mode === 'high_stiffness_drift' ? 10.5 : 12.0;
          const trialD = Math.max(300, Math.ceil((spanMm / spanDiv) / 75) * 75);
          const trialB = trialD >= 675 ? 300 : 230;
          const catIdx = findNearestBeamCatalogIdx(trialB, trialD, seismicOn);
          return { ...m, ...BEAM_CATALOG[catIdx] };
        }

        if (m.category === 'column') {
          const colMidY = 0.5 * (j1.y + j2.y);
          const storeysAbove = Math.max(1, Math.round((topY - colMidY) / 3000));
          const baseIdx = Math.min(
            RECT_COL_CATALOG.length - 1,
            (seismicOn ? 1 : 0) + Math.floor(storeysAbove / 2)
          );
          const pick =
            RECT_COL_CATALOG[
              opts.mode === 'high_stiffness_drift'
                ? Math.min(RECT_COL_CATALOG.length - 1, baseIdx + 1)
                : baseIdx
            ];
          return { ...m, b: pick.b, D: pick.D };
        }

        if (m.category === 'circular_column') {
          const colMidY = 0.5 * (j1.y + j2.y);
          const storeysAbove = Math.max(1, Math.round((topY - colMidY) / 3000));
          const cIdx = Math.min(CIRC_COL_CATALOG.length - 1, 1 + Math.floor(storeysAbove / 2));
          const dia = CIRC_COL_CATALOG[cIdx];
          return { ...m, b: dia, D: dia };
        }

        return m;
      }),
    };

    if (opts.enforceColumnTelescoping) {
      working = {
        ...working,
        members: enforceVerticalColumnTelescoping(working.members, jointMap),
      };
    }
  } else {
    // Even if keeping user's starting sizes, snap any non-standard sizes (e.g. 135mm slab, 380mm col) to nearest standard site module!
    working = {
      ...working,
      slabs: working.slabs.map((s) => ({ ...s, thickness: snapSlabToStandardThickness(s.thickness) })),
      members: working.members.map((m) => {
        if (m.category === 'beam') {
          return { ...m, ...BEAM_CATALOG[findNearestBeamCatalogIdx(m.b, m.D, seismicOn)] };
        }
        if (m.category === 'column') {
          return { ...m, ...RECT_COL_CATALOG[findNearestRectColCatalogIdx(m.b, m.D, seismicOn)] };
        }
        if (m.category === 'circular_column') {
          const dia = CIRC_COL_CATALOG[findNearestCircColCatalogIdx(m.b, seismicOn)];
          return { ...m, b: dia, D: dia };
        }
        return m;
      }),
    };
  }

  // 3. Coupled Iterative FEM + IS 456 / IS 13920 / Drift Optimization Loop (up to 5 iterations)
  const driftLimit = opts.mode === 'high_stiffness_drift' ? 0.0028 : 0.0039;
  const maxBeamPtTarget = opts.mode === 'economy_min_cost' ? 1.85 : 1.55;
  const minBeamUrForDownsize = opts.mode === 'high_stiffness_drift' ? 0.30 : 0.48;
  const maxColPtTarget = opts.mode === 'economy_min_cost' ? 2.75 : 2.35;
  const minColUrForDownsize = opts.mode === 'high_stiffness_drift' ? 0.28 : 0.44;

  let iterAna = baseAna;
  let iterDes = baseDes;
  let iterationsRun = 0;

  for (let pass = 1; pass <= 5; pass++) {
    iterationsRun = pass;
    iterAna = runFullStructuralAnalysis(working);
    iterDes = runCompleteBuildingDesign(working, iterAna);

    const beamDesMap = new Map(iterDes.beams.map((b) => [b.memberId, b]));
    const colDesMap = new Map(iterDes.columns.map((c) => [c.memberId, c]));
    const slabDesMap = new Map(iterDes.slabs.map((s) => [s.slabId, s]));

    const driftFailingLevels = new Set<number>(
      iterAna.floorSummaries
        .filter((f) => Math.max(f.storeyDriftXRatio, f.storeyDriftZRatio) > driftLimit)
        .map((f) => f.levelY)
    );

    let anyChanged = false;
    const allowDownsize = pass <= 2;

    let nextMembers = working.members.map((m) => {
      if (m.category === 'beam') {
        const bd = beamDesMap.get(m.id);
        if (!bd) return m;
        const curIdx = findNearestBeamCatalogIdx(m.b, m.D, seismicOn);
        const maxAst = Math.max(bd.left.topAstProvidedMm2, bd.mid.botAstProvidedMm2, bd.right.topAstProvidedMm2);
        const ptPct = (100 * maxAst) / Math.max(bd.b * bd.dEff, 1);
        const maxUr = Math.max(bd.left.utilizationRatio, bd.mid.utilizationRatio, bd.right.utilizationRatio);

        if (
          !bd.isSafe ||
          bd.b > m.b ||
          bd.D > m.D ||
          ptPct > maxBeamPtTarget ||
          bd.tauVMpa > 0.85 * bd.tauCMaxMpa
        ) {
          const targetIdx = Math.min(
            BEAM_CATALOG.length - 1,
            Math.max(curIdx + 1, findNearestBeamCatalogIdx(bd.b, bd.D, seismicOn))
          );
          const pick = BEAM_CATALOG[targetIdx];
          if (pick.b !== m.b || pick.D !== m.D) {
            anyChanged = true;
            return { ...m, b: pick.b, D: pick.D };
          }
        } else if (
          allowDownsize &&
          curIdx > 0 &&
          bd.isSafe &&
          maxUr < minBeamUrForDownsize &&
          ptPct < 0.58 &&
          bd.tauVMpa < 0.42 * bd.tauCMaxMpa &&
          bd.actualSpanToDepth < 0.72 * bd.allowableSpanToDepth
        ) {
          const smaller = BEAM_CATALOG[curIdx - 1];
          anyChanged = true;
          return { ...m, b: smaller.b, D: smaller.D };
        }
        return m;
      }

      if (m.category === 'column') {
        const cd = colDesMap.get(m.id);
        if (!cd) return m;
        const curIdx = findNearestRectColCatalogIdx(m.b, m.D, seismicOn);
        const inDriftStorey = Array.from(driftFailingLevels).some((ly) => Math.abs(ly - cd.levelY) <= 50);

        if (
          !cd.isSafe ||
          cd.b > m.b ||
          cd.D > m.D ||
          inDriftStorey ||
          cd.breslerUtilization > 0.92 ||
          cd.ptPercent > maxColPtTarget
        ) {
          const targetIdx = Math.min(
            RECT_COL_CATALOG.length - 1,
            Math.max(curIdx + 1, findNearestRectColCatalogIdx(cd.b, cd.D, seismicOn))
          );
          const pick = RECT_COL_CATALOG[targetIdx];
          if (pick.b !== m.b || pick.D !== m.D) {
            anyChanged = true;
            return { ...m, b: pick.b, D: pick.D };
          }
        } else if (
          allowDownsize &&
          curIdx > (seismicOn ? 1 : 0) &&
          cd.isSafe &&
          cd.breslerUtilization < minColUrForDownsize &&
          cd.ptPercent <= 1.05 &&
          (!cd.scwbApplicable || cd.strongColumnWeakBeamRatio > 2.0)
        ) {
          const smaller = RECT_COL_CATALOG[curIdx - 1];
          anyChanged = true;
          return { ...m, b: smaller.b, D: smaller.D };
        }
        return m;
      }

      if (m.category === 'circular_column') {
        const cd = colDesMap.get(m.id);
        if (!cd) return m;
        const curIdx = findNearestCircColCatalogIdx(m.b, seismicOn);
        const inDriftStorey = Array.from(driftFailingLevels).some((ly) => Math.abs(ly - cd.levelY) <= 50);

        if (!cd.isSafe || cd.b > m.b || inDriftStorey || cd.breslerUtilization > 0.92 || cd.ptPercent > maxColPtTarget) {
          const targetIdx = Math.min(
            CIRC_COL_CATALOG.length - 1,
            Math.max(curIdx + 1, findNearestCircColCatalogIdx(cd.b, seismicOn))
          );
          const dia = CIRC_COL_CATALOG[targetIdx];
          if (dia !== m.b) {
            anyChanged = true;
            return { ...m, b: dia, D: dia };
          }
        } else if (
          allowDownsize &&
          curIdx > 0 &&
          cd.isSafe &&
          cd.breslerUtilization < minColUrForDownsize &&
          cd.ptPercent <= 1.05
        ) {
          const dia = CIRC_COL_CATALOG[Math.max(0, curIdx - 1)];
          if (dia !== m.b) {
            anyChanged = true;
            return { ...m, b: dia, D: dia };
          }
        }
        return m;
      }

      return m;
    });

    if (opts.enforcePracticalBeamGrouping) {
      nextMembers = enforcePracticalFloorBeamGrouping(nextMembers, jointMap);
    }
    if (opts.enforceColumnTelescoping) {
      nextMembers = enforceVerticalColumnTelescoping(nextMembers, jointMap);
    }

    const nextSlabs = working.slabs.map((s) => {
      const sd = slabDesMap.get(s.id);
      if (sd && !sd.isSafe) {
        anyChanged = true;
        return { ...s, thickness: snapSlabToStandardThickness(s.thickness + 25) };
      }
      return s;
    });

    working = { ...working, members: nextMembers, slabs: nextSlabs };

    if (!anyChanged && iterDes.allElementsSafe && driftFailingLevels.size === 0) {
      break;
    }
  }

  // 4. Final Monotonic Safety Polish Loop (using standard catalog steps!)
  let finalAna = runFullStructuralAnalysis(working);
  let finalDes = runCompleteBuildingDesign(working, finalAna);

  for (let polish = 0; polish < 4 && !finalDes.allElementsSafe; polish++) {
    const bmMap = new Map(finalDes.beams.map((b) => [b.memberId, b]));
    const clMap = new Map(finalDes.columns.map((c) => [c.memberId, c]));
    const swMap = new Map(finalDes.shearWalls.map((w) => [w.memberId, w]));
    const slMap = new Map(finalDes.slabs.map((s) => [s.slabId, s]));

    let polishedMembers = working.members.map((m) => {
      if (m.category === 'beam') {
        const bd = bmMap.get(m.id);
        if (!bd) return m;
        if (!bd.isSafe || bd.b > m.b || bd.D > m.D) {
          const curIdx = findNearestBeamCatalogIdx(m.b, m.D, seismicOn);
          const nextIdx = Math.min(
            BEAM_CATALOG.length - 1,
            Math.max(curIdx + 1, findNearestBeamCatalogIdx(bd.b, bd.D, seismicOn))
          );
          return { ...m, ...BEAM_CATALOG[nextIdx] };
        }
        return m;
      }
      if (m.category === 'column') {
        const cd = clMap.get(m.id);
        if (!cd) return m;
        if (!cd.isSafe || cd.b > m.b || cd.D > m.D) {
          const curIdx = findNearestRectColCatalogIdx(m.b, m.D, seismicOn);
          const nextIdx = Math.min(
            RECT_COL_CATALOG.length - 1,
            Math.max(curIdx + 1, findNearestRectColCatalogIdx(cd.b, cd.D, seismicOn))
          );
          return { ...m, ...RECT_COL_CATALOG[nextIdx] };
        }
        return m;
      }
      if (m.category === 'circular_column') {
        const cd = clMap.get(m.id);
        if (!cd) return m;
        if (!cd.isSafe || cd.b > m.b) {
          const curIdx = findNearestCircColCatalogIdx(m.b, seismicOn);
          const dia = CIRC_COL_CATALOG[Math.min(CIRC_COL_CATALOG.length - 1, curIdx + 1)];
          return { ...m, b: dia, D: dia };
        }
        return m;
      }
      if (m.category === 'shear_wall') {
        const wd = swMap.get(m.id);
        if (wd && !wd.isSafe) {
          return { ...m, b: Math.ceil((m.b + 50) / 25) * 25, D: Math.ceil((m.D + 150) / 150) * 150 };
        }
        return m;
      }
      return m;
    });

    if (opts.enforcePracticalBeamGrouping) {
      polishedMembers = enforcePracticalFloorBeamGrouping(polishedMembers, jointMap);
    }
    if (opts.enforceColumnTelescoping) {
      polishedMembers = enforceVerticalColumnTelescoping(polishedMembers, jointMap);
    }

    const polishedSlabs = working.slabs.map((s) => {
      const sd = slMap.get(s.id);
      return sd && !sd.isSafe ? { ...s, thickness: snapSlabToStandardThickness(s.thickness + 25) } : s;
    });

    working = { ...working, members: polishedMembers, slabs: polishedSlabs };
    finalAna = runFullStructuralAnalysis(working);
    finalDes = runCompleteBuildingDesign(working, finalAna);
  }

  // 5. Optional Group-Standardized Practical Reinforcement Schedule (Uniform TMT Bars per Group!)
  if (opts.standardizeGroupReinforcement !== false) {
    working = applyPracticalGroupReinforcementStandardization(working, finalAna, finalDes, jointMap);
    finalDes = runCompleteBuildingDesign(working, finalAna);
  }

  const finalBoq = generateBbsAndBoq(working, finalDes);

  // Count changed elements & unique grouped sizes
  const initMemMap = new Map(initialProject.members.map((m) => [m.id, m]));
  const initSlabMap = new Map(initialProject.slabs.map((s) => [s.id, s]));
  let beamsResizedCount = 0;
  let columnsResizedCount = 0;
  let slabsResizedCount = 0;

  const beamSizeCounts = new Map<string, number>();
  const colSizeCounts = new Map<string, number>();

  for (const m of working.members) {
    const orig = initMemMap.get(m.id);
    if (m.category === 'beam') {
      if (orig && (orig.b !== m.b || orig.D !== m.D)) beamsResizedCount++;
      const k = `${m.b}×${m.D} mm`;
      beamSizeCounts.set(k, (beamSizeCounts.get(k) || 0) + 1);
    } else {
      if (orig && (orig.b !== m.b || orig.D !== m.D)) columnsResizedCount++;
      const k = m.category === 'circular_column' ? `Ø${m.b} mm` : `${m.b}×${m.D} mm`;
      colSizeCounts.set(k, (colSizeCounts.get(k) || 0) + 1);
    }
  }
  for (const s of working.slabs) {
    const orig = initSlabMap.get(s.id);
    if (orig && orig.thickness !== s.thickness) slabsResizedCount++;
  }

  const groupedBeamSizesSummary = Array.from(beamSizeCounts.entries()).map(([sz, cnt]) => `${sz} (${cnt} beams)`);
  const groupedColumnSizesSummary = Array.from(colSizeCounts.entries()).map(([sz, cnt]) => `${sz} (${cnt} cols/walls)`);

  const report: StructureOptimizationReport = {
    iterationsRun,
    convergedAllSafe: finalDes.allElementsSafe,
    before: beforeStats,
    after: {
      concreteM3: finalBoq.totalConcreteM3,
      steelKg: finalBoq.totalSteelKg,
      costInr: finalBoq.totalEstimatedCostInr,
      unsafeCount: finalDes.unsafeCount,
      maxDriftRatio: maxDriftOf(finalAna),
    },
    beamsResizedCount,
    columnsResizedCount,
    slabsResizedCount,
    groupedBeamSizesSummary,
    groupedColumnSizesSummary,
  };

  const strategyLabel =
    opts.mode === 'economy_min_cost'
      ? 'Maximum Economy (Min Concrete + Steel BOQ Cost)'
      : opts.mode === 'high_stiffness_drift'
      ? 'High Lateral Stiffness & Strict Seismic Drift Control'
      : 'Balanced Economy + Standard Site Shuttering & Rebar Grouping';

  const stamp: AppliedOptimizationStamp = {
    appliedAtDisplay: new Date().toLocaleString('en-IN'),
    strategyLabel,
    iterationsRun,
    beamsResizedCount,
    columnsResizedCount,
    slabsResizedCount,
    before: report.before,
    after: report.after,
    groupedBeamSchedule: groupedBeamSizesSummary,
    groupedColumnSchedule: groupedColumnSizesSummary,
  };

  working = { ...working, optimizationStamp: stamp };

  return {
    optimizedProject: working,
    analysis: finalAna,
    designs: finalDes,
    boq: finalBoq,
    report,
  };
}
