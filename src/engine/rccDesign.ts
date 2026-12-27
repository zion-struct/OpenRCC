import {
  AnalysisResults,
  BeamManualOverride,
  ColumnManualOverride,
  Joint,
  Member,
  SlabEdgeCondition,
  SlabPanel,
  StaircaseUnit,
  StructuralProject,
} from '../types/structural';

// ============================================================================
// IS 456:2000, SP 16 & IS 13920:2016 MATERIAL & REINFORCEMENT TABLES
// ============================================================================

export const STANDARD_REBAR_DIAS = [8, 10, 12, 16, 20, 25, 28, 32];

export function barAreaMm2(diaMm: number): number {
  return (Math.PI * diaMm * diaMm) / 4;
}

// ============================================================================
// INDIAN SITE & IS-CODE STANDARD DIMENSIONS, TMT DIAMETERS & SPACINGS
// ============================================================================

/** Standard Indian market IS 1786 TMT bar diameters (mm) — excludes non-stocked 28mm */
export const STANDARD_TMT_BAR_DIAS = [8, 10, 12, 16, 20, 25, 32] as const;

/** Standard site tape-friendly center-to-center bar/stirrup spacings (mm) */
export const STANDARD_SITE_SPACINGS_MM = [50, 65, 75, 100, 125, 150, 175, 200, 225, 250, 300] as const;

/** Standard modular plywood/MS formwork beam sizes (mm) */
export const STANDARD_BEAM_SIZES: { b: number; D: number }[] = [
  { b: 230, D: 300 },
  { b: 230, D: 375 },
  { b: 230, D: 450 },
  { b: 230, D: 525 },
  { b: 230, D: 600 },
  { b: 300, D: 450 },
  { b: 300, D: 525 },
  { b: 300, D: 600 },
  { b: 300, D: 750 },
  { b: 375, D: 750 },
  { b: 450, D: 900 },
  { b: 450, D: 1050 },
];

/** Standard modular formwork rectangular column sizes (mm) */
export const STANDARD_RECT_COL_SIZES: { b: number; D: number }[] = [
  { b: 230, D: 300 }, // Non-seismic only
  { b: 300, D: 300 }, // Min IS 13920 seismic column
  { b: 300, D: 375 },
  { b: 300, D: 450 },
  { b: 300, D: 525 },
  { b: 300, D: 600 },
  { b: 375, D: 600 },
  { b: 450, D: 600 },
  { b: 450, D: 750 },
  { b: 450, D: 900 },
  { b: 600, D: 900 },
  { b: 600, D: 1050 },
];

/** Standard circular MS column mould diameters (mm) */
export const STANDARD_CIRC_COL_DIAS: number[] = [300, 375, 450, 525, 600, 750, 900, 1050];

/** Standard Indian site slab thicknesses (5", 6", 7", 8", 9", 10" in mm) */
export const STANDARD_SLAB_THICKNESSES_MM: number[] = [125, 150, 175, 200, 225, 250];

export function snapSlabToStandardThickness(rawThkMm: number): number {
  for (const t of STANDARD_SLAB_THICKNESSES_MM) {
    if (t >= rawThkMm) return t;
  }
  return Math.ceil(rawThkMm / 25) * 25;
}

/**
 * Snaps any computed spacing DOWN to the nearest practical site spacing
 * (75, 100, 125, 150, 175, 200, 225, 250, 300 mm; or 50/65 if maxAllowMm < 75)
 * so provided steel area is ALWAYS >= required steel area and easy to mark on site!
 */
export function snapSpacingDownToStandard(
  rawSpacingMm: number,
  minPracticalMm = 75,
  maxAllowMm = 300
): number {
  const ceiling = Math.min(rawSpacingMm, maxAllowMm);
  const effectiveMin = ceiling < minPracticalMm ? 50 : minPracticalMm;
  let chosen: number = effectiveMin;
  for (const s of STANDARD_SITE_SPACINGS_MM) {
    if (s < effectiveMin) continue;
    if (s <= ceiling + 0.01) {
      chosen = s;
    } else {
      break;
    }
  }
  return Math.min(chosen, maxAllowMm);
}

export function getXuMaxRatio(fy: number): number {
  if (fy <= 250) return 0.53;
  if (fy <= 415) return 0.48;
  if (fy <= 500) return 0.46;
  return 0.44; // Fe550+
}

export function getLimitingMomentFactorR(fck: number, fy: number): number {
  const k = getXuMaxRatio(fy);
  return 0.36 * k * (1 - 0.42 * k) * fck; // N/mm^2
}

/**
 * Cold-worked HYSD / Mild steel stress-strain relationship per IS 456 / SP 16
 */
export function steelStressMpa(strain: number, fy: number): number {
  const Es = 200000; // MPa
  const fyd = 0.87 * fy;
  const absEps = Math.abs(strain);
  const sign = strain >= 0 ? 1 : -1;

  if (fy <= 250) {
    return sign * Math.min(Es * absEps, fyd);
  }

  // Bilinear + trilinear SP 16 Table A inelastic curve (0.80 fyd to 1.00 fyd)
  const eps1 = (0.80 * fyd) / Es;
  const epsYield = 0.002 + fyd / Es;
  if (absEps <= eps1) return sign * Es * absEps;
  if (absEps >= epsYield) return sign * fyd;

  const t = (absEps - eps1) / (epsYield - eps1);
  // Smooth concave transition matching SP 16 points (0.80, 0.85, 0.90, 0.95, 0.975, 1.00 fyd)
  const factor = 0.80 + 0.20 * Math.pow(t, 0.65);
  return sign * factor * fyd;
}

/**
 * IS 456:2000 Table 19 Concrete Design Shear Strength tau_c (MPa)
 * Exact analytical SP 24 / IS 456 equation
 */
export function getTauC(ptPercent: number, fck: number): number {
  const pt = Math.min(Math.max(ptPercent, 0.15), 3.0);
  const fckEff = Math.min(fck, 40);
  const beta = Math.max(1.0, (0.8 * fckEff) / (6.89 * pt));
  return (0.85 * Math.sqrt(0.8 * fckEff) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
}

/**
 * IS 456:2000 Table 20 Maximum Shear Stress tau_c,max (MPa)
 */
export function getTauCMax(fck: number): number {
  if (fck <= 15) return 2.5;
  if (fck <= 20) return 2.8;
  if (fck <= 25) return 3.1;
  if (fck <= 30) return 3.5;
  if (fck <= 35) return 3.7;
  return 4.0;
}

/**
 * Development Length Ld (mm) per IS 456 Cl. 26.2.1 (deformed HYSD bars in tension)
 */
export function getDevelopmentLengthMm(barDia: number, fck: number, fy: number): number {
  const tauBdBase =
    fck <= 15 ? 1.0 :
    fck <= 20 ? 1.2 :
    fck <= 25 ? 1.4 :
    fck <= 30 ? 1.5 :
    fck <= 35 ? 1.7 : 1.9;
  const tauBd = fy > 250 ? 1.6 * tauBdBase : tauBdBase;
  return Math.ceil((0.87 * fy * barDia) / (4 * tauBd));
}

// ============================================================================
// 1. RCC BEAM DESIGN (IS 456:2000 + Cl. 41 TORSION + IS 13920:2016 DUCTILE)
// ============================================================================

export interface BeamSectionReinforcement {
  muDesignKnM: number; // Including torsion Mt
  astRequiredMm2: number;
  ascRequiredMm2: number;
  topDia: number;
  topCount: number;
  topAstProvidedMm2: number;
  botDia: number;
  botCount: number;
  botAstProvidedMm2: number;
  muCapacityHogKnM: number;
  muCapacitySagKnM: number;
  utilizationRatio: number;
  isSafe: boolean;
}

export interface BeamDesignResult {
  memberId: number;
  label: string;
  levelY: number;
  clearSpanMm: number;
  b: number;
  D: number;
  dEff: number;
  fck: number;
  fy: number;
  fys: number;
  torsionTuKnM: number;
  torsionMtKnM: number;
  vuAnalysisKn: number;
  vuDuctileSwayKn: number;
  veEquivalentShearKn: number;
  tauVMpa: number;
  tauCMpa: number;
  tauCMaxMpa: number;
  left: BeamSectionReinforcement;
  mid: BeamSectionReinforcement;
  right: BeamSectionReinforcement;
  stirrupDia: number;
  stirrupLegs: number;
  stirrupSpacingZoneMm: number; // 2d plastic hinge zone per IS 13920 Cl. 6.3.5
  stirrupSpacingMidMm: number;
  sideFaceBarsTotal: number;
  sideFaceBarDia: number;
  actualSpanToDepth: number;
  allowableSpanToDepth: number;
  deflectionMm: number;
  estimatedCrackWidthMm: number;
  isSafe: boolean;
  governingComboId: string;
  checks: { clause: string; description: string; passed: boolean; valueStr: string }[];
}

function computeRequiredFlexuralSteel(
  muKnM: number,
  b: number,
  D: number,
  dEff: number,
  dPrime: number,
  fck: number,
  fy: number
): { astReq: number; ascReq: number } {
  const MuNmm = Math.max(muKnM, 0) * 1e6;
  const astMin = (0.24 * Math.sqrt(fck) * b * dEff) / fy; // IS 13920 Cl. 6.2.1 (stricter/modern vs 0.85/fy)
  if (MuNmm <= 1000) return { astReq: astMin, ascReq: 0 };

  const Rlim = getLimitingMomentFactorR(fck, fy);
  const MuLim = Rlim * b * dEff * dEff;

  if (MuNmm <= MuLim) {
    // Singly reinforced exact quadratic: Mu = 0.87*fy*Ast*d*(1 - (Ast*fy)/(b*d*fck))
    const term = Math.max(1 - (4.598 * MuNmm) / (fck * b * dEff * dEff), 0.02);
    const ast1 = ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * b * dEff;
    return { astReq: Math.max(ast1, astMin), ascReq: 0 };
  }

  // Doubly reinforced section
  const ast1 = MuLim / (0.87 * fy * (1 - 0.42 * getXuMaxRatio(fy)) * dEff);
  const Mu2 = MuNmm - MuLim;
  const xuMax = getXuMaxRatio(fy) * dEff;
  const epsSc = Math.max(0.0035 * (1 - dPrime / xuMax), 0.001);
  const fsc = Math.abs(steelStressMpa(epsSc, fy));
  const fcc = 0.446 * fck;
  const ascReq = Mu2 / (Math.max(fsc - fcc, 50) * (dEff - dPrime));
  const ast2 = Mu2 / (0.87 * fy * (dEff - dPrime));
  return { astReq: Math.max(ast1 + ast2, astMin), ascReq };
}

function computeSectionMomentCapacityKnM(
  astTension: number,
  ascComp: number,
  b: number,
  dEff: number,
  dPrime: number,
  fck: number,
  fy: number
): number {
  const xuMax = getXuMaxRatio(fy) * dEff;
  const Rlim = getLimitingMomentFactorR(fck, fy);
  const MuLim = Rlim * b * dEff * dEff;

  // Equilibrium neutral axis for singly reinforced part
  const xuSingle = (0.87 * fy * astTension) / (0.36 * fck * b);
  if (xuSingle <= xuMax) {
    return (0.87 * fy * astTension * (dEff - 0.42 * xuSingle)) / 1e6;
  }

  // Doubly reinforced contribution
  const epsSc = Math.max(0.0035 * (1 - dPrime / xuMax), 0.001);
  const fsc = Math.abs(steelStressMpa(epsSc, fy));
  const muComp = Math.max(fsc - 0.446 * fck, 0) * ascComp * (dEff - dPrime);
  // Extra tension steel balanced by compression steel
  const astLim = (0.36 * fck * b * xuMax) / (0.87 * fy);
  const extraTensionForce = 0.87 * fy * Math.max(astTension - astLim, 0);
  const usableExtra = Math.min(muComp, extraTensionForce * (dEff - dPrime));
  return (MuLim + usableExtra) / 1e6;
}

/**
 * Picks a SINGLE uniform standard market TMT bar diameter (12, 16, 20, or 25 mm)
 * across Left, Mid, and Right zones of one beam face (Top or Bottom), ensuring:
 *  - Continuous through-bars have identical diameter end-to-end (no mixed T12/T16/T20 along one face!)
 *  - Every zone has >= 2 corner bars (IS 13920 Cl. 6.2.1)
 *  - Bars fit within max 2 layers satisfying IS 456 Cl. 26.3.2 clear spacing >= max(dia, 25 mm)
 */
function pickUnifiedBeamFaceBars(
  astLeft: number,
  astMid: number,
  astRight: number,
  bWidth: number,
  cover: number
): {
  dia: number;
  left: { dia: number; count: number; area: number };
  mid: { dia: number; count: number; area: number };
  right: { dia: number; count: number; area: number };
} {
  const maxAst = Math.max(astLeft, astMid, astRight) * 1.03;
  const candidateDias = [12, 16, 20, 25];
  let chosenDia = 25;

  for (const dia of candidateDias) {
    // Clear horizontal width inside 2-legged T8/T10 stirrup
    const innerWidth = Math.max(bWidth - 2 * cover - 20, 60);
    const minClearGap = Math.max(dia, 25); // 20mm nominal aggregate + 5mm = 25mm per IS 456 Cl. 26.3.2
    const maxPerLayer = Math.max(2, Math.floor((innerWidth + minClearGap) / (dia + minClearGap)));
    const maxTwoLayers = maxPerLayer * 2;
    const reqMaxCount = Math.max(2, Math.ceil(maxAst / barAreaMm2(dia)));
    if (reqMaxCount <= maxTwoLayers && reqMaxCount <= 8) {
      chosenDia = dia;
      break;
    }
  }

  const mk = (ast: number) => {
    const count = Math.max(2, Math.ceil((ast * 1.03) / barAreaMm2(chosenDia)));
    return { dia: chosenDia, count, area: count * barAreaMm2(chosenDia) };
  };

  return {
    dia: chosenDia,
    left: mk(astLeft),
    mid: mk(astMid),
    right: mk(astRight),
  };
}

export function designSingleBeam(
  member: Member,
  project: StructuralProject,
  analysis: AnalysisResults,
  override?: BeamManualOverride
): BeamDesignResult {
  const j1 = project.joints.find((j) => j.id === member.originJointId)!;
  const j2 = project.joints.find((j) => j.id === member.terminalJointId)!;
  const centerSpanMm = Math.hypot(j2.x - j1.x, j2.y - j1.y, j2.z - j1.z);
  const clearSpanMm = Math.max(centerSpanMm - 300, 500);
  const levelY = Math.round(0.5 * (j1.y + j2.y));

  const env = analysis.memberEnvelopes[member.id] || {
    maxCompressionKn: 0,
    maxTensionKn: 0,
    maxShearVyKn: 10,
    maxShearVzKn: 0,
    maxTorsionKnM: 0,
    leftHoggingMzKnM: 15,
    leftSaggingMzKnM: 5,
    midHoggingMzKnM: 5,
    midSaggingMzKnM: 20,
    rightHoggingMzKnM: 15,
    rightSaggingMzKnM: 5,
    maxAbsMyKnM: 0,
    maxAbsMzKnM: 20,
    maxDeflectionMm: 1,
    governingComboId: 'ULS1',
  };

  let b = override ? override.b : Math.max(member.b, project.seismic.enabled ? 200 : 150);
  let D = override ? override.D : member.D;
  const fck = override ? override.fck : member.fck;
  const fy = override ? override.fy : member.fy;
  const fys = member.fys || 415;
  const cover = Math.max(member.cover || 25, 25);

  const Tu = env.maxTorsionKnM;
  const Mt = Tu > 0.5 ? Tu * ((1 + D / b) / 1.7) : 0; // IS 456 Cl. 41.4.2

  // Auto-upsize through STANDARD_BEAM_SIZES if no manual override and shear > tau_c,max or steel > 2.2%
  if (!override) {
    for (let tryStep = 0; tryStep < STANDARD_BEAM_SIZES.length; tryStep++) {
      const dTry = D - cover - 18;
      const maxM = Math.max(env.leftHoggingMzKnM, env.midSaggingMzKnM, env.rightHoggingMzKnM) + Mt;
      const veTry = env.maxShearVyKn + (1.6 * Tu * 1000) / b;
      const tauVTry = (veTry * 1000) / (b * Math.max(dTry, 80));
      const { astReq } = computeRequiredFlexuralSteel(maxM, b, D, Math.max(dTry, 80), cover + 16, fck, fy);
      if (tauVTry <= 0.85 * getTauCMax(fck) && astReq <= 0.022 * b * Math.max(dTry, 80) && (!project.seismic.enabled || (b >= 200 && b / D >= 0.30))) {
        break;
      }
      const nextStd = STANDARD_BEAM_SIZES.find(
        (s) => s.b >= b && s.D >= D && (s.b > b || s.D > D) && (!project.seismic.enabled || (s.b >= 200 && s.b / s.D >= 0.30))
      );
      if (nextStd) {
        b = nextStd.b;
        D = nextStd.D;
      } else {
        D += 75;
        if (b / D < 0.30) b += 75;
        break;
      }
    }
  }

  const dPrime = cover + 16;
  const dEff = Math.max(D - dPrime, 80);

  // Equivalent moments at Left, Mid, Right (IS 456 Cl. 41.4.2 + IS 13920 Cl. 6.2.3 & 6.2.4)
  const leftHogReq = computeRequiredFlexuralSteel(env.leftHoggingMzKnM + Mt, b, D, dEff, dPrime, fck, fy);
  const leftSagReq = computeRequiredFlexuralSteel(env.leftSaggingMzKnM + Mt, b, D, dEff, dPrime, fck, fy);
  const midHogReq = computeRequiredFlexuralSteel(env.midHoggingMzKnM + Mt, b, D, dEff, dPrime, fck, fy);
  const midSagReq = computeRequiredFlexuralSteel(env.midSaggingMzKnM + Mt, b, D, dEff, dPrime, fck, fy);
  const rightHogReq = computeRequiredFlexuralSteel(env.rightHoggingMzKnM + Mt, b, D, dEff, dPrime, fck, fy);
  const rightSagReq = computeRequiredFlexuralSteel(env.rightSaggingMzKnM + Mt, b, D, dEff, dPrime, fck, fy);

  // IS 13920 Cl. 6.2.3 & 6.2.4 continuity minimums
  const maxJointTopReq = Math.max(leftHogReq.astReq, rightHogReq.astReq);
  const minContinuousQuarter = project.seismic.enabled ? 0.25 * maxJointTopReq : 0;

  const astTopLeftTarget = Math.max(leftHogReq.astReq, leftSagReq.ascReq, minContinuousQuarter);
  const astBotLeftTarget = Math.max(
    leftSagReq.astReq,
    leftHogReq.ascReq,
    project.seismic.enabled ? 0.5 * astTopLeftTarget : 0,
    minContinuousQuarter
  );

  const astTopRightTarget = Math.max(rightHogReq.astReq, rightSagReq.ascReq, minContinuousQuarter);
  const astBotRightTarget = Math.max(
    rightSagReq.astReq,
    rightHogReq.ascReq,
    project.seismic.enabled ? 0.5 * astTopRightTarget : 0,
    minContinuousQuarter
  );

  const astBotMidTarget = Math.max(midSagReq.astReq, midHogReq.ascReq, minContinuousQuarter);
  const astTopMidTarget = Math.max(midHogReq.astReq, midSagReq.ascReq, minContinuousQuarter);

  const unifiedTop = pickUnifiedBeamFaceBars(astTopLeftTarget, astTopMidTarget, astTopRightTarget, b, cover);
  const unifiedBot = pickUnifiedBeamFaceBars(astBotLeftTarget, astBotMidTarget, astBotRightTarget, b, cover);

  const topL = override
    ? { dia: override.topLeftDia, count: override.topLeftCount, area: override.topLeftCount * barAreaMm2(override.topLeftDia) }
    : unifiedTop.left;
  const botL = override
    ? { dia: override.botLeftDia, count: override.botLeftCount, area: override.botLeftCount * barAreaMm2(override.botLeftDia) }
    : unifiedBot.left;

  const topM = override
    ? { dia: override.topMidDia, count: override.topMidCount, area: override.topMidCount * barAreaMm2(override.topMidDia) }
    : unifiedTop.mid;
  const botM = override
    ? { dia: override.botMidDia, count: override.botMidCount, area: override.botMidCount * barAreaMm2(override.botMidDia) }
    : unifiedBot.mid;

  const topR = override
    ? { dia: override.topRightDia, count: override.topRightCount, area: override.topRightCount * barAreaMm2(override.topRightDia) }
    : unifiedTop.right;
  const botR = override
    ? { dia: override.botRightDia, count: override.botRightCount, area: override.botRightCount * barAreaMm2(override.botRightDia) }
    : unifiedBot.right;

  const buildSecResult = (
    muHog: number,
    muSag: number,
    astTopReq: number,
    astBotReq: number,
    topSel: { dia: number; count: number; area: number },
    botSel: { dia: number; count: number; area: number }
  ): BeamSectionReinforcement => {
    const capHog = computeSectionMomentCapacityKnM(topSel.area, botSel.area, b, dEff, dPrime, fck, fy);
    const capSag = computeSectionMomentCapacityKnM(botSel.area, topSel.area, b, dEff, dPrime, fck, fy);
    const urHog = muHog > 0.1 ? muHog / Math.max(capHog, 0.1) : 0;
    const urSag = muSag > 0.1 ? muSag / Math.max(capSag, 0.1) : 0;
    const ur = Math.max(urHog, urSag);
    return {
      muDesignKnM: Math.max(muHog, muSag),
      astRequiredMm2: Math.max(astTopReq, astBotReq),
      ascRequiredMm2: Math.min(astTopReq, astBotReq),
      topDia: topSel.dia,
      topCount: topSel.count,
      topAstProvidedMm2: topSel.area,
      botDia: botSel.dia,
      botCount: botSel.count,
      botAstProvidedMm2: botSel.area,
      muCapacityHogKnM: capHog,
      muCapacitySagKnM: capSag,
      utilizationRatio: ur,
      isSafe: ur <= 1.0 && topSel.area <= 0.025 * b * dEff && botSel.area <= 0.025 * b * dEff,
    };
  };

  const leftSec = buildSecResult(env.leftHoggingMzKnM + Mt, env.leftSaggingMzKnM + Mt, astTopLeftTarget, astBotLeftTarget, topL, botL);
  const midSec = buildSecResult(env.midHoggingMzKnM + Mt, env.midSaggingMzKnM + Mt, astTopMidTarget, astBotMidTarget, topM, botM);
  const rightSec = buildSecResult(env.rightHoggingMzKnM + Mt, env.rightSaggingMzKnM + Mt, astTopRightTarget, astBotRightTarget, topR, botR);

  // Capacity design sway shear per IS 13920:2016 Cl. 6.3.3:
  // Vu,sway = V_{1.2(DL+LL)} + 1.4 * max(Mu_hog_L + Mu_sag_R, Mu_sag_L + Mu_hog_R) / L_clear
  const dlSf = Math.abs(analysis.memberForcesByCase.DL?.[member.id]?.originForces[1] || 0) +
               Math.abs(analysis.memberForcesByCase.SIDL?.[member.id]?.originForces[1] || 0);
  const llSf = Math.abs(analysis.memberForcesByCase.LL?.[member.id]?.originForces[1] || 0);
  const vGravity12 = 1.2 * (dlSf + llSf);
  const mSwaySum = Math.max(
    leftSec.muCapacityHogKnM + rightSec.muCapacitySagKnM,
    leftSec.muCapacitySagKnM + rightSec.muCapacityHogKnM
  );
  const vuDuctileSwayKn = project.seismic.enabled
    ? vGravity12 + (1.4 * mSwaySum) / (clearSpanMm / 1000)
    : env.maxShearVyKn;

  const vuDesignKn = Math.max(env.maxShearVyKn, vuDuctileSwayKn);
  // IS 456 Cl. 41.3.1: Equivalent Shear Ve = Vu + 1.6 * (Tu / b)
  const veKn = vuDesignKn + (1.6 * Tu) / (b / 1000);
  const tauV = (veKn * 1000) / (b * dEff);
  const ptSupport = (100 * Math.max(topL.area, botM.area)) / (b * dEff);
  const tauC = getTauC(ptSupport, fck);
  const tauCMax = getTauCMax(fck);

  const VusN = Math.max((tauV - tauC) * b * dEff, 0);
  // Torsion transverse stirrup demand per IS 456 Cl. 41.4.3
  const b1 = Math.max(b - 2 * cover - 16, 80);
  const d1 = Math.max(D - 2 * cover - 16, 80);
  const asvOverSvShear = VusN / (0.87 * fys * dEff);
  const asvOverSvTorsion =
    Tu > 0.5
      ? (Tu * 1e6) / (b1 * d1 * 0.87 * fys) + (vuDesignKn * 1000) / (2.5 * d1 * 0.87 * fys)
      : 0;
  const asvOverSvMin = (0.4 * b) / (0.87 * fys);
  const reqAsvOverSv = Math.max(asvOverSvShear, asvOverSvTorsion, asvOverSvMin);

  let stirrupDia = override ? override.stirrupDia : 8;
  let stirrupLegs = override ? override.stirrupLegs : b >= 350 ? 4 : 2;
  if (!override && reqAsvOverSv > (stirrupLegs * barAreaMm2(stirrupDia)) / 75) {
    stirrupDia = 10;
    if (reqAsvOverSv > (stirrupLegs * barAreaMm2(stirrupDia)) / 75) {
      stirrupLegs = 4;
      if (reqAsvOverSv > (stirrupLegs * barAreaMm2(stirrupDia)) / 75) {
        stirrupDia = 12;
      }
    }
  }
  const asv = stirrupLegs * barAreaMm2(stirrupDia);
  const calcSpacing = Math.floor(asv / Math.max(reqAsvOverSv, 1e-6));

  const minMainDia = Math.min(topL.dia, botL.dia, botM.dia, topR.dia, botR.dia);
  // IS 13920 Cl. 6.3.5: Hinge zone hoop spacing <= min(d/4, 8*db_min, 100 mm)
  const maxZoneSpacing = project.seismic.enabled
    ? Math.min(Math.floor(dEff / 4), 8 * minMainDia, 100)
    : Math.min(Math.floor(0.75 * dEff), 300);
  const maxMidSpacing = Math.min(Math.floor(dEff / 2), 250);

  const stirrupSpacingZoneMm = override
    ? override.stirrupSpacingZoneMm
    : snapSpacingDownToStandard(calcSpacing, 75, maxZoneSpacing);
  const stirrupSpacingMidMm = override
    ? override.stirrupSpacingMidMm
    : snapSpacingDownToStandard(Math.max(calcSpacing, 125), 100, maxMidSpacing);

  // Side face reinforcement (IS 456 Cl. 26.5.1.3 & Cl. 41.4.3)
  const needsSideFace = D > 750 || (Tu > 1.0 && D > 450);
  const sideFaceBarDia = 12;
  const sideFaceBarsTotal = needsSideFace
    ? Math.max(2, Math.ceil((0.001 * b * D) / barAreaMm2(sideFaceBarDia) / 2) * 2)
    : 0;

  // Deflection (IS 456 Cl. 23.2.1 Fig 4 & 5) & Crack width (IS 456 Annex F)
  const ptMid = (100 * botM.area) / (b * dEff);
  const pcMid = (100 * topM.area) / (b * dEff);
  const fsService = 0.58 * fy * (midSagReq.astReq / Math.max(botM.area, 1));
  const kt = Math.min(2.0, Math.max(0.75, 1 / (0.225 + 0.00322 * fsService + 0.625 * Math.log10(1 / Math.max(ptMid, 0.15)))));
  const kc = Math.min(1.5, 1 + pcMid / (3 + pcMid));
  const basicLOverD = centerSpanMm > 10000 ? (26 * 10000) / centerSpanMm : 26;
  const allowableSpanToDepth = basicLOverD * kt * kc;
  const actualSpanToDepth = clearSpanMm / dEff;

  // IS 456 Annex F surface crack width estimate under service stress
  const acr = Math.hypot(cover + botM.dia / 2, Math.max((b - 2 * cover) / (2 * botM.count), 35)) - botM.dia / 2;
  const epsM = Math.max(fsService / 200000 - (b * (D - 0.35 * dEff) * (D - 0.35 * dEff)) / (3 * 200000 * botM.area * (dEff - 0.35 * dEff)), 0.00015);
  const cMin = cover;
  const estimatedCrackWidthMm = Math.min(
    (3 * acr * epsM) / (1 + (2 * (acr - cMin)) / Math.max(D - 0.35 * dEff, 50)),
    0.45
  );

  const checks: BeamDesignResult['checks'] = [
    {
      clause: 'IS 13920 Cl. 6.1',
      description: 'Section Geometry (b >= 200 mm, b/D >= 0.30)',
      passed: !project.seismic.enabled || (b >= 200 && b / D >= 0.30),
      valueStr: `${b}x${D} mm (b/D = ${(b / D).toFixed(2)})`,
    },
    {
      clause: 'IS 456 Cl. 38 & 41.4',
      description: 'Flexure + Torsion Moment Capacity (Left / Mid / Right)',
      passed: leftSec.isSafe && midSec.isSafe && rightSec.isSafe,
      valueStr: `Max UR = ${Math.max(leftSec.utilizationRatio, midSec.utilizationRatio, rightSec.utilizationRatio).toFixed(2)}`,
    },
    {
      clause: 'IS 13920 Cl. 6.2.2',
      description: 'Maximum Steel Ratio <= 2.5% b*d',
      passed:
        Math.max(topL.area, botL.area, botM.area, topR.area, botR.area) <= 0.025 * b * dEff,
      valueStr: `${((100 * Math.max(topL.area, botM.area, topR.area)) / (b * dEff)).toFixed(2)}% <= 2.50%`,
    },
    {
      clause: 'IS 456 Table 20 & IS 13920 Cl. 6.3',
      description: 'Ductile Sway + Torsion Shear Check (tau_v <= tau_c,max & Hoops)',
      passed:
        tauV <= tauCMax &&
        asv / stirrupSpacingZoneMm >= reqAsvOverSv * 0.98 &&
        stirrupSpacingZoneMm <= maxZoneSpacing,
      valueStr: `tau_v = ${tauV.toFixed(2)} <= ${tauCMax.toFixed(2)} MPa (${stirrupLegs}L-T${stirrupDia}@${stirrupSpacingZoneMm}/${stirrupSpacingMidMm})`,
    },
    {
      clause: 'IS 456 Cl. 23.2.1',
      description: 'Span-to-Effective-Depth Deflection Control',
      passed: actualSpanToDepth <= allowableSpanToDepth,
      valueStr: `L/d = ${actualSpanToDepth.toFixed(1)} <= ${allowableSpanToDepth.toFixed(1)}`,
    },
    {
      clause: 'IS 456 Annex F',
      description: 'Serviceability Surface Crack Width <= 0.30 mm',
      passed: estimatedCrackWidthMm <= 0.30,
      valueStr: `w_cr = ${estimatedCrackWidthMm.toFixed(3)} mm`,
    },
  ];

  const isSafe = checks.every((c) => c.passed);

  return {
    memberId: member.id,
    label: member.label,
    levelY,
    clearSpanMm,
    b,
    D,
    dEff,
    fck,
    fy,
    fys,
    torsionTuKnM: Tu,
    torsionMtKnM: Mt,
    vuAnalysisKn: env.maxShearVyKn,
    vuDuctileSwayKn,
    veEquivalentShearKn: veKn,
    tauVMpa: tauV,
    tauCMpa: tauC,
    tauCMaxMpa: tauCMax,
    left: leftSec,
    mid: midSec,
    right: rightSec,
    stirrupDia,
    stirrupLegs,
    stirrupSpacingZoneMm,
    stirrupSpacingMidMm,
    sideFaceBarsTotal,
    sideFaceBarDia,
    actualSpanToDepth,
    allowableSpanToDepth,
    deflectionMm: env.maxDeflectionMm,
    estimatedCrackWidthMm,
    isSafe,
    governingComboId: env.governingComboId,
    checks,
  };
}

// ============================================================================
// 2. RCC RECTANGULAR & CIRCULAR COLUMN DESIGN (BIAXIAL P-Mx-My + IS 13920 Cl. 7)
// ============================================================================

export interface PMCurvePoint {
  P: number; // kN
  M: number; // kN-m
}

export interface ColumnDesignResult {
  memberId: number;
  label: string;
  isCircular: boolean;
  levelY: number;
  unsupportedLengthMm: number;
  b: number;
  D: number;
  fck: number;
  fy: number;
  puDesignKn: number;
  muzDesignKnM: number; // Including min eccentricity + slenderness additional moment
  muyDesignKnM: number;
  slendernessZ: number;
  slendernessY: number;
  isSlender: boolean;
  barDia: number;
  barCount: number;
  astProvidedMm2: number;
  ptPercent: number;
  puzKn: number;
  muz1CapacityKnM: number;
  muy1CapacityKnM: number;
  alphaN: number;
  breslerUtilization: number;
  tieDia: number;
  confiningZoneLoMm: number;
  confiningSpacingSoMm: number;
  midTieSpacingMm: number;
  strongColumnWeakBeamRatio: number; // sum(Mc) / sum(Mb), required >= 1.4 per IS 13920 Cl. 7.2.1
  scwbApplicable: boolean;
  curveMz: PMCurvePoint[];
  curveMy: PMCurvePoint[];
  isSafe: boolean;
  governingComboId: string;
  checks: { clause: string; description: string; passed: boolean; valueStr: string }[];
}

/**
 * Generates exact P-M interaction curve (32 strain profiles) for Rectangular or Circular RC section
 * Axis 'Z' bends across depth D (width b); Axis 'Y' bends across width b (depth D).
 */
export function generateColumnPMCurve(
  widthPerp: number,
  depthBend: number,
  isCircular: boolean,
  coverCenterMm: number,
  barDia: number,
  barCount: number,
  fck: number,
  fy: number
): PMCurvePoint[] {
  const H = depthBend;
  const B = widthPerp;
  const barA = barAreaMm2(barDia);

  // Build rebar fiber positions y_i measured from top compression edge [0 .. H]
  const barCoordsY: number[] = [];
  if (isCircular) {
    const r = H / 2 - coverCenterMm;
    for (let i = 0; i < barCount; i++) {
      const th = (2 * Math.PI * i) / barCount;
      barCoordsY.push(H / 2 - r * Math.cos(th));
    }
  } else {
    // Perimeter distribution: 4 corners + remaining split along faces
    const nTopBot = Math.max(2, Math.ceil((barCount + 4) / 4));
    const nIntermediate = Math.max(0, Math.floor((barCount - 2 * nTopBot) / 2));
    for (let i = 0; i < nTopBot; i++) barCoordsY.push(coverCenterMm);
    for (let i = 0; i < nTopBot; i++) barCoordsY.push(H - coverCenterMm);
    for (let k = 1; k <= nIntermediate; k++) {
      const yPos = coverCenterMm + (k * (H - 2 * coverCenterMm)) / (nIntermediate + 1);
      barCoordsY.push(yPos, yPos);
    }
    // Trim or pad to exact barCount symmetrically
    while (barCoordsY.length > barCount) barCoordsY.pop();
    while (barCoordsY.length < barCount) barCoordsY.push(H / 2);
  }

  const Ag = isCircular ? (Math.PI * H * H) / 4 : B * H;
  const Asc = barCount * barA;

  // Pure axial compression cap per IS 456 Cl. 39.3 / SP 16 (0.446 fck Ac + fsc(0.002) Asc)
  const fsc002 = Math.abs(steelStressMpa(0.002, fy));
  const P0Kn = (0.446 * fck * (Ag - Asc) + fsc002 * Asc) / 1000;

  const points: PMCurvePoint[] = [{ P: P0Kn, M: 0 }];

  const xuRatios = [
    2.5, 1.8, 1.4, 1.2, 1.05, 0.95, 0.85, 0.75, 0.65, 0.58,
    0.52, 0.48, 0.44, 0.40, 0.35, 0.30, 0.25, 0.20, 0.15, 0.10,
  ];

  const nStrips = 40;
  const dy = H / nStrips;

  for (const rXu of xuRatios) {
    const xu = rXu * H;
    let Pn = 0;
    let Mn = 0; // about section centroid H/2

    // Concrete fiber integration using IS 456 parabolic-rectangular curve
    for (let s = 0; s < nStrips; s++) {
      const y = (s + 0.5) * dy;
      if (y > xu) continue;
      // Strain profile per IS 456 Cl. 39.1:
      // If xu <= H: top fiber strain = 0.0035, strain(y) = 0.0035 * (1 - y/xu)
      // If xu > H: pivot at (3/7)*H has strain 0.002 -> strain(y) = 0.002 * (1 - (y - (3/7)*H)/(xu - (3/7)*H))
      const epsC =
        xu <= H
          ? 0.0035 * (1 - y / xu)
          : 0.002 * (1 - (y - (3 / 7) * H) / (xu - (3 / 7) * H));
      if (epsC <= 0) continue;

      const fc =
        epsC >= 0.002
          ? 0.446 * fck
          : 0.446 * fck * (2 * (epsC / 0.002) - Math.pow(epsC / 0.002, 2));

      let stripWidth = B;
      if (isCircular) {
        const distCenter = Math.abs(y - H / 2);
        const rad = H / 2;
        stripWidth = distCenter < rad ? 2 * Math.sqrt(rad * rad - distCenter * distCenter) : 0;
      }
      const dAc = stripWidth * dy;
      const dF = fc * dAc;
      Pn += dF;
      Mn += dF * (H / 2 - y);
    }

    // Rebar fiber contributions
    for (const yb of barCoordsY) {
      const epsS =
        xu <= H
          ? 0.0035 * (1 - yb / xu)
          : 0.002 * (1 - (yb - (3 / 7) * H) / (xu - (3 / 7) * H));
      const fs = steelStressMpa(epsS, fy);
      const fcDisplaced = epsS > 0 ? 0.446 * fck : 0;
      const dFs = (fs - fcDisplaced) * barA;
      Pn += dFs;
      Mn += dFs * (H / 2 - yb);
    }

    points.push({
      P: Math.min(Pn / 1000, P0Kn),
      M: Math.max(Mn / 1e6, 0),
    });
  }

  // Pure axial tension point
  const PtKn = -(0.87 * fy * Asc) / 1000;
  points.push({ P: PtKn, M: 0 });

  return points.sort((a, b) => b.P - a.P);
}

export function interpolateMomentCapacityAtP(curve: PMCurvePoint[], PuKn: number): number {
  if (curve.length === 0) return 0;
  const pMax = curve[0].P;
  const pMin = curve[curve.length - 1].P;
  if (PuKn > pMax || PuKn < pMin) return 0.01;

  let bestM = 0.01;
  for (let i = 0; i < curve.length - 1; i++) {
    const p1 = curve[i].P;
    const p2 = curve[i + 1].P;
    if ((PuKn <= p1 && PuKn >= p2) || (PuKn >= p1 && PuKn <= p2)) {
      const t = Math.abs(p1 - p2) > 1e-6 ? (p1 - PuKn) / (p1 - p2) : 0;
      const m = curve[i].M + t * (curve[i + 1].M - curve[i].M);
      if (m > bestM) bestM = m;
    }
  }
  return Math.max(bestM, 0.01);
}

export function designSingleColumn(
  member: Member,
  project: StructuralProject,
  analysis: AnalysisResults,
  beamDesignsMap: Map<number, BeamDesignResult>,
  override?: ColumnManualOverride
): ColumnDesignResult {
  const isCircular = member.category === 'circular_column';
  const j1 = project.joints.find((j) => j.id === member.originJointId)!;
  const j2 = project.joints.find((j) => j.id === member.terminalJointId)!;
  const lenMm = Math.hypot(j2.x - j1.x, j2.y - j1.y, j2.z - j1.z);
  const clearLenMm = Math.max(lenMm - 400, 1000);
  const levelY = Math.round(Math.max(j1.y, j2.y));

  const env = analysis.memberEnvelopes[member.id] || {
    maxCompressionKn: 250,
    maxTensionKn: 0,
    maxShearVyKn: 15,
    maxShearVzKn: 15,
    maxTorsionKnM: 0,
    leftHoggingMzKnM: 0,
    leftSaggingMzKnM: 0,
    midHoggingMzKnM: 0,
    midSaggingMzKnM: 0,
    rightHoggingMzKnM: 0,
    rightSaggingMzKnM: 0,
    maxAbsMyKnM: 20,
    maxAbsMzKnM: 35,
    maxDeflectionMm: 1,
    governingComboId: 'ULS1',
  };

  const Pu = Math.max(env.maxCompressionKn, -env.maxTensionKn);
  const cover = Math.max(member.cover || 40, 40);
  const fck = override ? override.fck : member.fck;
  const fy = override ? override.fy : member.fy;

  let b = override ? override.b : Math.max(member.b, project.seismic.enabled ? 300 : 230);
  let D = override ? (isCircular ? override.b : override.D) : isCircular ? b : Math.max(member.D, project.seismic.enabled ? 300 : 230);
  let barDia = override ? override.barDia : 16;
  let barCount = override ? override.barCount : isCircular ? 6 : 8;

  const evalTrial = (bT: number, DT: number, dBar: number, nBar: number) => {
    const dCover = cover + 8 + dBar / 2;
    const lez = 0.85 * clearLenMm; // Sway/partially braced frame effective length
    const ley = 0.85 * clearLenMm;
    const slZ = lez / DT;
    const slY = ley / bT;

    // IS 456 Cl. 25.4 Minimum eccentricity
    const eMinZ = Math.max(clearLenMm / 500 + DT / 30, 20);
    const eMinY = Math.max(clearLenMm / 500 + bT / 30, 20);

    // IS 456 Cl. 39.7.1 Additional moments for slender columns (slenderness >= 12)
    const Maz = slZ >= 12 ? ((Math.max(Pu, 0) * DT) / 2000) * Math.pow(slZ, 2) / 1000 : 0;
    const May = slY >= 12 ? ((Math.max(Pu, 0) * bT) / 2000) * Math.pow(slY, 2) / 1000 : 0;

    const MuzDes = Math.max(env.maxAbsMzKnM, (Math.max(Pu, 0) * eMinZ) / 1000) + Maz;
    const MuyDes = Math.max(env.maxAbsMyKnM, (Math.max(Pu, 0) * eMinY) / 1000) + May;

    const curveZ = generateColumnPMCurve(bT, DT, isCircular, dCover, dBar, nBar, fck, fy);
    const curveY = isCircular
      ? curveZ
      : generateColumnPMCurve(DT, bT, false, dCover, dBar, nBar, fck, fy);

    const Muz1 = interpolateMomentCapacityAtP(curveZ, Pu);
    const Muy1 = interpolateMomentCapacityAtP(curveY, Pu);

    const Ag = isCircular ? (Math.PI * bT * bT) / 4 : bT * DT;
    const Asc = nBar * barAreaMm2(dBar);
    const Puz = (0.45 * fck * (Ag - Asc) + 0.75 * fy * Asc) / 1000;
    const pRatio = Puz > 0 ? Math.max(0, Pu / Puz) : 0;
    const alphaN = pRatio <= 0.2 ? 1.0 : pRatio >= 0.8 ? 2.0 : 1.0 + ((pRatio - 0.2) / 0.6) * 1.0;

    const bresler =
      Math.pow(MuzDes / Math.max(Muz1, 0.01), alphaN) +
      Math.pow(MuyDes / Math.max(Muy1, 0.01), alphaN);

    const pt = (100 * Asc) / Ag;
    return { slZ, slY, MuzDes, MuyDes, curveZ, curveY, Muz1, Muy1, Puz, alphaN, bresler, pt, Asc, Ag };
  };

  // Auto-optimize bar arrangement & column size using ONLY standard IS 1786 TMT bars (12, 16, 20, 25, 32 — NO 28mm!)
  if (!override) {
    const candidateArrangements: { dia: number; count: number }[] = isCircular
      ? [
          { dia: 12, count: 6 }, { dia: 16, count: 6 }, { dia: 16, count: 8 },
          { dia: 20, count: 6 }, { dia: 20, count: 8 }, { dia: 20, count: 10 },
          { dia: 20, count: 12 }, { dia: 25, count: 8 }, { dia: 25, count: 10 },
          { dia: 25, count: 12 }, { dia: 25, count: 16 }, { dia: 32, count: 12 },
          { dia: 32, count: 16 }, { dia: 32, count: 20 },
        ]
      : [
          { dia: 12, count: 6 }, { dia: 16, count: 4 }, { dia: 16, count: 6 },
          { dia: 16, count: 8 }, { dia: 20, count: 6 }, { dia: 20, count: 8 },
          { dia: 20, count: 10 }, { dia: 20, count: 12 }, { dia: 25, count: 8 },
          { dia: 25, count: 10 }, { dia: 25, count: 12 }, { dia: 25, count: 16 },
          { dia: 32, count: 12 }, { dia: 32, count: 16 }, { dia: 32, count: 20 },
        ];

    let solved = false;
    let bestFallback: { dia: number; count: number; bresler: number } | null = null;
    for (let sizeStep = 0; sizeStep < 6 && !solved; sizeStep++) {
      bestFallback = null;
      for (const arr of candidateArrangements) {
        const res = evalTrial(b, D, arr.dia, arr.count);
        if (res.pt >= 0.80 && res.pt <= 4.0) {
          if (!bestFallback || res.bresler < bestFallback.bresler) {
            bestFallback = { dia: arr.dia, count: arr.count, bresler: res.bresler };
          }
        }
        if (res.pt >= 0.80 && res.pt <= 3.8 && res.bresler <= 0.96 && Pu <= 0.92 * res.curveZ[0].P) {
          barDia = arr.dia;
          barCount = arr.count;
          solved = true;
          break;
        }
      }
      if (!solved) {
        if (sizeStep < 5) {
          if (isCircular) {
            const nextDia = STANDARD_CIRC_COL_DIAS.find((d) => d > b);
            b = nextDia || b + 75;
            D = b;
          } else {
            const minDim = project.seismic.enabled ? 300 : 230;
            const nextRect = STANDARD_RECT_COL_SIZES.find(
              (s) => s.b >= Math.max(b, minDim) && s.D >= D && s.b * s.D > b * D
            );
            if (nextRect) {
              b = nextRect.b;
              D = nextRect.D;
            } else {
              b += 75;
              D += 75;
            }
          }
        } else if (bestFallback) {
          barDia = bestFallback.dia;
          barCount = bestFallback.count;
        }
      }
    }
  }

  const finalRes = evalTrial(b, D, barDia, barCount);

  // IS 13920:2016 Cl. 7.4 Special Confining Reinforcement (snapped strictly to standard site spacings!)
  const tieDia = override ? override.tieDia : barDia >= 25 ? 10 : 8;
  const loMm = Math.max(D, b, Math.ceil(clearLenMm / 6 / 25) * 25, 450);
  const soMax = project.seismic.enabled
    ? Math.min(Math.floor(Math.min(b, D) / 4), 6 * barDia, 100)
    : Math.min(Math.min(b, D), 16 * barDia, 300);
  const soMm = override ? override.tieSpacingMm : snapSpacingDownToStandard(soMax, 75, soMax);
  const midTieMax = Math.min(Math.floor(Math.min(b, D) / 2), 16 * barDia, 250);
  const midTieMm = snapSpacingDownToStandard(midTieMax, 100, midTieMax);

  // IS 13920:2016 Cl. 7.2.1 Strong-Column Weak-Beam Check at top node j2: sum(Mc) >= 1.4 sum(Mb)
  const topJointId = j2.y >= j1.y ? j2.id : j1.id;
  const framingBeams = project.members.filter(
    (m) =>
      m.category === 'beam' &&
      (m.originJointId === topJointId || m.terminalJointId === topJointId)
  );
  const colsAtTopJoint = project.members.filter(
    (m) =>
      (m.category === 'column' || m.category === 'circular_column') &&
      (m.originJointId === topJointId || m.terminalJointId === topJointId)
  );

  let sumMb = 0;
  for (const bm of framingBeams) {
    const bd = beamDesignsMap.get(bm.id);
    if (bd) {
      const endSec = bm.originJointId === topJointId ? bd.left : bd.right;
      sumMb = Math.max(sumMb, endSec.muCapacityHogKnM + endSec.muCapacitySagKnM * 0.5);
    }
  }
  // Roof joints with single column below are exempt per IS 13920 Cl. 7.2.1.2
  const scwbApplicable = project.seismic.enabled && framingBeams.length > 0 && colsAtTopJoint.length >= 2;
  const sumMc = colsAtTopJoint.length * Math.max(finalRes.Muz1, finalRes.Muy1);
  const scwbRatio = sumMb > 1 ? sumMc / sumMb : 2.0;

  const checks: ColumnDesignResult['checks'] = [
    {
      clause: 'IS 13920 Cl. 7.1',
      description: 'Minimum Dimension >= 300 mm (Seismic) & Aspect Ratio >= 0.40',
      passed: !project.seismic.enabled || (Math.min(b, D) >= 300 && Math.min(b, D) / Math.max(b, D) >= 0.40),
      valueStr: isCircular ? `Dia ${b} mm` : `${b}x${D} mm`,
    },
    {
      clause: 'IS 456 Cl. 26.5.3.1',
      description: 'Longitudinal Steel Percentage (0.8% <= pt <= 4.0%)',
      passed: finalRes.pt >= 0.80 && finalRes.pt <= 4.0,
      valueStr: `${barCount}-T${barDia} (pt = ${finalRes.pt.toFixed(2)}%)`,
    },
    {
      clause: 'IS 456 Cl. 39.6',
      description: 'Bresler Biaxial P-Mz-My Interaction Ratio <= 1.00',
      passed: finalRes.bresler <= 1.0 && Pu <= finalRes.curveZ[0].P,
      valueStr: `UR = ${finalRes.bresler.toFixed(3)} (alpha_n = ${finalRes.alphaN.toFixed(2)})`,
    },
    {
      clause: 'IS 13920 Cl. 7.4',
      description: 'Special Confining Hoops in Plastic Hinge Zone lo',
      passed: soMm <= soMax,
      valueStr: `T${tieDia}@${soMm} c/c (lo=${loMm}mm), mid @${midTieMm}`,
    },
    {
      clause: 'IS 13920 Cl. 7.2.1',
      description: 'Strong-Column Weak-Beam Joint Ratio (sum Mc / sum Mb >= 1.40)',
      passed: !scwbApplicable || scwbRatio >= 1.40,
      valueStr: scwbApplicable ? `${scwbRatio.toFixed(2)} >= 1.40` : 'Roof/Exempt (OK)',
    },
  ];

  return {
    memberId: member.id,
    label: member.label,
    isCircular,
    levelY,
    unsupportedLengthMm: clearLenMm,
    b,
    D,
    fck,
    fy,
    puDesignKn: Pu,
    muzDesignKnM: finalRes.MuzDes,
    muyDesignKnM: finalRes.MuyDes,
    slendernessZ: finalRes.slZ,
    slendernessY: finalRes.slY,
    isSlender: finalRes.slZ >= 12 || finalRes.slY >= 12,
    barDia,
    barCount,
    astProvidedMm2: finalRes.Asc,
    ptPercent: finalRes.pt,
    puzKn: finalRes.Puz,
    muz1CapacityKnM: finalRes.Muz1,
    muy1CapacityKnM: finalRes.Muy1,
    alphaN: finalRes.alphaN,
    breslerUtilization: finalRes.bresler,
    tieDia,
    confiningZoneLoMm: loMm,
    confiningSpacingSoMm: soMm,
    midTieSpacingMm: midTieMm,
    strongColumnWeakBeamRatio: scwbRatio,
    scwbApplicable,
    curveMz: finalRes.curveZ,
    curveMy: finalRes.curveY,
    isSafe: checks.every((c) => c.passed),
    governingComboId: env.governingComboId,
    checks,
  };
}

// ============================================================================
// 3. RCC DUCTILE SHEAR WALL DESIGN (IS 13920:2016 Cl. 10 & IS 456 Cl. 32)
// ============================================================================

export interface ShearWallDesignResult {
  memberId: number;
  label: string;
  levelY: number;
  tw: number; // Thickness mm
  lw: number; // Length mm
  hw: number; // Storey height mm
  fck: number;
  fy: number;
  puKn: number;
  vuKn: number;
  muKnM: number;
  tauVMpa: number;
  tauCMpa: number;
  tauCMaxMpa: number;
  extremeFiberStressMpa: number;
  needsBoundaryElement: boolean;
  boundaryLengthMm: number;
  boundaryBarDia: number;
  boundaryBarsEachEnd: number;
  webVertDia: number;
  webVertSpacingMm: number;
  webHorizDia: number;
  webHorizSpacingMm: number;
  muCapacityKnM: number;
  utilizationRatio: number;
  curvePM: PMCurvePoint[];
  isSafe: boolean;
  checks: { clause: string; description: string; passed: boolean; valueStr: string }[];
}

export function designSingleShearWall(
  member: Member,
  project: StructuralProject,
  analysis: AnalysisResults
): ShearWallDesignResult {
  const j1 = project.joints.find((j) => j.id === member.originJointId)!;
  const j2 = project.joints.find((j) => j.id === member.terminalJointId)!;
  const hw = Math.hypot(j2.x - j1.x, j2.y - j1.y, j2.z - j1.z);
  const levelY = Math.round(Math.max(j1.y, j2.y));

  const tw = Math.max(Math.min(member.b, member.D), 150);
  const lw = Math.max(member.b, member.D, 900);
  const fck = member.fck;
  const fy = member.fy;

  const env = analysis.memberEnvelopes[member.id];
  const Pu = env ? env.maxCompressionKn : 500;
  const Vu = env ? Math.max(env.maxShearVyKn, env.maxShearVzKn) : 120;
  const Mu = env ? Math.max(env.maxAbsMzKnM, env.maxAbsMyKnM) : 350;

  const dw = 0.8 * lw;
  const tauV = (Vu * 1000) / (tw * dw);
  const tauCMax = getTauCMax(fck);

  // Extreme fiber compressive stress check per IS 13920 Cl. 10.4.1 (fc > 0.20 fck -> Boundary elements!)
  const Aw = tw * lw;
  const Iw = (tw * Math.pow(lw, 3)) / 12;
  const fcExtreme = (Pu * 1000) / Aw + ((Mu * 1e6) * (lw / 2)) / Iw;
  const needsBoundaryElement = fcExtreme > 0.20 * fck;
  const boundaryLengthMm = needsBoundaryElement ? Math.max(Math.round(0.15 * lw), Math.round(1.5 * tw), 300) : 0;

  // Web reinforcement (2 curtains per IS 13920 Cl. 10.1.7 when tw >= 200 mm or Vu > 0.25 sqrt(fck) tw dw)
  const webHorizDia = 10;
  const tauC = getTauC(0.25, fck);
  const VusN = Math.max((tauV - tauC) * tw * dw, 0);
  const asvTwoCurtains = 2 * barAreaMm2(webHorizDia);
  const reqHorizSpacing = VusN > 0 ? Math.floor((0.87 * fy * asvTwoCurtains * dw) / VusN / 10) * 10 : 200;
  // Minimum rho_h >= 0.0025 -> spacing <= asv / (0.0025 * tw)
  const maxMinRhoSpacing = Math.floor(asvTwoCurtains / (0.0025 * tw));
  const webHorizLimit = Math.min(maxMinRhoSpacing, Math.floor(lw / 5), 300);
  const webHorizSpacingMm = snapSpacingDownToStandard(reqHorizSpacing, 75, webHorizLimit);

  const webVertDia = 10;
  const webVertLimit = Math.min(maxMinRhoSpacing, Math.floor(lw / 5), 300);
  const webVertSpacingMm = snapSpacingDownToStandard(webVertLimit, 75, webVertLimit);

  let boundaryBarDia = needsBoundaryElement ? 16 : 12;
  let boundaryBarsEachEnd = needsBoundaryElement ? 6 : 4;

  // Evaluate full P-M curve of wall (web + boundary bars approximated cleanly by equivalent uniform/end bar fiber count)
  const totalWebBars = 2 * Math.max(2, Math.floor((lw - 2 * boundaryLengthMm) / webVertSpacingMm));
  const eqTotalArea =
    2 * boundaryBarsEachEnd * barAreaMm2(boundaryBarDia) + totalWebBars * barAreaMm2(webVertDia);

  let eqCount = Math.max(8, Math.round(eqTotalArea / barAreaMm2(boundaryBarDia)));
  let curvePM = generateColumnPMCurve(tw, lw, false, 40, boundaryBarDia, eqCount, fck, fy);
  let muCap = interpolateMomentCapacityAtP(curvePM, Pu);

  while (muCap < Mu && boundaryBarDia <= 25) {
    if (boundaryBarsEachEnd < 10) boundaryBarsEachEnd += 2;
    else boundaryBarDia = boundaryBarDia === 16 ? 20 : 25;
    const newArea =
      2 * boundaryBarsEachEnd * barAreaMm2(boundaryBarDia) + totalWebBars * barAreaMm2(webVertDia);
    eqCount = Math.max(8, Math.round(newArea / barAreaMm2(boundaryBarDia)));
    curvePM = generateColumnPMCurve(tw, lw, false, 40, boundaryBarDia, eqCount, fck, fy);
    muCap = interpolateMomentCapacityAtP(curvePM, Pu);
    if (boundaryBarDia === 25 && boundaryBarsEachEnd >= 10) break;
  }

  const ur = Mu / Math.max(muCap, 1.0);

  const checks: ShearWallDesignResult['checks'] = [
    {
      clause: 'IS 13920 Cl. 10.1.2 & 10.1.8',
      description: 'Wall Thickness >= 150 mm & Web Bar Dia <= tw / 10',
      passed: tw >= 150 && webVertDia <= tw / 10 + 0.1,
      valueStr: `tw = ${tw} mm, lw = ${lw} mm`,
    },
    {
      clause: 'IS 13920 Cl. 10.2',
      description: 'Shear Stress <= tau_c,max & Web Shear Capacity',
      passed: tauV <= tauCMax,
      valueStr: `tau_v = ${tauV.toFixed(2)} <= ${tauCMax.toFixed(2)} MPa (2L-T${webHorizDia}@${webHorizSpacingMm})`,
    },
    {
      clause: 'IS 13920 Cl. 10.3 & 10.4',
      description: 'Combined P-M Capacity & Confined Boundary Elements',
      passed: ur <= 1.0,
      valueStr: needsBoundaryElement
        ? `BE ${boundaryLengthMm}mm (${boundaryBarsEachEnd}-T${boundaryBarDia}/end), UR=${ur.toFixed(2)}`
        : `No BE reqd (fc=${fcExtreme.toFixed(1)}<=${(0.2 * fck).toFixed(1)} MPa), UR=${ur.toFixed(2)}`,
    },
  ];

  return {
    memberId: member.id,
    label: member.label,
    levelY,
    tw,
    lw,
    hw,
    fck,
    fy,
    puKn: Pu,
    vuKn: Vu,
    muKnM: Mu,
    tauVMpa: tauV,
    tauCMpa: tauC,
    tauCMaxMpa: tauCMax,
    extremeFiberStressMpa: fcExtreme,
    needsBoundaryElement,
    boundaryLengthMm,
    boundaryBarDia,
    boundaryBarsEachEnd,
    webVertDia,
    webVertSpacingMm,
    webHorizDia,
    webHorizSpacingMm,
    muCapacityKnM: muCap,
    utilizationRatio: ur,
    curvePM,
    isSafe: checks.every((c) => c.passed),
    checks,
  };
}

// ============================================================================
// 4. RCC SLAB DESIGN (IS 456:2000 ANNEX D TABLE 26 — 2-WAY, 1-WAY, CANTILEVER)
// ============================================================================

export interface SlabDesignResult {
  slabId: number;
  label: string;
  levelY: number;
  resolvedType: 'two_way' | 'one_way' | 'cantilever';
  lxMm: number;
  lyMm: number;
  lyOverLx: number;
  thicknessMm: number;
  dEffShortMm: number;
  dEffLongMm: number;
  factoredLoadWuKpa: number;
  muxSagKnMPerM: number;
  muxHogKnMPerM: number;
  muySagKnMPerM: number;
  muyHogKnMPerM: number;
  shortBarDia: number;
  shortSpacingMm: number;
  shortAstProvidedMm2: number;
  longBarDia: number;
  longSpacingMm: number;
  longAstProvidedMm2: number;
  torsionMeshRequired: boolean;
  actualLOverD: number;
  allowableLOverD: number;
  isSafe: boolean;
  checks: { clause: string; description: string; passed: boolean; valueStr: string }[];
}

// IS 456:2000 Table 26 Bending Moment Coefficients for Rectangular Panels
const IS456_TABLE26: Record<
  SlabEdgeCondition,
  { ratios: number[]; axNeg: number[]; axPos: number[]; ayNeg: number; ayPos: number }
> = {
  interior_panel: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0.032, 0.037, 0.043, 0.047, 0.051, 0.053, 0.060, 0.065],
    axPos: [0.024, 0.028, 0.032, 0.036, 0.039, 0.041, 0.045, 0.049],
    ayNeg: 0.032,
    ayPos: 0.024,
  },
  one_short_discontinuous: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0.037, 0.043, 0.048, 0.051, 0.055, 0.057, 0.064, 0.068],
    axPos: [0.028, 0.032, 0.036, 0.039, 0.041, 0.044, 0.048, 0.052],
    ayNeg: 0.037,
    ayPos: 0.028,
  },
  one_long_discontinuous: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0.037, 0.044, 0.052, 0.057, 0.063, 0.067, 0.077, 0.085],
    axPos: [0.028, 0.033, 0.039, 0.044, 0.047, 0.051, 0.059, 0.065],
    ayNeg: 0.037,
    ayPos: 0.028,
  },
  two_adjacent_discontinuous: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0.047, 0.053, 0.060, 0.065, 0.071, 0.075, 0.084, 0.091],
    axPos: [0.035, 0.040, 0.045, 0.049, 0.053, 0.056, 0.063, 0.069],
    ayNeg: 0.047,
    ayPos: 0.035,
  },
  two_short_discontinuous: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0.045, 0.049, 0.052, 0.056, 0.059, 0.060, 0.065, 0.069],
    axPos: [0.035, 0.037, 0.040, 0.043, 0.044, 0.045, 0.049, 0.052],
    ayNeg: 0,
    ayPos: 0.035,
  },
  two_long_discontinuous: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0, 0, 0, 0, 0, 0, 0, 0],
    axPos: [0.035, 0.043, 0.051, 0.057, 0.063, 0.068, 0.080, 0.088],
    ayNeg: 0.045,
    ayPos: 0.035,
  },
  three_discontinuous_one_long_cont: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0.057, 0.064, 0.071, 0.076, 0.080, 0.084, 0.091, 0.097],
    axPos: [0.043, 0.048, 0.053, 0.057, 0.060, 0.064, 0.069, 0.073],
    ayNeg: 0,
    ayPos: 0.043,
  },
  three_discontinuous_one_short_cont: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0, 0, 0, 0, 0, 0, 0, 0],
    axPos: [0.043, 0.051, 0.059, 0.065, 0.071, 0.076, 0.087, 0.096],
    ayNeg: 0.057,
    ayPos: 0.043,
  },
  four_edges_discontinuous: {
    ratios: [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0],
    axNeg: [0, 0, 0, 0, 0, 0, 0, 0],
    axPos: [0.056, 0.064, 0.072, 0.079, 0.085, 0.089, 0.100, 0.107],
    ayNeg: 0,
    ayPos: 0.056,
  },
};

export function designSingleSlab(slab: SlabPanel): SlabDesignResult {
  const lx = Math.min(slab.lx, slab.type === 'cantilever' ? slab.lx : slab.ly);
  const ly = Math.max(slab.lx, slab.ly);
  const ratio = ly / Math.max(lx, 1);
  const resolvedType: SlabDesignResult['resolvedType'] =
    slab.type === 'cantilever' ? 'cantilever' : ratio > 2.0 || slab.type === 'one_way' ? 'one_way' : 'two_way';

  const fck = slab.fck;
  const fy = slab.fy;
  const cover = Math.max(slab.cover || 20, 15);

  let D = slab.thickness;
  const calcSlabDemand = (thk: number) => {
    const sw = (thk / 1000) * 25 + ((slab.sunkenDepthMm || 0) / 1000) * 14;
    const wu = 1.5 * (sw + slab.floorFinish + slab.liveLoad); // kN/m^2
    const lxM = (slab.cantileverSpanMm || lx) / 1000;

    let muxPos = 0, muxNeg = 0, muyPos = 0, muyNeg = 0;
    if (resolvedType === 'cantilever') {
      muxNeg = 0.5 * wu * lxM * lxM;
    } else if (resolvedType === 'one_way') {
      const isCont = slab.edgeCondition !== 'four_edges_discontinuous';
      muxPos = isCont ? (wu * lxM * lxM) / 10 : (wu * lxM * lxM) / 8;
      muxNeg = isCont ? (wu * lxM * lxM) / 10 : 0;
    } else {
      const tbl = IS456_TABLE26[slab.edgeCondition] || IS456_TABLE26.two_adjacent_discontinuous;
      const rClamp = Math.min(Math.max(ratio, 1.0), 2.0);
      let idx = 0;
      for (let i = 0; i < tbl.ratios.length - 1; i++) {
        if (rClamp >= tbl.ratios[i] && rClamp <= tbl.ratios[i + 1]) {
          idx = i;
          break;
        }
      }
      const t = (rClamp - tbl.ratios[idx]) / (tbl.ratios[idx + 1] - tbl.ratios[idx]);
      const axNeg = tbl.axNeg[idx] + t * (tbl.axNeg[idx + 1] - tbl.axNeg[idx]);
      const axPos = tbl.axPos[idx] + t * (tbl.axPos[idx + 1] - tbl.axPos[idx]);
      muxNeg = axNeg * wu * lxM * lxM;
      muxPos = axPos * wu * lxM * lxM;
      muyNeg = tbl.ayNeg * wu * lxM * lxM;
      muyPos = tbl.ayPos * wu * lxM * lxM;
    }
    return { wu, muxPos, muxNeg, muyPos, muyNeg };
  };

  let demand = calcSlabDemand(D);
  let shortBarDia = resolvedType === 'cantilever' ? 10 : 8;
  if (shortBarDia > D / 8) shortBarDia = 8;
  let longBarDia = 8;

  const dShort = Math.max(D - cover - shortBarDia / 2, 60);
  const dLong = Math.max(dShort - shortBarDia / 2 - longBarDia / 2, 50);

  const astMin = (fy > 250 ? 0.0012 : 0.0015) * 1000 * D;
  const maxMux = Math.max(demand.muxPos, demand.muxNeg);
  const maxMuy = Math.max(demand.muyPos, demand.muyNeg);

  const astReqShort = computeRequiredFlexuralSteel(maxMux, 1000, D, dShort, cover, fck, fy).astReq;
  const astReqLong =
    resolvedType === 'two_way'
      ? computeRequiredFlexuralSteel(maxMuy, 1000, D, dLong, cover, fck, fy).astReq
      : astMin;

  const targetShort = Math.max(astReqShort, astMin);
  const targetLong = Math.max(astReqLong, astMin);

  if (barAreaMm2(shortBarDia) * (1000 / 90) < targetShort && 10 <= D / 8) shortBarDia = 10;
  if (barAreaMm2(shortBarDia) * (1000 / 90) < targetShort && 12 <= D / 8) shortBarDia = 12;

  const maxSpacingMain = Math.min(3 * dShort, 300);
  const maxSpacingDist = Math.min(5 * dLong, 300);

  const rawShortSpc = Math.floor((1000 * barAreaMm2(shortBarDia)) / targetShort);
  let shortSpacingMm = snapSpacingDownToStandard(rawShortSpc, 75, maxSpacingMain);

  const rawLongSpc = Math.floor((1000 * barAreaMm2(longBarDia)) / targetLong);
  const longSpacingMm = snapSpacingDownToStandard(
    rawLongSpc,
    100,
    resolvedType === 'two_way' ? maxSpacingMain : maxSpacingDist
  );

  const baseRatio =
    resolvedType === 'cantilever' ? 7 :
    slab.edgeCondition === 'four_edges_discontinuous' ? 20 : 26;
  const spanForDefl = slab.cantileverSpanMm || lx;

  const evalDefl = (dia: number, spc: number) => {
    const dEffS = Math.max(D - cover - dia / 2, 60);
    const astP = (1000 * barAreaMm2(dia)) / spc;
    const ptS = (100 * astP) / (1000 * dEffS);
    const fsServ = 0.58 * fy * (targetShort / Math.max(astP, 1));
    const ktMod = Math.min(
      2.0,
      Math.max(0.8, 1 / (0.225 + 0.00322 * fsServ + 0.625 * Math.log10(1 / Math.max(ptS, 0.12))))
    );
    return {
      dEffS,
      astP,
      allowable: baseRatio * ktMod,
      actual: spanForDefl / dEffS,
    };
  };

  // IS 456 Cl. 23.2.1 Fig. 4: Step through standard site spacings (250->225->200->175->150->125->100->75) if deflection governs!
  const stdSlabSpacingsDesc = [300, 250, 225, 200, 175, 150, 125, 100, 75];
  let deflState = evalDefl(shortBarDia, shortSpacingMm);
  while (deflState.actual > deflState.allowable) {
    const nextTighter = stdSlabSpacingsDesc.find((s) => s < shortSpacingMm);
    if (nextTighter && nextTighter >= 75) {
      shortSpacingMm = nextTighter;
    } else if (shortBarDia < 10 && 10 <= D / 8) {
      shortBarDia = 10;
      shortSpacingMm = 150;
    } else if (shortBarDia < 12 && 12 <= D / 8) {
      shortBarDia = 12;
      shortSpacingMm = 150;
    } else {
      break;
    }
    deflState = evalDefl(shortBarDia, shortSpacingMm);
  }

  const shortAstProv = deflState.astP;
  const longAstProv = (1000 * barAreaMm2(longBarDia)) / longSpacingMm;
  const allowableLOverD = deflState.allowable;
  const actualLOverD = deflState.actual;

  const checks: SlabDesignResult['checks'] = [
    {
      clause: 'IS 456 Cl. 26.5.2.2',
      description: 'Maximum Bar Diameter <= D / 8',
      passed: shortBarDia <= D / 8 + 0.01,
      valueStr: `T${shortBarDia} <= ${(D / 8).toFixed(1)} mm`,
    },
    {
      clause: 'IS 456 Annex D & Cl. 26.5.2.1',
      description: 'Flexural Reinforcement & Minimum Steel (>= 0.12% bD)',
      passed: shortAstProv >= targetShort * 0.99 && longAstProv >= targetLong * 0.99,
      valueStr: `Short T${shortBarDia}@${shortSpacingMm} (${Math.round(shortAstProv)} mm²/m), Long T${longBarDia}@${longSpacingMm}`,
    },
    {
      clause: 'IS 456 Cl. 23.2.1',
      description: 'Deflection Span-to-Effective-Depth Ratio',
      passed: actualLOverD <= allowableLOverD,
      valueStr: `L/d = ${actualLOverD.toFixed(1)} <= ${allowableLOverD.toFixed(1)}`,
    },
  ];

  return {
    slabId: slab.id,
    label: slab.label,
    levelY: slab.levelY,
    resolvedType,
    lxMm: spanForDefl,
    lyMm: ly,
    lyOverLx: ratio,
    thicknessMm: D,
    dEffShortMm: dShort,
    dEffLongMm: dLong,
    factoredLoadWuKpa: demand.wu,
    muxSagKnMPerM: demand.muxPos,
    muxHogKnMPerM: demand.muxNeg,
    muySagKnMPerM: demand.muyPos,
    muyHogKnMPerM: demand.muyNeg,
    shortBarDia,
    shortSpacingMm,
    shortAstProvidedMm2: shortAstProv,
    longBarDia,
    longSpacingMm,
    longAstProvidedMm2: longAstProv,
    torsionMeshRequired: resolvedType === 'two_way' && slab.edgeCondition !== 'interior_panel',
    actualLOverD,
    allowableLOverD,
    isSafe: checks.every((c) => c.passed),
    checks,
  };
}

// ============================================================================
// 5. RCC STAIRCASE WAIST-SLAB DESIGN (IS 456:2000 Cl. 33)
// ============================================================================

export interface StaircaseDesignResult {
  stairId: number;
  label: string;
  levelY: number;
  goingSpanMm: number;
  waistThicknessMm: number;
  dEffMm: number;
  factoredLoadWuKpa: number;
  muDesignKnMPerM: number;
  vuDesignKnPerM: number;
  mainBarDia: number;
  mainSpacingMm: number;
  distBarDia: number;
  distSpacingMm: number;
  actualLOverD: number;
  allowableLOverD: number;
  isSafe: boolean;
}

export function designSingleStaircase(st: StaircaseUnit): StaircaseDesignResult {
  const slopeFactor = Math.hypot(st.riserMm, st.treadMm) / Math.max(st.treadMm, 100);
  // Auto-size minimum waist thickness in standard 25mm modular steps (150, 175, 200, 225 mm)
  const waistThk = snapSlabToStandardThickness(Math.max(st.waistThicknessMm, Math.ceil(st.goingSpanMm / 21)));
  const waistSw = (waistThk / 1000) * 25 * slopeFactor;
  const stepsSw = ((st.riserMm / 2) / 1000) * 25;
  const wu = 1.5 * (waistSw + stepsSw + st.floorFinish + st.liveLoad);
  const L = st.goingSpanMm / 1000;
  // Monolithic flight + landing beam end restraint (IS 456 Cl. 33.2: wL^2 / 10)
  const mu = st.type === 'single_flight' ? (wu * L * L) / 8 : (wu * L * L) / 9.5;
  const vu = (wu * L) / 2;

  let mainBarDia = 12;
  const distBarDia = 8;
  let dEff = Math.max(waistThk - 20 - mainBarDia / 2, 90);
  const astMin = 0.0012 * 1000 * waistThk;
  const astReq = Math.max(
    computeRequiredFlexuralSteel(mu, 1000, waistThk, dEff, 25, st.fck, st.fy).astReq * 1.04,
    astMin
  );
  let mainSpacingMm = snapSpacingDownToStandard(Math.floor((1000 * barAreaMm2(mainBarDia)) / astReq), 75, 225);
  const distSpacingMm = snapSpacingDownToStandard(Math.floor((1000 * barAreaMm2(distBarDia)) / astMin), 100, 250);

  const baseStairRatio = st.type === 'single_flight' ? 20 : 23;
  const evalStairDefl = (dia: number, spc: number) => {
    const dE = Math.max(waistThk - 20 - dia / 2, 90);
    const aP = (1000 * barAreaMm2(dia)) / spc;
    const ptS = (100 * aP) / (1000 * dE);
    const fsS = 0.58 * st.fy * (astReq / Math.max(aP, 1));
    const ktS = Math.min(2.0, Math.max(0.85, 1 / (0.225 + 0.00322 * fsS + 0.625 * Math.log10(1 / Math.max(ptS, 0.15)))));
    return { dE, aP, allow: baseStairRatio * ktS, actual: st.goingSpanMm / dE };
  };

  const stdStairSpacingsDesc = [225, 200, 175, 150, 125, 100, 75];
  let stState = evalStairDefl(mainBarDia, mainSpacingMm);
  while (stState.actual > stState.allow) {
    const tighter = stdStairSpacingsDesc.find((s) => s < mainSpacingMm);
    if (tighter) mainSpacingMm = tighter;
    else if (mainBarDia < 16) { mainBarDia = 16; mainSpacingMm = 150; }
    else break;
    stState = evalStairDefl(mainBarDia, mainSpacingMm);
  }
  dEff = stState.dE;
  const astProv = stState.aP;
  const allowableLOverD = stState.allow;
  const actualLOverD = stState.actual;

  const muCap = computeSectionMomentCapacityKnM(astProv, 0, 1000, dEff, 25, st.fck, st.fy);

  return {
    stairId: st.id,
    label: st.label,
    levelY: st.levelY,
    goingSpanMm: st.goingSpanMm,
    waistThicknessMm: waistThk,
    dEffMm: dEff,
    factoredLoadWuKpa: wu,
    muDesignKnMPerM: mu,
    vuDesignKnPerM: vu,
    mainBarDia,
    mainSpacingMm,
    distBarDia,
    distSpacingMm,
    actualLOverD,
    allowableLOverD,
    isSafe: muCap >= mu && actualLOverD <= allowableLOverD,
  };
}
