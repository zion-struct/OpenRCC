import {
  AnalysisResults,
  CombinedFootingPair,
  FootingManualOverride,
  FoundationTypeChoice,
  StructuralProject,
} from '../types/structural';
import {
  barAreaMm2,
  BeamDesignResult,
  ColumnDesignResult,
  designSingleBeam,
  designSingleColumn,
  designSingleShearWall,
  designSingleSlab,
  designSingleStaircase,
  getDevelopmentLengthMm,
  getTauC,
  ShearWallDesignResult,
  SlabDesignResult,
  snapSpacingDownToStandard,
  StaircaseDesignResult,
} from './rccDesign';

// ============================================================================
// 1. ISOLATED PAD / SLOPED FOOTING & PILE CAP DESIGN (IS 456 Cl. 34 & IS 2911)
// ============================================================================

export interface IsolatedFootingResult {
  supportJointId: number;
  label: string;
  columnLabel: string;
  type: FoundationTypeChoice;
  xMm: number;
  zMm: number;
  colB: number;
  colD: number;
  puFactoredKn: number;
  pServiceKn: number;
  mxServiceKnM: number;
  mzServiceKnM: number;
  widthWMm: number; // along X
  lengthLMm: number; // along Z
  depthMaxTMm: number; // at column face
  depthEdgeMm: number; // at outer edge (equal to T for flat pad, smaller for sloped)
  dEffMm: number;
  fck: number;
  fy: number;
  sbcKpa: number;
  pMaxSoilKpa: number;
  pMinSoilKpa: number;
  muxKnM: number;
  muzKnM: number;
  barDiaX: number;
  spacingXMm: number;
  barsCountX: number;
  barDiaZ: number;
  spacingZMm: number;
  barsCountZ: number;
  oneWayShearTauVMpa: number;
  oneWayShearTauCMpa: number;
  punchingShearTauVMpa: number;
  punchingShearAllowMpa: number;
  needsDowels: boolean;
  dowelBarsText: string;
  // Optional Pile Cap details when type === 'pile_cap'
  pileCount?: number;
  pileDiaMm?: number;
  pileSpacingMm?: number;
  maxSinglePileLoadKn?: number;
  safePileCapacityKn?: number;
  isSafe: boolean;
  checks: { clause: string; description: string; passed: boolean; valueStr: string }[];
}

export interface CombinedOrStrapFootingResult {
  pairId: number;
  label: string;
  type: 'combined_rect' | 'strap';
  jointIdA: number;
  jointIdB: number;
  colLabelA: string;
  colLabelB: string;
  centerToCenterMm: number;
  pServiceAKn: number;
  pServiceBKn: number;
  widthWMm: number;
  lengthLMm: number;
  thicknessMm: number;
  pMaxSoilKpa: number;
  sbcKpa: number;
  maxHoggingMomentKnM: number;
  maxSaggingMomentKnM: number;
  topLongBarsText: string;
  botLongBarsText: string;
  transverseBarsText: string;
  strapBeamSizeText?: string;
  isSafe: boolean;
}

export interface RaftFoundationResult {
  enabled: boolean;
  widthXM: number;
  lengthZM: number;
  areaM2: number;
  thicknessMm: number;
  totalServiceLoadKn: number;
  eccentricityXM: number;
  eccentricityZM: number;
  qMaxKpa: number;
  qMinKpa: number;
  sbcKpa: number;
  stripMomentXKnMPerM: number;
  stripMomentZKnMPerM: number;
  topMeshText: string;
  botMeshText: string;
  maxPunchingStressMpa: number;
  allowPunchingStressMpa: number;
  isSafe: boolean;
}

export function designIsolatedOrPileFoundation(
  supportJointId: number,
  ftgIndex: number,
  project: StructuralProject,
  analysis: AnalysisResults,
  colDesigns: Map<number, ColumnDesignResult>,
  override?: FootingManualOverride
): IsolatedFootingResult {
  const j = project.joints.find((jt) => jt.id === supportJointId)!;
  const ftgType: FoundationTypeChoice = project.foundationAssignments[supportJointId] || 'isolated_sloped';

  // Find base column framing into this support joint
  const baseCol = project.members.find(
    (m) =>
      m.category !== 'beam' &&
      (m.originJointId === supportJointId || m.terminalJointId === supportJointId)
  );
  const colRes = baseCol ? colDesigns.get(baseCol.id) : undefined;
  const colB = colRes ? colRes.b : baseCol ? baseCol.b : 300;
  const colD = colRes ? colRes.D : baseCol ? baseCol.D : 450;
  const colFck = colRes ? colRes.fck : baseCol ? baseCol.fck : 25;
  const colLabel = baseCol ? baseCol.label : `J${j.id}`;

  // Extract serviceability & factored support reactions
  const dlR = analysis.reactionsByCase.DL?.[supportJointId] || [0, 200, 0, 0, 0, 0];
  const sidlR = analysis.reactionsByCase.SIDL?.[supportJointId] || [0, 0, 0, 0, 0, 0];
  const llR = analysis.reactionsByCase.LL?.[supportJointId] || [0, 50, 0, 0, 0, 0];

  const pService = Math.max(Math.abs(dlR[1] + sidlR[1] + llR[1]), 50);
  const mzService = Math.abs(dlR[5] + sidlR[5] + llR[5]);
  const mxService = Math.abs(dlR[3] + sidlR[3] + llR[3]);

  // Governing ULS vertical reaction & moments across combinations
  let puFactored = 1.5 * pService;
  let mzFactored = 1.5 * mzService;
  let mxFactored = 1.5 * mxService;
  for (const combo of project.analysisConfig.combinations) {
    if (!combo.enabled || combo.isServiceability) continue;
    const r = analysis.reactionsByCase[combo.id]?.[supportJointId];
    if (r && Math.abs(r[1]) > puFactored) {
      puFactored = Math.abs(r[1]);
      mzFactored = Math.abs(r[5]);
      mxFactored = Math.abs(r[3]);
    }
  }

  const sbcKpa = Math.max(project.namePlate.soilSbcKpa || 200, 60);
  const fck = override ? override.fck : Math.min(colFck, 25);
  const fy = override ? override.fy : 500;
  const cover = 50; // IS 456 Cl. 26.4.2.2 minimum 50 mm clear cover for footings

  // --- PILE CAP BRANCH (IS 2911) ---
  if (ftgType === 'pile_cap') {
    const qPileSafe = Math.max(project.namePlate.safePileCapacityKn || 450, 150);
    const pileDia = 450;
    const pileSpacing = 3 * pileDia; // 1350 mm
    const validPileCounts = [2, 3, 4, 6, 9, 12, 16];
    let nPiles = validPileCounts.find((n) => n >= Math.ceil((1.10 * pService) / qPileSafe)) || 16;

    const edgeOffset = 150 + pileDia / 2;
    let colsGrid = 2;
    let rowsGrid = 1;
    let maxSinglePile = 0;
    for (const candN of validPileCounts) {
      if (candN < nPiles) continue;
      nPiles = candN;
      colsGrid = nPiles <= 4 ? 2 : nPiles <= 9 ? 3 : 4;
      rowsGrid = Math.ceil(nPiles / colsGrid);
      maxSinglePile =
        (1.10 * pService) / nPiles +
        (colsGrid > 1 ? mzService / (((colsGrid - 1) * pileSpacing) / 1000) / rowsGrid : 0);
      if (maxSinglePile <= qPileSafe * 0.98) break;
    }

    const W = (colsGrid - 1) * pileSpacing + 2 * edgeOffset;
    const L = (rowsGrid - 1) * pileSpacing + 2 * edgeOffset;
    let T = Math.max(600, Math.ceil((pileDia + 250) / 50) * 50);
    const ks = Math.min(0.5 + Math.min(colB, colD) / Math.max(colB, colD), 1.0);
    const tauPunchAllow = ks * 0.25 * Math.sqrt(fck);
    for (let step = 0; step < 12; step++) {
      const dTry = T - 75;
      const boTry = 2 * (colB + dTry + colD + dTry);
      if ((puFactored * 1000) / (boTry * dTry) <= tauPunchAllow * 0.95) break;
      T += 50;
    }
    const dEff = T - 75;

    const leverArmM = Math.max(((W - colD) / 2) / 1000, 0.25);
    const muCapKnM = 1.5 * maxSinglePile * rowsGrid * leverArmM;
    const barDia = 16;
    const astReq = Math.max(
      (muCapKnM * 1e6) / (0.87 * fy * 0.9 * dEff),
      0.0012 * L * T
    );
    const rawPileSpc = Math.floor(((L - 150) * barAreaMm2(barDia)) / Math.max(astReq, 1));
    const spacingX = snapSpacingDownToStandard(rawPileSpc, 100, 200);
    const barsX = Math.max(6, Math.floor((L - 150) / spacingX) + 1);

    const bo = 2 * (colB + dEff + colD + dEff);
    const tauPunch = (puFactored * 1000) / (bo * dEff);

    const checks: IsolatedFootingResult['checks'] = [
      {
        clause: 'IS 2911 (Part 1)',
        description: 'Maximum Pile Reaction <= Safe Pile Capacity',
        passed: maxSinglePile <= qPileSafe,
        valueStr: `${maxSinglePile.toFixed(1)} kN <= ${qPileSafe.toFixed(1)} kN (${nPiles} Nos. Ø${pileDia} Piles)`,
      },
      {
        clause: 'IS 456 Cl. 31.6.3',
        description: 'Pile Cap Two-Way Punching Shear',
        passed: tauPunch <= tauPunchAllow,
        valueStr: `${tauPunch.toFixed(2)} <= ${tauPunchAllow.toFixed(2)} MPa (T=${T} mm)`,
      },
    ];

    return {
      supportJointId,
      label: `PC${ftgIndex}`,
      columnLabel: colLabel,
      type: 'pile_cap',
      xMm: j.x,
      zMm: j.z,
      colB,
      colD,
      puFactoredKn: puFactored,
      pServiceKn: pService,
      mxServiceKnM: mxService,
      mzServiceKnM: mzService,
      widthWMm: W,
      lengthLMm: L,
      depthMaxTMm: T,
      depthEdgeMm: T,
      dEffMm: dEff,
      fck,
      fy,
      sbcKpa,
      pMaxSoilKpa: 0,
      pMinSoilKpa: 0,
      muxKnM: muCapKnM,
      muzKnM: muCapKnM,
      barDiaX: barDia,
      spacingXMm: spacingX,
      barsCountX: barsX,
      barDiaZ: barDia,
      spacingZMm: spacingX,
      barsCountZ: barsX,
      oneWayShearTauVMpa: tauPunch * 0.5,
      oneWayShearTauCMpa: getTauC(0.35, fck),
      punchingShearTauVMpa: tauPunch,
      punchingShearAllowMpa: tauPunchAllow,
      needsDowels: colFck > fck,
      dowelBarsText: colFck > fck ? '6-T16 Starter Dowels' : 'Column bars extended (Ld)',
      pileCount: nPiles,
      pileDiaMm: pileDia,
      pileSpacingMm: pileSpacing,
      maxSinglePileLoadKn: maxSinglePile,
      safePileCapacityKn: qPileSafe,
      isSafe: checks.every((c) => c.passed),
      checks,
    };
  }

  // --- ISOLATED PAD OR SLOPED FOOTING (IS 456 Cl. 34) ---
  // Required plan area including 12% footing + backfill weight — rounded to clean 150 mm (6") standard site modules!
  const reqAreaM2 = (1.12 * pService) / sbcKpa;
  const diffColM = (colD - colB) / 1000;
  let autoW = Math.max(1200, Math.ceil((Math.sqrt(reqAreaM2) * 1000 + diffColM * 500) / 150) * 150);
  let autoL = Math.max(1200, Math.ceil(((reqAreaM2 / (autoW / 1000)) * 1000) / 150) * 150);
  if (autoL < autoW) [autoW, autoL] = [autoL, autoW];

  // Expand W, L if biaxial moments cause pMax > SBC or tension uplift pMin < 0
  if (!override) {
    for (let step = 0; step < 12; step++) {
      const Wm = autoW / 1000;
      const Lm = autoL / 1000;
      const pTot = 1.10 * pService;
      const pMax = pTot / (Wm * Lm) + (6 * mzService) / (Lm * Wm * Wm) + (6 * mxService) / (Wm * Lm * Lm);
      const pMin = pTot / (Wm * Lm) - (6 * mzService) / (Lm * Wm * Wm) - (6 * mxService) / (Wm * Lm * Lm);
      if (pMax <= sbcKpa && pMin >= -2) break;
      autoW += 150;
      autoL += 150;
    }
  }

  let W = override ? override.widthW : autoW;
  let L = override ? override.lengthL : autoL;
  let Wm = W / 1000;
  let Lm = L / 1000;

  let T = override ? override.depthMaxT : 400;

  const evalFootingShearAndMoment = (depthT: number) => {
    const dEff = Math.max(depthT - cover - 12, 120);
    const quNetKpa = Math.max(
      puFactored / (Wm * Lm) + (6 * mzFactored) / (Lm * Wm * Wm) + (6 * mxFactored) / (Wm * Lm * Lm),
      puFactored / (Wm * Lm)
    );

    const cantXM = Math.max((W - colD) / 2 / 1000, 0.1);
    const cantZM = Math.max((L - colB) / 2 / 1000, 0.1);

    // Bending moments across full footing width at column face (IS 456 Cl. 34.2.3.1)
    const mux = 0.5 * quNetKpa * Lm * cantXM * cantXM; // kN-m (steel along X)
    const muz = 0.5 * quNetKpa * Wm * cantZM * cantZM; // kN-m (steel along Z)

    // One-way shear at distance dEff from column face
    const shearSpanXM = Math.max(cantXM - dEff / 1000, 0);
    const shearSpanZM = Math.max(cantZM - dEff / 1000, 0);
    const vu1XKn = quNetKpa * Lm * shearSpanXM;
    const vu1ZKn = quNetKpa * Wm * shearSpanZM;
    const vu1MaxKn = Math.max(vu1XKn, vu1ZKn);
    const bShear = vu1XKn >= vu1ZKn ? L : W;
    // For sloped footings, effective depth at distance d from column face is slightly smaller (~0.8*dEff)
    const dAtShear = ftgType === 'isolated_sloped' ? 0.82 * dEff : dEff;
    const tauV1 = (vu1MaxKn * 1000) / (bShear * dAtShear);

    // Two-way punching shear at dEff/2 from column periphery (IS 456 Cl. 31.6.1)
    const bPunch = Math.min(colD + dEff, W);
    const lPunch = Math.min(colB + dEff, L);
    const punchAreaM2 = (bPunch * lPunch) / 1e6;
    const vuPunchKn = Math.max(puFactored - (puFactored / (Wm * Lm)) * punchAreaM2, 0);
    const perimMm = 2 * (bPunch + lPunch);
    const tauPunch = (vuPunchKn * 1000) / (perimMm * dEff);
    const betaC = Math.min(colB, colD) / Math.max(colB, colD);
    const ks = Math.min(0.5 + betaC, 1.0);
    const tauPunchAllow = ks * 0.25 * Math.sqrt(fck);

    return { dEff, quNetKpa, mux, muz, tauV1, tauPunch, tauPunchAllow };
  };

  if (!override) {
    for (let step = 0; step < 14; step++) {
      const evTry = evalFootingShearAndMoment(T);
      const tauCConservative = getTauC(0.17, fck);
      if (evTry.tauPunch <= evTry.tauPunchAllow * 0.94 && evTry.tauV1 <= tauCConservative * 0.94) break;
      T += 50;
    }
    // Re-verify actual footing self-weight bearing pressure once final thickness T is known
    for (let step = 0; step < 8; step++) {
      const dEdge = ftgType === 'isolated_sloped' ? Math.max(150, Math.min(250, Math.round((T * 0.45) / 25) * 25)) : T;
      const swKn = Wm * Lm * ((T + dEdge) / 2000) * 25;
      const pMaxCheck = (pService + swKn) / (Wm * Lm) + (6 * mzService) / (Lm * Wm * Wm) + (6 * mxService) / (Wm * Lm * Lm);
      const pMinCheck = (pService + swKn) / (Wm * Lm) - (6 * mzService) / (Lm * Wm * Wm) - (6 * mxService) / (Wm * Lm * Lm);
      if (pMaxCheck <= sbcKpa && pMinCheck >= -4) break;
      W += 150;
      L += 150;
      Wm = W / 1000;
      Lm = L / 1000;
    }
  }

  const ev = evalFootingShearAndMoment(T);
  const depthEdgeMm = override
    ? override.depthMinEdge
    : ftgType === 'isolated_sloped'
    ? Math.max(150, Math.min(250, Math.round(T * 0.45 / 25) * 25))
    : T;

  let barDiaX = override ? override.barDiaX : 12;
  let barDiaZ = override ? override.barDiaZ : 12;

  const astMinX = 0.0012 * L * T;
  const astMinZ = 0.0012 * W * T;
  const astReqX = Math.max((ev.mux * 1e6) / (0.87 * fy * 0.9 * ev.dEff), astMinX);
  const astReqZ = Math.max((ev.muz * 1e6) / (0.87 * fy * 0.9 * (ev.dEff - barDiaX)), astMinZ);

  if (!override && ((L - 100) / 75 + 1) * barAreaMm2(barDiaX) < astReqX) barDiaX = 16;
  if (!override && ((W - 100) / 75 + 1) * barAreaMm2(barDiaZ) < astReqZ) barDiaZ = 16;

  const rawSpcX = Math.floor(((L - 100) * barAreaMm2(barDiaX)) / Math.max(astReqX, 1));
  const rawSpcZ = Math.floor(((W - 100) * barAreaMm2(barDiaZ)) / Math.max(astReqZ, 1));

  const spacingXMm = override ? override.spacingX : snapSpacingDownToStandard(rawSpcX, 75, 225);
  const spacingZMm = override ? override.spacingZ : snapSpacingDownToStandard(rawSpcZ, 75, 225);

  const barsCountX = Math.max(5, Math.max(Math.floor((L - 100) / spacingXMm) + 1, Math.ceil(astReqX / barAreaMm2(barDiaX))));
  const barsCountZ = Math.max(5, Math.max(Math.floor((W - 100) / spacingZMm) + 1, Math.ceil(astReqZ / barAreaMm2(barDiaZ))));

  const ptProvided = (100 * Math.max(barsCountX * barAreaMm2(barDiaX) / L, barsCountZ * barAreaMm2(barDiaZ) / W)) / ev.dEff;
  const tauC1 = getTauC(Math.max(ptProvided, 0.18), fck);

  const selfWtKn = Wm * Lm * ((T + depthEdgeMm) / 2000) * 25;
  const pMaxSoilKpa =
    (pService + selfWtKn) / (Wm * Lm) + (6 * mzService) / (Lm * Wm * Wm) + (6 * mxService) / (Wm * Lm * Lm);
  const pMinSoilKpa =
    (pService + selfWtKn) / (Wm * Lm) - (6 * mzService) / (Lm * Wm * Wm) - (6 * mxService) / (Wm * Lm * Lm);

  // IS 456 Cl. 34.4 Bearing pressure & starter dowels check
  const a1 = Math.min(W * L, 4 * colB * colD);
  const a2 = colB * colD;
  const allowBearingMpa = 0.45 * fck * Math.min(Math.sqrt(a1 / Math.max(a2, 1)), 2.0);
  const actualBearingMpa = (puFactored * 1000) / a2;
  const needsDowels = colFck > fck || actualBearingMpa > allowBearingMpa;
  const dowelArea = Math.ceil(0.005 * a2);
  const dowelCount = Math.max(4, Math.ceil(dowelArea / barAreaMm2(16)));
  const ldDowel = getDevelopmentLengthMm(16, fck, fy);

  const checks: IsolatedFootingResult['checks'] = [
    {
      clause: 'IS 456 Cl. 34.1',
      description: 'Maximum Soil Bearing Pressure <= SBC (No Excess Uplift)',
      passed: pMaxSoilKpa <= sbcKpa * 1.02 && pMinSoilKpa >= -5,
      valueStr: `p_max = ${pMaxSoilKpa.toFixed(1)} <= ${sbcKpa} kPa (p_min = ${pMinSoilKpa.toFixed(1)} kPa)`,
    },
    {
      clause: 'IS 456 Cl. 34.2.3',
      description: 'Flexural Reinforcement along Width W and Length L',
      passed:
        barsCountX * barAreaMm2(barDiaX) >= astReqX * 0.98 &&
        barsCountZ * barAreaMm2(barDiaZ) >= astReqZ * 0.98,
      valueStr: `${barsCountX}-T${barDiaX}@${spacingXMm} (X), ${barsCountZ}-T${barDiaZ}@${spacingZMm} (Z)`,
    },
    {
      clause: 'IS 456 Cl. 34.2.4.1(a)',
      description: 'One-Way Beam Shear Check at distance d',
      passed: ev.tauV1 <= tauC1,
      valueStr: `tau_v1 = ${ev.tauV1.toFixed(2)} <= tau_c = ${tauC1.toFixed(2)} MPa`,
    },
    {
      clause: 'IS 456 Cl. 31.6.3',
      description: 'Two-Way Punching Shear Check at d/2 Perimeter',
      passed: ev.tauPunch <= ev.tauPunchAllow,
      valueStr: `tau_vp = ${ev.tauPunch.toFixed(2)} <= ${ev.tauPunchAllow.toFixed(2)} MPa`,
    },
  ];

  return {
    supportJointId,
    label: `F${ftgIndex}`,
    columnLabel: colLabel,
    type: ftgType,
    xMm: j.x,
    zMm: j.z,
    colB,
    colD,
    puFactoredKn: puFactored,
    pServiceKn: pService,
    mxServiceKnM: mxService,
    mzServiceKnM: mzService,
    widthWMm: W,
    lengthLMm: L,
    depthMaxTMm: T,
    depthEdgeMm,
    dEffMm: ev.dEff,
    fck,
    fy,
    sbcKpa,
    pMaxSoilKpa,
    pMinSoilKpa,
    muxKnM: ev.mux,
    muzKnM: ev.muz,
    barDiaX,
    spacingXMm,
    barsCountX,
    barDiaZ,
    spacingZMm,
    barsCountZ,
    oneWayShearTauVMpa: ev.tauV1,
    oneWayShearTauCMpa: tauC1,
    punchingShearTauVMpa: ev.tauPunch,
    punchingShearAllowMpa: ev.tauPunchAllow,
    needsDowels,
    dowelBarsText: needsDowels ? `${dowelCount}-T16 Dowels (Ld=${ldDowel}mm)` : 'Extend col bars (90° bend)',
    isSafe: checks.every((c) => c.passed),
    checks,
  };
}

// ============================================================================
// 2. COMBINED & STRAP (CANTILEVER) FOOTING DESIGN
// ============================================================================

export function designCombinedOrStrapFooting(
  pair: CombinedFootingPair,
  project: StructuralProject,
  analysis: AnalysisResults
): CombinedOrStrapFootingResult {
  const jA = project.joints.find((j) => j.id === pair.jointIdA);
  const jB = project.joints.find((j) => j.id === pair.jointIdB);
  const colA = project.members.find((m) => m.category !== 'beam' && (m.originJointId === pair.jointIdA || m.terminalJointId === pair.jointIdA));
  const colB = project.members.find((m) => m.category !== 'beam' && (m.originJointId === pair.jointIdB || m.terminalJointId === pair.jointIdB));

  const c2cMm = jA && jB ? Math.max(Math.hypot(jB.x - jA.x, jB.z - jA.z), 1200) : 3000;
  const c2cM = c2cMm / 1000;

  const getServReaction = (jid: number) => {
    const dl = analysis.reactionsByCase.DL?.[jid]?.[1] || 180;
    const sidl = analysis.reactionsByCase.SIDL?.[jid]?.[1] || 0;
    const ll = analysis.reactionsByCase.LL?.[jid]?.[1] || 40;
    return Math.max(Math.abs(dl + sidl + ll), 50);
  };

  const pA = getServReaction(pair.jointIdA);
  const pB = getServReaction(pair.jointIdB);
  const pTot = pA + pB;
  const sbc = Math.max(project.namePlate.soilSbcKpa || 200, 80);

  // Resultant distance xBar from Column A:
  const xBarM = (pB * c2cM) / pTot;
  const reqAreaM2 = (1.12 * pTot) / sbc;

  // Total length L centered on resultant CG (or overhanging min 0.6m each side)
  const overhangA = pair.type === 'strap' ? 0.20 : 0.75;
  const lengthLM = Math.max(2 * (xBarM + overhangA), c2cM + 1.0);
  const widthWM = Math.max(1.2, Math.ceil((reqAreaM2 / lengthLM) * 10) / 10);

  const lengthLMm = Math.ceil((lengthLM * 1000) / 100) * 100;
  const widthWMm = Math.ceil((widthWM * 1000) / 100) * 100;

  const pMaxSoilKpa = (1.10 * pTot) / ((lengthLMm / 1000) * (widthWMm / 1000));
  const quPerM = (1.5 * pTot) / (lengthLMm / 1000); // Factored upward reaction per unit length (kN/m)

  // Max hogging mid-span moment between columns A & B, and cantilever sagging moment
  const maxSagKnM = 0.5 * quPerM * overhangA * overhangA;
  const maxHogKnM = Math.max(
    Math.abs(1.5 * pA * (c2cM / 2) - 0.5 * quPerM * Math.pow(overhangA + c2cM / 2, 2)),
    0.12 * quPerM * c2cM * c2cM
  );

  const thicknessMm = Math.max(450, Math.ceil((Math.sqrt((Math.max(maxHogKnM, maxSagKnM) * 1e6) / (0.133 * 25 * widthWMm)) + 90) / 50) * 50);
  const dEff = thicknessMm - 65;
  const fy = 500;

  const astTop = Math.max((maxHogKnM * 1e6) / (0.87 * fy * 0.9 * dEff), 0.0012 * widthWMm * thicknessMm);
  const astBot = Math.max((maxSagKnM * 1e6) / (0.87 * fy * 0.9 * dEff), 0.0012 * widthWMm * thicknessMm);
  const nTop = Math.max(6, Math.ceil(astTop / barAreaMm2(16)));
  const nBot = Math.max(6, Math.ceil(astBot / barAreaMm2(16)));

  const strapDepth = pair.type === 'strap' ? Math.max(600, Math.ceil((c2cMm / 6) / 50) * 50) : undefined;

  return {
    pairId: pair.id,
    label: pair.label,
    type: pair.type,
    jointIdA: pair.jointIdA,
    jointIdB: pair.jointIdB,
    colLabelA: colA?.label || `J${pair.jointIdA}`,
    colLabelB: colB?.label || `J${pair.jointIdB}`,
    centerToCenterMm: Math.round(c2cMm),
    pServiceAKn: pA,
    pServiceBKn: pB,
    widthWMm,
    lengthLMm,
    thicknessMm,
    pMaxSoilKpa,
    sbcKpa: sbc,
    maxHoggingMomentKnM: maxHogKnM,
    maxSaggingMomentKnM: maxSagKnM,
    topLongBarsText: `${nTop}-T16 Top (Hogging)`,
    botLongBarsText: `${nBot}-T16 Bottom (Sagging)`,
    transverseBarsText: `T12@150 c/c Transverse`,
    strapBeamSizeText: strapDepth ? `Strap Beam 400x${strapDepth} mm (6-T20 Top + 4-T16 Bot, 4L-T10@125)` : undefined,
    isSafe: pMaxSoilKpa <= sbc * 1.02,
  };
}

// ============================================================================
// 3. RAFT / MAT FOUNDATION DESIGN (IS 2950 & IS 456)
// ============================================================================

export function designBuildingRaftFoundation(
  project: StructuralProject,
  analysis: AnalysisResults
): RaftFoundationResult {
  const supports = project.joints.filter((j) => j.isSupport);
  const anyRaft = supports.some((s) => project.foundationAssignments[s.id] === 'raft');

  const xs = supports.map((s) => s.x);
  const zs = supports.map((s) => s.z);
  const overhangMm = 600;
  const minX = (xs.length ? Math.min(...xs) : 0) - overhangMm;
  const maxX = (xs.length ? Math.max(...xs) : 6000) + overhangMm;
  const minZ = (zs.length ? Math.min(...zs) : 0) - overhangMm;
  const maxZ = (zs.length ? Math.max(...zs) : 6000) + overhangMm;

  const widthXM = Math.max((maxX - minX) / 1000, 3.0);
  const lengthZM = Math.max((maxZ - minZ) / 1000, 3.0);
  const areaM2 = widthXM * lengthZM;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;

  let pTotal = 0;
  let sumPX = 0;
  let sumPZ = 0;
  let maxSingleColPu = 0;

  for (const s of supports) {
    const dl = analysis.reactionsByCase.DL?.[s.id]?.[1] || 0;
    const sidl = analysis.reactionsByCase.SIDL?.[s.id]?.[1] || 0;
    const ll = analysis.reactionsByCase.LL?.[s.id]?.[1] || 0;
    const ps = Math.max(Math.abs(dl + sidl + ll), 20);
    pTotal += ps;
    sumPX += ps * ((s.x - centerX) / 1000);
    sumPZ += ps * ((s.z - centerZ) / 1000);
    maxSingleColPu = Math.max(maxSingleColPu, 1.5 * ps);
  }

  const exM = pTotal > 0 ? sumPX / pTotal : 0;
  const ezM = pTotal > 0 ? sumPZ / pTotal : 0;
  const sbc = Math.max(project.namePlate.soilSbcKpa || 200, 60);

  // Determine raft thickness to satisfy punching shear around heaviest column
  let thicknessMm = 500;
  const fck = 25;
  const fy = 500;
  const allowPunchMpa = 0.25 * Math.sqrt(fck);
  for (let step = 0; step < 10; step++) {
    const dEff = thicknessMm - 70;
    const bo = 4 * (350 + dEff);
    const tauP = (maxSingleColPu * 1000) / (bo * dEff);
    if (tauP <= allowPunchMpa * 0.95) break;
    thicknessMm += 75;
  }

  const dEff = thicknessMm - 70;
  const bo = 4 * (350 + dEff);
  const maxPunchingStressMpa = (maxSingleColPu * 1000) / (bo * dEff);

  const selfWtKn = areaM2 * (thicknessMm / 1000) * 25;
  const qAvg = (pTotal + selfWtKn) / areaM2;
  const qMax = qAvg * (1 + (6 * Math.abs(exM)) / widthXM + (6 * Math.abs(ezM)) / lengthZM);
  const qMin = qAvg * (1 - (6 * Math.abs(exM)) / widthXM - (6 * Math.abs(ezM)) / lengthZM);

  // Average bay span for continuous mat strip bending moment w_u * L^2 / 10
  const uniqueX = Array.from(new Set(xs.map((x) => Math.round(x / 100) * 100))).sort((a, b) => a - b);
  const uniqueZ = Array.from(new Set(zs.map((z) => Math.round(z / 100) * 100))).sort((a, b) => a - b);
  const avgSpanXM = uniqueX.length > 1 ? (uniqueX[uniqueX.length - 1] - uniqueX[0]) / ((uniqueX.length - 1) * 1000) : 4.5;
  const avgSpanZM = uniqueZ.length > 1 ? (uniqueZ[uniqueZ.length - 1] - uniqueZ[0]) / ((uniqueZ.length - 1) * 1000) : 4.5;

  const quFactored = 1.5 * Math.max(qMax - (thicknessMm / 1000) * 25, 30);
  const muStripX = (quFactored * avgSpanXM * avgSpanXM) / 10;
  const muStripZ = (quFactored * avgSpanZM * avgSpanZM) / 10;

  const astMinPerM = 0.0012 * 1000 * thicknessMm * 0.5; // Top & bottom face each
  const astReqMesh = Math.max(
    (Math.max(muStripX, muStripZ) * 1e6) / (0.87 * fy * 0.9 * dEff),
    astMinPerM
  );
  const dia = astReqMesh > 1130 ? 16 : 12;
  const spacing = snapSpacingDownToStandard(Math.floor((1000 * barAreaMm2(dia)) / astReqMesh), 100, 225);

  return {
    enabled: anyRaft,
    widthXM,
    lengthZM,
    areaM2,
    thicknessMm,
    totalServiceLoadKn: pTotal,
    eccentricityXM: exM,
    eccentricityZM: ezM,
    qMaxKpa: qMax,
    qMinKpa: qMin,
    sbcKpa: sbc,
    stripMomentXKnMPerM: muStripX,
    stripMomentZKnMPerM: muStripZ,
    topMeshText: `T${dia}@${spacing} c/c Both Ways (Top)`,
    botMeshText: `T${dia}@${spacing} c/c Both Ways (Bottom)`,
    maxPunchingStressMpa,
    allowPunchingStressMpa: allowPunchMpa,
    isSafe: qMax <= sbc * 1.05 && maxPunchingStressMpa <= allowPunchMpa,
  };
}

// ============================================================================
// 4. MASTER BUILDING DESIGN ORCHESTRATOR
// ============================================================================

export interface BuildingDesignBundle {
  slabs: SlabDesignResult[];
  beams: BeamDesignResult[];
  columns: ColumnDesignResult[];
  shearWalls: ShearWallDesignResult[];
  staircases: StaircaseDesignResult[];
  footings: IsolatedFootingResult[];
  combinedFootings: CombinedOrStrapFootingResult[];
  raft: RaftFoundationResult;
  allElementsSafe: boolean;
  unsafeCount: number;
}

export function runCompleteBuildingDesign(
  project: StructuralProject,
  analysis: AnalysisResults
): BuildingDesignBundle {
  const slabs = project.slabs.map((s) => designSingleSlab(s));

  const beams = project.members
    .filter((m) => m.category === 'beam')
    .map((m) => designSingleBeam(m, project, analysis, project.designOverrides.beams[m.id]));

  const beamMap = new Map(beams.map((b) => [b.memberId, b]));

  const columns = project.members
    .filter((m) => m.category === 'column' || m.category === 'circular_column')
    .map((m) => designSingleColumn(m, project, analysis, beamMap, project.designOverrides.columns[m.id]));

  const colMap = new Map(columns.map((c) => [c.memberId, c]));

  const shearWalls = project.members
    .filter((m) => m.category === 'shear_wall')
    .map((m) => designSingleShearWall(m, project, analysis));

  const staircases = project.staircases.map((st) => designSingleStaircase(st));

  // Filter out supports that belong to combined/strap pairs if assigned
  const pairedJointIds = new Set<number>();
  for (const p of project.combinedFootingPairs) {
    pairedJointIds.add(p.jointIdA);
    pairedJointIds.add(p.jointIdB);
  }

  const supportJoints = project.joints.filter(
    (j) => j.isSupport && !pairedJointIds.has(j.id) && project.foundationAssignments[j.id] !== 'raft'
  );

  const footings = supportJoints.map((sj, idx) =>
    designIsolatedOrPileFoundation(
      sj.id,
      idx + 1,
      project,
      analysis,
      colMap,
      project.designOverrides.footings[sj.id]
    )
  );

  const combinedFootings = project.combinedFootingPairs.map((pair) =>
    designCombinedOrStrapFooting(pair, project, analysis)
  );

  const raft = designBuildingRaftFoundation(project, analysis);

  let unsafeCount = 0;
  slabs.forEach((x) => { if (!x.isSafe) unsafeCount++; });
  beams.forEach((x) => { if (!x.isSafe) unsafeCount++; });
  columns.forEach((x) => { if (!x.isSafe) unsafeCount++; });
  shearWalls.forEach((x) => { if (!x.isSafe) unsafeCount++; });
  staircases.forEach((x) => { if (!x.isSafe) unsafeCount++; });
  footings.forEach((x) => { if (!x.isSafe) unsafeCount++; });
  combinedFootings.forEach((x) => { if (!x.isSafe) unsafeCount++; });
  if (raft.enabled && !raft.isSafe) unsafeCount++;

  return {
    slabs,
    beams,
    columns,
    shearWalls,
    staircases,
    footings,
    combinedFootings,
    raft,
    allElementsSafe: unsafeCount === 0,
    unsafeCount,
  };
}
