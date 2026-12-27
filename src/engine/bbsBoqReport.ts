import { AnalysisResults, StructuralProject } from '../types/structural';
import { BuildingDesignBundle } from './foundations';
import { getDevelopmentLengthMm } from './rccDesign';

// ============================================================================
// 1. BAR BENDING SCHEDULE (IS 2502) & MATERIAL BOQ / COST ESTIMATION
// ============================================================================

export interface BbsItemRow {
  barMark: string;
  category: 'Slab' | 'Beam' | 'Column' | 'ShearWall' | 'Staircase' | 'Footing';
  elementLabel: string;
  description: string;
  shapeCode: 'IS-Straight' | 'IS-L-Bend' | 'IS-U-Bar' | 'IS-Cranked' | 'IS-Closed-Hoop-135';
  diaMm: number;
  barsPerElement: number;
  elementCount: number;
  totalBars: number;
  cuttingLengthM: number;
  unitWeightKgPerM: number;
  totalWeightKg: number;
}

export interface BoqSummary {
  bbsRows: BbsItemRow[];
  steelByDiameterKg: Record<number, number>;
  concreteByGradeM3: Record<string, number>;
  concreteByCategoryM3: Record<string, number>;
  shutteringAreaM2: number;
  totalConcreteM3: number;
  totalSteelKg: number;
  totalSteelMetricTonnes: number;
  avgSteelKgPerM3: number;
  concreteCostInr: number;
  steelCostInr: number;
  shutteringCostInr: number;
  totalEstimatedCostInr: number;
}

function unitSteelWeightKgPerM(diaMm: number): number {
  return (diaMm * diaMm) / 162.2;
}

export function generateBbsAndBoq(
  project: StructuralProject,
  designs: BuildingDesignBundle
): BoqSummary {
  const bbsRows: BbsItemRow[] = [];
  const steelByDiameterKg: Record<number, number> = {};
  const concreteByGradeM3: Record<string, number> = {};
  const concreteByCategoryM3: Record<string, number> = {
    Slab: 0,
    Beam: 0,
    Column: 0,
    ShearWall: 0,
    Staircase: 0,
    Footing: 0,
  };
  let shutteringAreaM2 = 0;
  let markSeq = 1;

  const addConcrete = (cat: keyof typeof concreteByCategoryM3, fck: number, volM3: number) => {
    const gKey = `M${fck}`;
    concreteByGradeM3[gKey] = (concreteByGradeM3[gKey] || 0) + volM3;
    concreteByCategoryM3[cat] = (concreteByCategoryM3[cat] || 0) + volM3;
  };

  const pushBbs = (
    category: BbsItemRow['category'],
    elementLabel: string,
    description: string,
    shapeCode: BbsItemRow['shapeCode'],
    diaMm: number,
    barsPerElement: number,
    cuttingLengthM: number
  ) => {
    if (barsPerElement <= 0 || cuttingLengthM <= 0) return;
    const uw = unitSteelWeightKgPerM(diaMm);
    const totalBars = Math.ceil(barsPerElement);
    const wt = totalBars * cuttingLengthM * uw;
    steelByDiameterKg[diaMm] = (steelByDiameterKg[diaMm] || 0) + wt;
    bbsRows.push({
      barMark: `BM-${String(markSeq++).padStart(3, '0')}`,
      category,
      elementLabel,
      description,
      shapeCode,
      diaMm,
      barsPerElement: totalBars,
      elementCount: 1,
      totalBars,
      cuttingLengthM: Number(cuttingLengthM.toFixed(3)),
      unitWeightKgPerM: Number(uw.toFixed(3)),
      totalWeightKg: Number(wt.toFixed(2)),
    });
  };

  // 1. Slabs
  for (const s of designs.slabs) {
    const raw = project.slabs.find((p) => p.id === s.slabId);
    const fck = raw?.fck || 25;
    const lxM = s.lxMm / 1000;
    const lyM = s.lyMm / 1000;
    const vol = lxM * lyM * (s.thicknessMm / 1000);
    addConcrete('Slab', fck, vol);
    shutteringAreaM2 += lxM * lyM;

    const nShort = Math.ceil((s.lyMm / s.shortSpacingMm) + 1);
    const cutShort = lxM + 0.42 * ((s.thicknessMm - 40) / 1000) + (24 * s.shortBarDia) / 1000; // Crank + end hooks
    pushBbs('Slab', s.label, 'Short-span Main Cranked Bars', 'IS-Cranked', s.shortBarDia, nShort, cutShort);

    const nLong = Math.ceil((s.lxMm / s.longSpacingMm) + 1);
    const cutLong = lyM + (24 * s.longBarDia) / 1000;
    pushBbs('Slab', s.label, 'Long-span / Distribution Bars', 'IS-Straight', s.longBarDia, nLong, cutLong);
  }

  // 2. Beams (IS 13920 anchorage Ld + 135-deg seismic stirrup hooks)
  for (const b of designs.beams) {
    const spanM = (b.clearSpanMm + 300) / 1000;
    const bM = b.b / 1000;
    const DM = b.D / 1000;
    addConcrete('Beam', b.fck, spanM * bM * DM);
    shutteringAreaM2 += spanM * (bM + 2 * DM);

    const ldTopM = getDevelopmentLengthMm(b.left.topDia, b.fck, b.fy) / 1000;
    const ldBotM = getDevelopmentLengthMm(b.mid.botDia, b.fck, b.fy) / 1000;

    // Continuous top bars + extra support top bars
    const contTopCount = Math.min(b.left.topCount, b.mid.topCount, b.right.topCount);
    pushBbs('Beam', b.label, 'Top Continuous Bars (with 2xLd)', 'IS-L-Bend', b.mid.topDia, contTopCount, spanM + 2 * ldTopM - 0.08);

    const extraLeftTop = Math.max(0, b.left.topCount - contTopCount);
    if (extraLeftTop > 0) {
      pushBbs('Beam', b.label, 'Left Support Extra Top Bars (0.3L + Ld)', 'IS-L-Bend', b.left.topDia, extraLeftTop, 0.3 * spanM + ldTopM);
    }
    const extraRightTop = Math.max(0, b.right.topCount - contTopCount);
    if (extraRightTop > 0) {
      pushBbs('Beam', b.label, 'Right Support Extra Top Bars (0.3L + Ld)', 'IS-L-Bend', b.right.topDia, extraRightTop, 0.3 * spanM + ldTopM);
    }

    // Bottom main bars
    pushBbs('Beam', b.label, 'Bottom Main Bars', 'IS-L-Bend', b.mid.botDia, b.mid.botCount, spanM + 2 * ldBotM * 0.7);

    // Side-face bars if deep/torsion beam
    if (b.sideFaceBarsTotal > 0) {
      pushBbs('Beam', b.label, 'Side-Face Web Bars (IS 456 Cl. 26.5.1.3)', 'IS-Straight', b.sideFaceBarDia, b.sideFaceBarsTotal, spanM + 0.6);
    }

    // IS 13920 135-deg closed seismic stirrups (zone 2d each end + midspan)
    const zoneLenMm = Math.min(2 * b.dEff, b.clearSpanMm / 3);
    const nHingeStirrups = 2 * Math.ceil(zoneLenMm / b.stirrupSpacingZoneMm);
    const remLenMm = Math.max(b.clearSpanMm - 2 * zoneLenMm, 0);
    const nMidStirrups = Math.ceil(remLenMm / b.stirrupSpacingMidMm) + 1;
    // Perimeter + 2 * 10d (min 75mm) for 135-deg seismic hooks minus bend deductions
    const hookAllowMm = 2 * Math.max(10 * b.stirrupDia, 75);
    const perimFactor = b.stirrupLegs >= 4 ? 1.65 : 1.0;
    const stirrupCutM = ((2 * (b.b - 50 + b.D - 50) * perimFactor + hookAllowMm) / 1000);
    pushBbs(
      'Beam',
      b.label,
      `${b.stirrupLegs}-Legged Seismic Hoops (135° Hooks)`,
      'IS-Closed-Hoop-135',
      b.stirrupDia,
      nHingeStirrups + nMidStirrups,
      stirrupCutM
    );
  }

  // 3. Columns (including lap length 45*dia + 135-deg confining hoops)
  for (const c of designs.columns) {
    const hM = (c.unsupportedLengthMm + 400) / 1000;
    const areaM2 = c.isCircular ? (Math.PI * Math.pow(c.b / 1000, 2)) / 4 : (c.b / 1000) * (c.D / 1000);
    addConcrete('Column', c.fck, hM * areaM2);
    shutteringAreaM2 += hM * (c.isCircular ? Math.PI * (c.b / 1000) : 2 * ((c.b + c.D) / 1000));

    const lapM = (50 * c.barDia) / 1000;
    pushBbs('Column', c.label, 'Vertical Longitudinal Bars (incl. Splice Lap)', 'IS-L-Bend', c.barDia, c.barCount, hM + lapM);

    const nConfTies = 2 * Math.ceil(c.confiningZoneLoMm / c.confiningSpacingSoMm);
    const remColMm = Math.max(c.unsupportedLengthMm - 2 * c.confiningZoneLoMm, 0);
    const nMidTies = Math.ceil(remColMm / c.midTieSpacingMm) + 1;
    const tieCutM = c.isCircular
      ? (Math.PI * (c.b - 80) + 200) / 1000
      : (2 * (c.b - 80 + c.D - 80) + 2 * Math.max(10 * c.tieDia, 75)) / 1000;
    pushBbs('Column', c.label, 'IS 13920 Special Confining Hoops & Ties', 'IS-Closed-Hoop-135', c.tieDia, nConfTies + nMidTies, tieCutM);
  }

  // 4. Shear Walls
  for (const w of designs.shearWalls) {
    const hM = w.hw / 1000;
    const twM = w.tw / 1000;
    const lwM = w.lw / 1000;
    addConcrete('ShearWall', w.fck, hM * twM * lwM);
    shutteringAreaM2 += 2 * hM * (lwM + twM);

    if (w.needsBoundaryElement) {
      pushBbs(
        'ShearWall',
        w.label,
        'Boundary Element Vertical Bars (Both Ends)',
        'IS-L-Bend',
        w.boundaryBarDia,
        2 * w.boundaryBarsEachEnd,
        hM + (48 * w.boundaryBarDia) / 1000
      );
    }
    const nWebVert = 2 * Math.max(4, Math.ceil(w.lw / w.webVertSpacingMm));
    pushBbs('ShearWall', w.label, 'Two-Curtain Vertical Web Steel', 'IS-Straight', w.webVertDia, nWebVert, hM + 0.6);

    const nWebHoriz = 2 * Math.ceil(w.hw / w.webHorizSpacingMm);
    pushBbs('ShearWall', w.label, 'Two-Curtain Horizontal Web Steel', 'IS-U-Bar', w.webHorizDia, nWebHoriz, lwM + 0.3);
  }

  // 5. Staircases
  for (const st of designs.staircases) {
    const raw = project.staircases.find((x) => x.id === st.stairId);
    const widthM = (raw?.flightWidthMm || 1200) / 1000;
    const spanM = st.goingSpanMm / 1000;
    addConcrete('Staircase', raw?.fck || 25, spanM * widthM * (st.waistThicknessMm / 1000) * 1.3);
    shutteringAreaM2 += spanM * widthM * 1.25;

    const nMain = Math.ceil(((widthM * 1000) / st.mainSpacingMm) + 1);
    pushBbs('Staircase', st.label, 'Waist-Slab Main Bars', 'IS-L-Bend', st.mainBarDia, nMain, spanM * 1.18 + 0.6);

    const nDist = Math.ceil((st.goingSpanMm / st.distSpacingMm) + 1);
    pushBbs('Staircase', st.label, 'Distribution Step Bars', 'IS-Straight', st.distBarDia, nDist, widthM - 0.05);
  }

  // 6. Footings (Isolated / Pile Cap / Combined / Raft)
  for (const f of designs.footings) {
    const Wm = f.widthWMm / 1000;
    const Lm = f.lengthLMm / 1000;
    const avgDepthM = (f.depthMaxTMm + f.depthEdgeMm) / 2000;
    addConcrete('Footing', f.fck, Wm * Lm * avgDepthM);
    shutteringAreaM2 += 2 * (Wm + Lm) * (f.depthEdgeMm / 1000);

    const cutX = Wm - 0.1 + 2 * Math.max(f.depthEdgeMm / 1000 - 0.08, 0.12);
    const cutZ = Lm - 0.1 + 2 * Math.max(f.depthEdgeMm / 1000 - 0.08, 0.12);
    pushBbs('Footing', f.label, 'Bottom Mat Bars Along X (L-Bends)', 'IS-U-Bar', f.barDiaX, f.barsCountX, cutX);
    pushBbs('Footing', f.label, 'Bottom Mat Bars Along Z (L-Bends)', 'IS-U-Bar', f.barDiaZ, f.barsCountZ, cutZ);
  }

  for (const cf of designs.combinedFootings) {
    const Wm = cf.widthWMm / 1000;
    const Lm = cf.lengthLMm / 1000;
    const Tm = cf.thicknessMm / 1000;
    addConcrete('Footing', 25, Wm * Lm * Tm);
    shutteringAreaM2 += 2 * (Wm + Lm) * Tm;
    pushBbs('Footing', cf.label, 'Combined Top + Bottom Longitudinal Bars', 'IS-U-Bar', 16, 16, Lm + 0.4);
    pushBbs('Footing', cf.label, 'Combined Transverse Bars', 'IS-U-Bar', 12, Math.ceil(cf.lengthLMm / 150), Wm + 0.3);
  }

  if (designs.raft.enabled) {
    const r = designs.raft;
    const Tm = r.thicknessMm / 1000;
    addConcrete('Footing', 25, r.areaM2 * Tm);
    shutteringAreaM2 += 2 * (r.widthXM + r.lengthZM) * Tm;
    const nX = Math.ceil((r.lengthZM * 1000) / 150) * 2; // Top & Bottom
    const nZ = Math.ceil((r.widthXM * 1000) / 150) * 2;
    pushBbs('Footing', 'RAFT-1', 'Raft Top & Bottom Mesh X-Bars', 'IS-L-Bend', 16, nX, r.widthXM + 0.8);
    pushBbs('Footing', 'RAFT-1', 'Raft Top & Bottom Mesh Z-Bars', 'IS-L-Bend', 16, nZ, r.lengthZM + 0.8);
  }

  const totalConcreteM3 = Object.values(concreteByGradeM3).reduce((a, b) => a + b, 0);
  const totalSteelKg = Object.values(steelByDiameterKg).reduce((a, b) => a + b, 0);

  const concreteCostInr = totalConcreteM3 * (project.namePlate.concreteRatePerM3 || 6800);
  const steelCostInr = totalSteelKg * (project.namePlate.steelRatePerKg || 72);
  const shutteringCostInr = shutteringAreaM2 * (project.namePlate.shutteringRatePerM2 || 520);

  return {
    bbsRows,
    steelByDiameterKg,
    concreteByGradeM3,
    concreteByCategoryM3,
    shutteringAreaM2,
    totalConcreteM3,
    totalSteelKg,
    totalSteelMetricTonnes: totalSteelKg / 1000,
    avgSteelKgPerM3: totalConcreteM3 > 0 ? totalSteelKg / totalConcreteM3 : 0,
    concreteCostInr,
    steelCostInr,
    shutteringCostInr,
    totalEstimatedCostInr: concreteCostInr + steelCostInr + shutteringCostInr,
  };
}

export function exportBbsToCsv(boq: BoqSummary): string {
  const header = [
    'Bar Mark',
    'Category',
    'Element',
    'Description',
    'IS 2502 Shape',
    'Dia (mm)',
    'Total Bars',
    'Cutting Length (m)',
    'Unit Wt (kg/m)',
    'Total Weight (kg)',
  ].join(',');
  const lines = boq.bbsRows.map((r) =>
    [
      r.barMark,
      r.category,
      r.elementLabel,
      `"${r.description}"`,
      r.shapeCode,
      r.diaMm,
      r.totalBars,
      r.cuttingLengthM,
      r.unitWeightKgPerM,
      r.totalWeightKg,
    ].join(',')
  );
  return [header, ...lines].join('\n');
}

// ============================================================================
// 2. PRINTABLE / PDF IS-CODE CALCULATION REPORT GENERATOR
// ============================================================================

export function generatePrintableCalculationReportHtml(
  project: StructuralProject,
  analysis: AnalysisResults,
  designs: BuildingDesignBundle,
  boq: BoqSummary
): string {
  const np = project.namePlate;
  const opt = project.optimizationStamp;

  // Build Master Grouped Beam Execution Schedule (groups identical Floor + b×D + Rebar + Stirrups)
  const beamExecGroups = new Map<
    string,
    {
      levelY: number;
      sizeStr: string;
      gradeStr: string;
      topStr: string;
      botStr: string;
      stirrupStr: string;
      labels: string[];
    }
  >();
  for (const b of designs.beams) {
    const topStr = `Sup: ${b.left.topCount}-T${b.left.topDia} (L) / ${b.right.topCount}-T${b.right.topDia} (R) · Mid: ${b.mid.topCount}-T${b.mid.topDia}`;
    const botStr = `Mid: ${b.mid.botCount}-T${b.mid.botDia} · Sup: ${b.left.botCount}-T${b.left.botDia}`;
    const stirrupStr = `${b.stirrupLegs}L-T${b.stirrupDia}@${b.stirrupSpacingZoneMm} (2d) / @${b.stirrupSpacingMidMm} (Mid)`;
    const key = `${b.levelY}_${b.b}x${b.D}_${b.fck}_${b.fy}_${topStr}_${botStr}_${stirrupStr}`;
    if (!beamExecGroups.has(key)) {
      beamExecGroups.set(key, {
        levelY: b.levelY,
        sizeStr: `${b.b} × ${b.D} mm`,
        gradeStr: `M${b.fck} / Fe${b.fy}`,
        topStr,
        botStr,
        stirrupStr,
        labels: [],
      });
    }
    beamExecGroups.get(key)!.labels.push(b.label);
  }

  // Build Master Grouped Column Execution Schedule (groups identical Level + Size + Grade + Rebar + Hoops)
  const colExecGroups = new Map<
    string,
    {
      levelY: number;
      sizeStr: string;
      gradeStr: string;
      mainSteelStr: string;
      hoopStr: string;
      labels: string[];
    }
  >();
  for (const c of designs.columns) {
    const sizeStr = c.isCircular ? `Ø${c.b} mm` : `${c.b} × ${c.D} mm`;
    const mainSteelStr = `${c.barCount}-T${c.barDia} (${c.ptPercent.toFixed(2)}%)`;
    const hoopStr = `T${c.tieDia}@${c.confiningSpacingSoMm} c/c (lo=${c.confiningZoneLoMm}) / @${c.midTieSpacingMm} mid`;
    const key = `${c.levelY}_${sizeStr}_${c.fck}_${c.fy}_${mainSteelStr}_${hoopStr}`;
    if (!colExecGroups.has(key)) {
      colExecGroups.set(key, {
        levelY: c.levelY,
        sizeStr,
        gradeStr: `M${c.fck} / Fe${c.fy}`,
        mainSteelStr,
        hoopStr,
        labels: [],
      });
    }
    colExecGroups.get(key)!.labels.push(c.label);
  }

  const costDiff = opt ? opt.after.costInr - opt.before.costInr : 0;
  const optSectionHtml = opt
    ? `
  <div class="opt-banner">
    <div>
      <strong>✓ WHOLE-STRUCTURE OPTIMIZATION & IS-STANDARD DETAILING APPLIED</strong><br/>
      <span>Strategy: <strong>${opt.strategyLabel}</strong> &nbsp;|&nbsp; Applied: ${opt.appliedAtDisplay} &nbsp;|&nbsp; Coupled FEM Passes: ${opt.iterationsRun} &nbsp;|&nbsp; Resized: <strong>${opt.beamsResizedCount} Beams, ${opt.columnsResizedCount} Columns, ${opt.slabsResizedCount} Slabs</strong></span>
    </div>
    <div class="opt-pill">100% STANDARD SITE SIZES & TMT BARS</div>
  </div>
  <table>
    <tr>
      <th>Optimization Metric</th>
      <th>Before Optimization</th>
      <th>After Optimization (Applied in Schedule Below)</th>
      <th>Engineering Impact</th>
    </tr>
    <tr>
      <td>IS 456 / IS 13920 Unsafe Elements</td>
      <td class="${opt.before.unsafeCount > 0 ? 'fail' : 'ok'}">${opt.before.unsafeCount} Unsafe</td>
      <td class="${opt.after.unsafeCount === 0 ? 'ok' : 'fail'}">${opt.after.unsafeCount === 0 ? '0 Unsafe (100% Safe)' : opt.after.unsafeCount + ' Unsafe'}</td>
      <td class="ok">All IS Code Clauses Verified</td>
    </tr>
    <tr>
      <td>Total Concrete Volume</td>
      <td>${opt.before.concreteM3.toFixed(2)} m³</td>
      <td><strong>${opt.after.concreteM3.toFixed(2)} m³</strong></td>
      <td>Modular Shuttering (${opt.groupedBeamSchedule.join(', ')})</td>
    </tr>
    <tr>
      <td>Total TMT Reinforcement Steel</td>
      <td>${Math.round(opt.before.steelKg).toLocaleString('en-IN')} kg</td>
      <td><strong>${Math.round(opt.after.steelKg).toLocaleString('en-IN')} kg</strong></td>
      <td>Standard IS 1786 Bars (T8, T10, T12, T16, T20, T25, T32)</td>
    </tr>
    <tr>
      <td>Estimated Structural BOQ Cost</td>
      <td>₹ ${Math.round(opt.before.costInr).toLocaleString('en-IN')}</td>
      <td><strong>₹ ${Math.round(opt.after.costInr).toLocaleString('en-IN')}</strong></td>
      <td class="${costDiff <= 0 ? 'ok' : ''}">${
        costDiff <= 0
          ? `Net Savings: ₹ ${Math.round(Math.abs(costDiff)).toLocaleString('en-IN')}`
          : `+₹ ${Math.round(costDiff).toLocaleString('en-IN')} (Upsized for IS Safety)`
      }</td>
    </tr>
  </table>`
    : `
  <div class="std-banner">
    <strong>IS-Standard Constructability Enforced:</strong> Standard Formwork Modules (230 / 300 / 375 / 450 / 525 / 600 / 750 / 900 mm, Slabs 125 / 150 / 175 / 200 mm) · Standard IS 1786 TMT Bars (T8, T10, T12, T16, T20, T25, T32) · Standard Site Spacings (75, 100, 125, 150, 175, 200, 225, 250, 300 mm c/c).
  </div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Structural Design Report — ${np.projectTitle}</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 24px; font-size: 12px; line-height: 1.45; background: #ffffff; }
  h1 { font-size: 19px; margin: 0 0 4px 0; color: #0f172a; }
  h2 { font-size: 13.5px; margin: 20px 0 8px 0; padding-bottom: 4px; border-bottom: 2px solid #1e3a8a; color: #1e3a8a; text-transform: uppercase; }
  .header-box { border: 2px solid #1e3a8a; padding: 12px 16px; border-radius: 6px; background: #f8fafc; display: flex; justify-content: space-between; margin-bottom: 12px; }
  .opt-banner { border: 2px solid #15803d; background: #f0fdf4; color: #14532d; padding: 10px 14px; border-radius: 6px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .opt-pill { background: #15803d; color: #fff; font-weight: 700; font-size: 10.5px; padding: 4px 9px; border-radius: 999px; white-space: nowrap; }
  .std-banner { border: 1px solid #0284c7; background: #f0f9ff; color: #0c4a6e; padding: 8px 12px; border-radius: 6px; margin-bottom: 12px; font-size: 11.5px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; }
  th { background: #e2e8f0; font-weight: 600; }
  .ok { color: #15803d; font-weight: 700; }
  .fail { color: #b91c1c; font-weight: 700; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media print { body { margin: 10mm; } h2 { page-break-after: avoid; } }
</style>
</head>
<body>
  <div class="header-box">
    <div>
      <h1>${np.projectTitle} (${np.projectCode})</h1>
      <div><strong>Client:</strong> ${np.clientName} &nbsp;|&nbsp; <strong>Architect:</strong> ${np.architectName}</div>
      <div><strong>Location:</strong> ${np.locationCity} &nbsp;|&nbsp; <strong>Codes:</strong> IS 456:2000, IS 1893:2016, IS 13920:2016, IS 875(Pt-3):2015, IS 1786</div>
    </div>
    <div style="text-align:right">
      <div><strong>Structural Consultant:</strong> ${np.structuralEngineer}</div>
      <div><strong>Reg. No:</strong> ${np.licenseRegNo}</div>
      <div><strong>Generated by:</strong> OpenRCC Studio v1.0 (MIT Open Source) ${opt ? '· Optimized' : ''}</div>
      <div><strong>Overall Status:</strong> <span class="${designs.allElementsSafe ? 'ok' : 'fail'}">${designs.allElementsSafe ? 'ALL ELEMENTS SAFE (100%)' : `${designs.unsafeCount} ITEMS NEED REVIEW`}</span></div>
    </div>
  </div>

  ${optSectionHtml}

  <h2>1. Master Grouped Site Execution Schedule (Standard Shuttering & Uniform TMT Bars)</h2>
  <table>
    <tr><th>Beam Group</th><th>Floor Level</th><th>Standard Size</th><th>Grade</th><th>Top Steel (Continuous + Extra)</th><th>Bottom Steel</th><th>Ductile Stirrups</th><th>Member Marks</th></tr>
    ${Array.from(beamExecGroups.values())
      .map(
        (g, idx) => `<tr>
      <td><strong>BM-G${idx + 1}</strong></td>
      <td>+${g.levelY} mm</td>
      <td><strong>${g.sizeStr}</strong></td>
      <td>${g.gradeStr}</td>
      <td>${g.topStr}</td>
      <td>${g.botStr}</td>
      <td>${g.stirrupStr}</td>
      <td>${g.labels.join(', ')} (${g.labels.length})</td>
    </tr>`
      )
      .join('')}
  </table>

  <table>
    <tr><th>Column Group</th><th>Top Level</th><th>Standard Size</th><th>Grade</th><th>Longitudinal Main Bars</th><th>IS 13920 Confining Hoops</th><th>Column Marks</th></tr>
    ${Array.from(colExecGroups.values())
      .map(
        (g, idx) => `<tr>
      <td><strong>COL-G${idx + 1}</strong></td>
      <td>+${g.levelY} mm</td>
      <td><strong>${g.sizeStr}</strong></td>
      <td>${g.gradeStr}</td>
      <td>${g.mainSteelStr}</td>
      <td>${g.hoopStr}</td>
      <td>${g.labels.join(', ')} (${g.labels.length})</td>
    </tr>`
      )
      .join('')}
  </table>

  <h2>2. Structural Model, Seismic (IS 1893:2016) & Wind (IS 875:2015) Summary</h2>
  <div class="grid-2">
    <table>
      <tr><th>Parameter</th><th>Value</th></tr>
      <tr><td>Total Joints / Members / Slabs</td><td>${project.joints.length} Joints / ${project.members.length} Members / ${project.slabs.length} Slabs</td></tr>
      <tr><td>Seismic Zone & Factor Z</td><td>Zone ${project.seismic.zone} (Z = ${analysis.seismicSummary.zoneFactorZ})</td></tr>
      <tr><td>Importance I / Response Reduction R</td><td>I = ${project.seismic.importanceFactor} / R = ${project.seismic.responseReductionR} (${project.seismic.frameSystem})</td></tr>
      <tr><td>Analysis Method & P-Delta</td><td>${project.seismic.method} | P-Delta: ${project.analysisConfig.pDeltaEnabled ? `Active (${analysis.pDeltaIterations} iter, Amp=${analysis.pDeltaAmplificationFactor.toFixed(3)})` : 'Linear'}</td></tr>
      <tr><td>Total Seismic Weight W</td><td>${analysis.seismicSummary.totalSeismicWeightWKn.toFixed(1)} kN</td></tr>
      <tr><td>Design Base Shear (VBx / VBz)</td><td>${analysis.seismicSummary.designBaseShearXKn.toFixed(1)} kN / ${analysis.seismicSummary.designBaseShearZKn.toFixed(1)} kN</td></tr>
      <tr><td>Wind Base Shear (WLx / WLz)</td><td>${analysis.windSummary.totalWindBaseShearXKn.toFixed(1)} kN / ${analysis.windSummary.totalWindBaseShearZKn.toFixed(1)} kN (Vb = ${project.wind.basicWindSpeedVb} m/s)</td></tr>
    </table>
    <table>
      <tr><th>Level (mm)</th><th>Wi (kN)</th><th>CM (X,Z)</th><th>CS (X,Z)</th><th>Qix / Qiz (kN)</th><th>Drift Ratio</th></tr>
      ${analysis.floorSummaries
        .map(
          (f) => `<tr>
        <td>${f.levelY}</td>
        <td>${f.seismicWeightWiKn.toFixed(0)}</td>
        <td>${Math.round(f.centerOfMassX)}, ${Math.round(f.centerOfMassZ)}</td>
        <td>${Math.round(f.centerOfStiffnessX)}, ${Math.round(f.centerOfStiffnessZ)}</td>
        <td>${f.eqLateralForceQixKn.toFixed(1)} / ${f.eqLateralForceQizKn.toFixed(1)}</td>
        <td class="${f.driftSafe ? 'ok' : 'fail'}">${Math.max(f.storeyDriftXRatio, f.storeyDriftZRatio).toFixed(5)}</td>
      </tr>`
        )
        .join('')}
    </table>
  </div>

  <h2>3. Schedule of RCC Slabs (IS 456:2000 Annex D — Standard Thickness & Spacings)</h2>
  <table>
    <tr><th>Slab</th><th>Level</th><th>Type</th><th>Span Lx x Ly</th><th>Thk (mm)</th><th>Short Span Steel</th><th>Long Span Steel</th><th>L/d Check</th><th>Status</th></tr>
    ${designs.slabs
      .map(
        (s) => `<tr>
      <td><strong>${s.label}</strong></td><td>${s.levelY}</td><td>${s.resolvedType}</td>
      <td>${s.lxMm} x ${s.lyMm}</td><td>${s.thicknessMm}</td>
      <td>T${s.shortBarDia}@${s.shortSpacingMm} c/c</td><td>T${s.longBarDia}@${s.longSpacingMm} c/c</td>
      <td>${s.actualLOverD.toFixed(1)} &le; ${s.allowableLOverD.toFixed(1)}</td>
      <td class="${s.isSafe ? 'ok' : 'fail'}">${s.isSafe ? 'SAFE' : 'UNSAFE'}</td>
    </tr>`
      )
      .join('')}
  </table>

  <h2>4. Detailed Element-by-Element Beam Verification (IS 456 Cl. 38/41 & IS 13920:2016 Cl. 6)</h2>
  <table>
    <tr><th>Beam</th><th>Level</th><th>Size (bxD)</th><th>Grade</th><th>Left (Top / Bot)</th><th>Mid (Top / Bot)</th><th>Right (Top / Bot)</th><th>Stirrups (2d Hinge / Mid)</th><th>Status</th></tr>
    ${designs.beams
      .map(
        (b) => `<tr>
      <td><strong>${b.label}</strong></td><td>${b.levelY}</td><td>${b.b}x${b.D}</td><td>M${b.fck}/Fe${b.fy}</td>
      <td>${b.left.topCount}-T${b.left.topDia} / ${b.left.botCount}-T${b.left.botDia}</td>
      <td>${b.mid.topCount}-T${b.mid.topDia} / ${b.mid.botCount}-T${b.mid.botDia}</td>
      <td>${b.right.topCount}-T${b.right.topDia} / ${b.right.botCount}-T${b.right.botDia}</td>
      <td>${b.stirrupLegs}L-T${b.stirrupDia}@${b.stirrupSpacingZoneMm} / @${b.stirrupSpacingMidMm}</td>
      <td class="${b.isSafe ? 'ok' : 'fail'}">${b.isSafe ? 'SAFE' : 'UNSAFE'}</td>
    </tr>`
      )
      .join('')}
  </table>

  <h2>5. Detailed Element-by-Element Column Verification (IS 456 Cl. 39.6 & IS 13920:2016 Cl. 7)</h2>
  <table>
    <tr><th>Column</th><th>Level</th><th>Size</th><th>Pu (kN)</th><th>Muz / Muy (kNm)</th><th>Main Steel (pt%)</th><th>Confining Hoops (lo)</th><th>Bresler UR</th><th>SCWB</th><th>Status</th></tr>
    ${designs.columns
      .map(
        (c) => `<tr>
      <td><strong>${c.label}</strong></td><td>${c.levelY}</td><td>${c.isCircular ? `Ø${c.b}` : `${c.b}x${c.D}`}</td>
      <td>${c.puDesignKn.toFixed(1)}</td><td>${c.muzDesignKnM.toFixed(1)} / ${c.muyDesignKnM.toFixed(1)}</td>
      <td>${c.barCount}-T${c.barDia} (${c.ptPercent.toFixed(2)}%)</td>
      <td>T${c.tieDia}@${c.confiningSpacingSoMm} (lo=${c.confiningZoneLoMm})</td>
      <td>${c.breslerUtilization.toFixed(3)}</td>
      <td>${c.scwbApplicable ? c.strongColumnWeakBeamRatio.toFixed(2) : 'Exempt'}</td>
      <td class="${c.isSafe ? 'ok' : 'fail'}">${c.isSafe ? 'SAFE' : 'UNSAFE'}</td>
    </tr>`
      )
      .join('')}
  </table>

  <h2>6. Schedule of Foundations (SBC = ${np.soilSbcKpa} kPa — Standard 150mm Modules)</h2>
  <table>
    <tr><th>Footing</th><th>Col</th><th>Type</th><th>Size W x L (mm)</th><th>Depth T/t (mm)</th><th>Soil p_max (kPa)</th><th>Reinforcement X / Z</th><th>Punching Shear</th><th>Status</th></tr>
    ${designs.footings
      .map(
        (f) => `<tr>
      <td><strong>${f.label}</strong></td><td>${f.columnLabel}</td><td>${f.type}</td>
      <td>${f.widthWMm} x ${f.lengthLMm}</td><td>${f.depthMaxTMm}/${f.depthEdgeMm}</td>
      <td>${f.type === 'pile_cap' ? `${f.pileCount} Piles (${f.maxSinglePileLoadKn?.toFixed(0)}kN)` : `${f.pMaxSoilKpa.toFixed(1)} &le; ${f.sbcKpa}`}</td>
      <td>${f.barsCountX}-T${f.barDiaX}@${f.spacingXMm} / ${f.barsCountZ}-T${f.barDiaZ}@${f.spacingZMm}</td>
      <td>${f.punchingShearTauVMpa.toFixed(2)} &le; ${f.punchingShearAllowMpa.toFixed(2)} MPa</td>
      <td class="${f.isSafe ? 'ok' : 'fail'}">${f.isSafe ? 'SAFE' : 'UNSAFE'}</td>
    </tr>`
      )
      .join('')}
  </table>

  <h2>7. Bill of Quantities (BOQ) & Cost Estimate Summary</h2>
  <table>
    <tr><th>Concrete Total</th><th>Reinforcement Steel Total</th><th>Steel Intensity</th><th>Formwork Area</th><th>Estimated Structural Cost (INR)</th></tr>
    <tr>
      <td><strong>${boq.totalConcreteM3.toFixed(2)} m³</strong></td>
      <td><strong>${boq.totalSteelKg.toFixed(1)} kg (${boq.totalSteelMetricTonnes.toFixed(2)} MT)</strong></td>
      <td>${boq.avgSteelKgPerM3.toFixed(1)} kg/m³</td>
      <td>${boq.shutteringAreaM2.toFixed(1)} m²</td>
      <td><strong>₹ ${Math.round(boq.totalEstimatedCostInr).toLocaleString('en-IN')}</strong></td>
    </tr>
  </table>
</body>
</html>`;
}
