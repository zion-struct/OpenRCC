import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runFullStructuralAnalysis } from '../engine/femSolver';
import { createDefaultProjectSettings, createShowcaseTowerPreset } from '../engine/presets';
import { runCompleteBuildingDesign } from '../engine/foundations';
import { generateBbsAndBoq, generatePrintableCalculationReportHtml } from '../engine/bbsBoqReport';
import { exportIndianSiteDrawingDxf, parseDxfCenterlineToProject } from '../engine/dxfCad';
import {
  addBeamWithAutoIntersectionSplit,
  applyMatchedPropertiesToTarget,
  attachCantileverSlabToBeam,
  calculateMasonryWallLoadKnPerM,
  computeCantileverProjectionOffsetMm,
  createBlankScratchProject,
  detectAndCreateSlabAtClickPoint,
  divideBeamIntoSegments,
  extractDxfLayersAndUnderlay,
  placeColumnAtPlanPoint,
  purgeDanglingReferences,
  renumberAllElementsSequentially,
  validateModelReadiness,
} from '../engine/cadOperations';
import {
  batchUpdateSelectedElements,
  computeBoxSelectionAtLevel,
  createParallelOffsetBeam,
  deleteMultiSelectedElements,
  parseCadCoordinateInput,
  selectBySmartFilter,
  transformSelectedElements,
} from '../engine/precisionCad';
import { optimizeWholeStructure } from '../engine/structureOptimizer';
import {
  STANDARD_BEAM_SIZES,
  STANDARD_CIRC_COL_DIAS,
  STANDARD_RECT_COL_SIZES,
  STANDARD_SITE_SPACINGS_MM,
  STANDARD_SLAB_THICKNESSES_MM,
  STANDARD_TMT_BAR_DIAS,
} from '../engine/rccDesign';
import { DOF6, StructuralProject } from '../types/structural';

describe('OpenRCC Studio — Classical Mechanics, 3D Space-Frame FEM & IS Code Verification Suite', () => {
  it('verifies exact Fixed-Fixed 3D beam reactions, moments (-wL^2/12, +wL^2/24) and deflection (wL^4/384EI)', () => {
    const fixed: DOF6 = [true, true, true, true, true, true];
    const free: DOF6 = [false, false, false, false, false, false];
    const proj: StructuralProject = {
      ...createDefaultProjectSettings('Fixed-Fixed Benchmark'),
      seismic: { ...createDefaultProjectSettings().seismic, enabled: false, crackedSectionModifiers: false },
      wind: { ...createDefaultProjectSettings().wind, enabled: false },
      analysisConfig: { ...createDefaultProjectSettings().analysisConfig, pDeltaEnabled: false },
      joints: [
        { id: 1, label: 'J1', x: 0, y: 0, z: 0, isSupport: true, restraints: fixed },
        { id: 2, label: 'J2', x: 6000, y: 0, z: 0, isSupport: true, restraints: fixed },
      ],
      members: [
        {
          id: 1,
          label: 'B1',
          category: 'beam',
          originJointId: 1,
          terminalJointId: 2,
          b: 300,
          D: 600,
          fck: 25,
          fy: 500,
          fys: 415,
          cover: 25,
          alphaDeg: 0,
          releasesOrigin: free,
          releasesTerminal: free,
          wallBrickLoadKnPerM: 0,
          includeSelfWeight: false,
        },
      ],
      udLoads: [
        {
          id: 1,
          memberId: 1,
          loadCase: 'DL',
          coordSystem: 'global',
          direction: 'Y',
          wKnPerM: -20, // 20 kN/m downward
        },
      ],
    };

    const res = runFullStructuralAnalysis(proj);
    const r1 = res.reactionsByCase.DL[1];
    const r2 = res.reactionsByCase.DL[2];
    const st = res.memberForcesByCase.DL[1].stations;

    // Vertical reactions = w*L/2 = 60 kN each
    expect(r1[1]).toBeCloseTo(60.0, 2);
    expect(r2[1]).toBeCloseTo(60.0, 2);

    // End hogging moment = -w*L^2/12 = -20 * 36 / 12 = -60 kN-m
    expect(st[0].Mz).toBeCloseTo(-60.0, 1);
    expect(st[20].Mz).toBeCloseTo(-60.0, 1);

    // Midspan sagging moment = +w*L^2/24 = +30 kN-m
    expect(st[10].Mz).toBeCloseTo(30.0, 1);

    // Midspan deflection = -w*L^4 / (384 * E * I)
    const E = 5000 * Math.sqrt(25); // 25000 MPa
    const I = (300 * Math.pow(600, 3)) / 12; // 5.4e9 mm^4
    const expectedDeflMm = -(20 * Math.pow(6000, 4)) / (384 * E * I);
    expect(st[10].dyMm).toBeCloseTo(expectedDeflMm, 3);
  });

  it('verifies Member End Releases (Simply Supported Beam -> M_end = 0, M_mid = +wL^2/8 = 90 kNm)', () => {
    const fixed: DOF6 = [true, true, true, true, true, true];
    const pinRotZ: DOF6 = [false, false, false, false, false, true]; // release local rz
    const proj: StructuralProject = {
      ...createDefaultProjectSettings('Simply Supported Release Benchmark'),
      seismic: { ...createDefaultProjectSettings().seismic, enabled: false, crackedSectionModifiers: false },
      wind: { ...createDefaultProjectSettings().wind, enabled: false },
      analysisConfig: { ...createDefaultProjectSettings().analysisConfig, pDeltaEnabled: false },
      joints: [
        { id: 1, label: 'J1', x: 0, y: 0, z: 0, isSupport: true, restraints: fixed },
        { id: 2, label: 'J2', x: 6000, y: 0, z: 0, isSupport: true, restraints: fixed },
      ],
      members: [
        {
          id: 1,
          label: 'B1',
          category: 'beam',
          originJointId: 1,
          terminalJointId: 2,
          b: 300,
          D: 600,
          fck: 25,
          fy: 500,
          fys: 415,
          cover: 25,
          alphaDeg: 0,
          releasesOrigin: pinRotZ,
          releasesTerminal: pinRotZ,
          wallBrickLoadKnPerM: 0,
          includeSelfWeight: false,
        },
      ],
      udLoads: [
        {
          id: 1,
          memberId: 1,
          loadCase: 'DL',
          coordSystem: 'global',
          direction: 'Y',
          wKnPerM: -20,
        },
      ],
    };

    const res = runFullStructuralAnalysis(proj);
    const st = res.memberForcesByCase.DL[1].stations;
    expect(Math.abs(st[0].Mz)).toBeLessThan(1e-3);
    expect(Math.abs(st[20].Mz)).toBeLessThan(1e-3);
    expect(st[10].Mz).toBeCloseTo(90.0, 1);

    const E = 25000;
    const I = (300 * Math.pow(600, 3)) / 12;
    const expectedSimplySupportedDefl = -(5 * 20 * Math.pow(6000, 4)) / (384 * E * I);
    expect(st[10].dyMm).toBeCloseTo(expectedSimplySupportedDefl, 2);
  });

  it('solves full G+4 SMRF + Shear Wall Tower with RSA CQC, IS 875 Wind, P-Delta, IS 456/13920 Design, BBS & DXF', () => {
    const tower = createShowcaseTowerPreset();
    const ana = runFullStructuralAnalysis(tower);

    expect(ana.seismicSummary.totalSeismicWeightWKn).toBeGreaterThan(2000);
    expect(ana.seismicSummary.designBaseShearXKn).toBeGreaterThan(50);
    expect(ana.seismicSummary.modesX.length).toBeGreaterThanOrEqual(4);
    expect(ana.seismicSummary.modesX[0].periodSec).toBeGreaterThan(ana.seismicSummary.modesX[1].periodSec);
    expect(ana.windSummary.totalWindBaseShearXKn).toBeGreaterThan(20);
    expect(ana.pDeltaAmplificationFactor).toBeGreaterThanOrEqual(1.0);

    let designs = runCompleteBuildingDesign(tower, ana);
    // Sync any auto-upsized dimensions & verify 100% safe design
    const beamMap = new Map(designs.beams.map((b) => [b.memberId, b]));
    const colMap = new Map(designs.columns.map((c) => [c.memberId, c]));
    const syncedTower: StructuralProject = {
      ...tower,
      members: tower.members.map((m) => {
        if (m.category === 'beam') {
          const bd = beamMap.get(m.id);
          return bd ? { ...m, b: bd.b, D: bd.D } : m;
        }
        if (m.category === 'column' || m.category === 'circular_column') {
          const cd = colMap.get(m.id);
          return cd ? { ...m, b: cd.b, D: cd.D } : m;
        }
        return m;
      }),
    };
    const ana2 = runFullStructuralAnalysis(syncedTower);
    designs = runCompleteBuildingDesign(syncedTower, ana2);

    expect(designs.allElementsSafe).toBe(true);
    expect(designs.unsafeCount).toBe(0);
    expect(designs.beams.length).toBeGreaterThan(20);
    expect(designs.columns.length).toBeGreaterThan(20);
    expect(designs.shearWalls.length).toBeGreaterThan(0);
    expect(designs.footings.length).toBeGreaterThan(5);
    expect(designs.combinedFootings.length).toBeGreaterThan(0);

    const boq = generateBbsAndBoq(syncedTower, designs);
    expect(boq.totalConcreteM3).toBeGreaterThan(30);
    expect(boq.totalSteelKg).toBeGreaterThan(2000);
    expect(boq.bbsRows.length).toBeGreaterThan(50);

    const dxf = exportIndianSiteDrawingDxf(syncedTower, designs);
    expect(dxf).toContain('SCH_OF_BEAMS');
    expect(dxf).toContain('SEC_OF_BEAMS_13920');
    expect(dxf).toContain('EOF');

    const reportHtml = generatePrintableCalculationReportHtml(syncedTower, ana2, designs, boq);
    expect(reportHtml).toContain('Emerald Meridian');
  });

  it('imports clean-room openrcc_commercial_hub.dxf and runs full 3D FEM, slab bay detection & RCC design', () => {
    const samplePath = path.resolve(__dirname, '../../public/samples/openrcc_commercial_hub.dxf');
    const dxfText = fs.readFileSync(samplePath, 'utf8');
    const imported = parseDxfCenterlineToProject(dxfText, {
      projectName: 'OpenRCC Commercial Hub DXF Test',
      numberOfStoreys: 2,
      plinthHeightMm: 1500,
      storeyHeightMm: 3000,
      beamB: 230,
      beamD: 450,
      colB: 300,
      colD: 450,
      slabThicknessMm: 125,
      fck: 25,
      fy: 500,
      wallBrickLoadKnPerM: 8.0,
    });

    expect(imported.joints.length).toBeGreaterThan(20);
    expect(imported.members.filter((m) => m.category === 'beam').length).toBeGreaterThan(15);
    expect(imported.members.filter((m) => m.category === 'column').length).toBeGreaterThan(10);

    const ana = runFullStructuralAnalysis(imported);
    const des = runCompleteBuildingDesign(imported, ana);
    expect(des.beams.length).toBeGreaterThan(15);
    expect(des.footings.length).toBeGreaterThan(5);
  });

  it('builds a described model from zero using Scratch CAD tools (Columns, Auto-Splitting Crossing Beams, 1-Click Slab Bay, Wall Calculator, DXF Underlay) and designs it', () => {
    let proj = createBlankScratchProject('Scratch CAD Built Villa');
    expect(validateModelReadiness(proj).isReadyForAnalysis).toBe(false);

    // 1. Place 4 corner columns across all storeys
    for (const [cx, cz] of [[0, 0], [4000, 0], [4000, 3800], [0, 3800]]) {
      proj = placeColumnAtPlanPoint(proj, cx, cz, 4650, {
        category: 'column',
        b: 300,
        D: 450,
        alphaDeg: 0,
        fck: 25,
        fy: 500,
        scope: 'all_storeys',
      });
    }

    // 2. Draw 4 perimeter beams at +4650 mm
    const wallUdl = calculateMasonryWallLoadKnPerM(230, 2700, 8.5, 15);
    expect(wallUdl).toBeGreaterThan(4.0);
    const beamDef = { b: 230, D: 450, fck: 25, fy: 500, wallBrickLoadKnPerM: wallUdl, groupTag: 'Primary Frame' };
    proj = addBeamWithAutoIntersectionSplit(proj, 0, 0, 4000, 0, 4650, beamDef);
    proj = addBeamWithAutoIntersectionSplit(proj, 4000, 0, 4000, 3800, 4650, beamDef);
    proj = addBeamWithAutoIntersectionSplit(proj, 4000, 3800, 0, 3800, 4650, beamDef);
    proj = addBeamWithAutoIntersectionSplit(proj, 0, 3800, 0, 0, 4650, beamDef);

    // Draw crossing internal secondary beams (X=2000 and Z=1900) -> verifies automatic intersection splitting!
    proj = addBeamWithAutoIntersectionSplit(proj, 2000, 0, 2000, 3800, 4650, beamDef);
    proj = addBeamWithAutoIntersectionSplit(proj, 0, 1900, 4000, 1900, 4650, beamDef);

    const beamsAt4650 = proj.members.filter((m) => m.category === 'beam');
    // 4 outer edges split in half (= 8) + 2 crossing internal beams split in half (= 4) => 12 clean beam segments!
    expect(beamsAt4650.length).toBe(12);

    // 3. 1-Click inside sub-bay (1000, 950) to auto-detect minimal closed beam polygon & create Sunken Toilet Slab!
    const slabRes = detectAndCreateSlabAtClickPoint(proj, 1000, 950, 4650, {
      thickness: 135,
      liveLoad: 2.0,
      floorFinish: 1.2,
      roomUsage: 'Sunken Toilet',
      sunkenDepthMm: 250,
      fck: 25,
      fy: 500,
    });
    proj = renumberAllElementsSequentially(slabRes.project);
    expect(slabRes.createdLabel).toBe('S1');
    expect(proj.slabs.length).toBe(1);
    expect(proj.slabs[0].supportingBeamIds.length).toBe(4);

    // 4. Verify DXF Ghost Underlay extractor
    const samplePath = path.resolve(__dirname, '../../public/samples/openrcc_commercial_hub.dxf');
    const underlay = extractDxfLayersAndUnderlay(fs.readFileSync(samplePath, 'utf8'), 'openrcc_commercial_hub.dxf');
    expect(underlay.layers.some((l) => l.name === 'S_CENTERLINE')).toBe(true);
    expect(underlay.lines.length).toBeGreaterThan(10);

    // 5. Verify Model Readiness Audit & Run Full 3D FEM + RCC Design
    const readiness = validateModelReadiness(proj);
    expect(readiness.isReadyForAnalysis).toBe(true);

    const ana = runFullStructuralAnalysis(proj);
    const des = runCompleteBuildingDesign(proj, ana);
    expect(des.slabs.length).toBe(1);
    expect(des.beams.length).toBe(12);
    expect(des.footings.length).toBe(4);
  });

  it('verifies Cantilever Slab perpendicular projection (never zero-area even on Z-parallel or X-parallel beams), Match Props (Beam/Col/Slab/Cross-category), Split Beam load/slab remapping, and Cascade Delete', () => {
    let proj = createBlankScratchProject('CAD Edge-Cases Regression');
    for (const [cx, cz] of [[0, 0], [4000, 0], [4000, 3800], [0, 3800]]) {
      proj = placeColumnAtPlanPoint(proj, cx, cz, 4650, {
        category: 'column',
        b: 300,
        D: 450,
        alphaDeg: 0,
        fck: 25,
        fy: 500,
        scope: 'all_storeys',
      });
    }
    const beamDef = { b: 230, D: 450, fck: 25, fy: 500, wallBrickLoadKnPerM: 6.0 };
    proj = addBeamWithAutoIntersectionSplit(proj, 0, 0, 4000, 0, 4650, beamDef);       // Top X-beam
    proj = addBeamWithAutoIntersectionSplit(proj, 4000, 0, 4000, 3800, 4650, beamDef); // Right Z-beam
    proj = addBeamWithAutoIntersectionSplit(proj, 4000, 3800, 0, 3800, 4650, beamDef); // Bottom X-beam
    proj = addBeamWithAutoIntersectionSplit(proj, 0, 3800, 0, 0, 4650, beamDef);       // Left Z-beam

    // Add interior slab
    proj = detectAndCreateSlabAtClickPoint(proj, 2000, 1900, 4650, {
      thickness: 130,
      liveLoad: 2.0,
      floorFinish: 1.0,
      roomUsage: 'Living / Bedroom',
      sunkenDepthMm: 0,
      fck: 25,
      fy: 500,
    }).project;

    const beams = proj.members.filter((m) => m.category === 'beam');
    const leftZBeam = beams.find((b) => {
      const j1 = proj.joints.find((j) => j.id === b.originJointId)!;
      const j2 = proj.joints.find((j) => j.id === b.terminalJointId)!;
      return j1.x === 0 && j2.x === 0;
    })!;
    const topXBeam = beams.find((b) => {
      const j1 = proj.joints.find((j) => j.id === b.originJointId)!;
      const j2 = proj.joints.find((j) => j.id === b.terminalJointId)!;
      return j1.z === 0 && j2.z === 0;
    })!;

    // 1. Test Cantilever on Left Z-Beam EVEN IF user left direction='-Z' (must NOT collapse to dx=0 parallel line!)
    const jL1 = proj.joints.find((j) => j.id === leftZBeam.originJointId)!;
    const jL2 = proj.joints.find((j) => j.id === leftZBeam.terminalJointId)!;
    const zBeamOff = computeCantileverProjectionOffsetMm(jL1, jL2, 1200, '-Z', undefined, { x: -500, z: 1900 }, { x: 2000, z: 1900 });
    expect(zBeamOff.dxMm).toBe(-1200);
    expect(zBeamOff.dzMm).toBe(0);

    // Attach cantilever via attachCantileverSlabToBeam and verify duplicate click updates span cleanly
    proj = attachCantileverSlabToBeam(proj, leftZBeam.id, {
      spanMm: 1200,
      direction: '-Z',
      thicknessMm: 145,
      fck: 25,
      fy: 500,
      clickHint: { x: -600, z: 1900 },
    }).project;
    expect(proj.slabs.filter((s) => s.type === 'cantilever').length).toBe(1);

    proj = attachCantileverSlabToBeam(proj, leftZBeam.id, {
      spanMm: 1500,
      direction: 'AUTO',
      thicknessMm: 150,
      fck: 25,
      fy: 500,
      clickHint: { x: -600, z: 1900 },
    }).project;
    // Updated in place rather than stacking duplicate CS2 on the same side!
    const cantSlabs = proj.slabs.filter((s) => s.type === 'cantilever');
    expect(cantSlabs.length).toBe(1);
    expect(cantSlabs[0].cantileverSpanMm).toBe(1500);

    // 2. Test Match Properties (Beam -> Beam, Column -> Column, Slab -> Slab, and Cross-Category Beam -> Column guard)
    proj = {
      ...proj,
      members: proj.members.map((m) =>
        m.id === topXBeam.id
          ? {
              ...m,
              b: 300,
              D: 600,
              fck: 35,
              fy: 550,
              wallBrickLoadKnPerM: 11.2,
              releasesOrigin: [false, false, false, true, false, true],
              groupTag: 'Transfer Girder',
            }
          : m
      ),
    };
    proj = applyMatchedPropertiesToTarget(
      proj,
      { kind: 'member', id: topXBeam.id },
      { kind: 'member', id: leftZBeam.id }
    ).project;

    const matchedLeftBeam = proj.members.find((m) => m.id === leftZBeam.id)!;
    expect(matchedLeftBeam.b).toBe(300);
    expect(matchedLeftBeam.D).toBe(600);
    expect(matchedLeftBeam.fck).toBe(35);
    expect(matchedLeftBeam.wallBrickLoadKnPerM).toBe(11.2);
    expect(matchedLeftBeam.releasesOrigin[3]).toBe(true);

    // Cross-category Beam (b=300, D=600, M35) -> Column (b=300, D=450, M25): must update fck=35 without overwriting column D=450!
    const firstCol = proj.members.find((m) => m.category === 'column')!;
    proj = applyMatchedPropertiesToTarget(
      proj,
      { kind: 'member', id: topXBeam.id },
      { kind: 'member', id: firstCol.id }
    ).project;
    const updatedCol = proj.members.find((m) => m.id === firstCol.id)!;
    expect(updatedCol.fck).toBe(35);
    expect(updatedCol.D).toBe(450);

    // Slab -> Slab Match Props
    const interiorSlab = proj.slabs.find((s) => s.type !== 'cantilever')!;
    proj = applyMatchedPropertiesToTarget(
      proj,
      { kind: 'slab', id: cantSlabs[0].id },
      { kind: 'slab', id: interiorSlab.id }
    ).project;
    expect(proj.slabs.find((s) => s.id === interiorSlab.id)!.thickness).toBe(150);

    // 3. Test Split Beam remaps Slab supportingBeamIds & PointLoad distances accurately
    proj = {
      ...proj,
      pointLoads: [
        ...proj.pointLoads,
        {
          id: 777,
          memberId: topXBeam.id,
          loadCase: 'DL',
          coordSystem: 'global',
          direction: 'Y',
          magnitudeKn: -30,
          distanceFromOriginMm: 3000, // In second half of 4000mm beam!
        },
      ],
    };
    proj = divideBeamIntoSegments(proj, topXBeam.id, 2);
    const remappedPl = proj.pointLoads.find((p) => p.id === 777)!;
    expect(remappedPl.memberId).not.toBe(topXBeam.id);
    expect(remappedPl.distanceFromOriginMm).toBe(1000);
    // Interior slab now has 5 supporting beam segments (3 unsplit + 2 split halves)
    expect(proj.slabs.find((s) => s.id === interiorSlab.id)!.supportingBeamIds.length).toBe(5);

    // 4. Test Cascade Delete + Full Solver & DXF Export
    const ana = runFullStructuralAnalysis(proj);
    const des = runCompleteBuildingDesign(proj, ana);
    expect(des.slabs.some((s) => s.resolvedType === 'cantilever' && s.isSafe)).toBe(true);
    const dxfOut = exportIndianSiteDrawingDxf(proj, des);
    expect(dxfOut).toContain('CS1');

    // Deleting a beam cleans its attached point load via purgeDanglingReferences
    const purged = purgeDanglingReferences({
      ...proj,
      members: proj.members.filter((m) => m.id !== remappedPl.memberId),
    });
    expect(purged.pointLoads.some((p) => p.id === 777)).toBe(false);
  });

  it('verifies Precision CAD Coordinates (Abs, Rel, Polar, Direct Distance), Parallel Offset Beam auto-splitting, Window vs. Crossing Box Selection, Smart Filters & Batch Array Copy', () => {
    // 1. Coordinate & Direct Distance Parser
    expect(parseCadCoordinateInput('3450, 2100', { x: 1000, z: 1000 }, { x: 5000, z: 1000 })).toEqual({
      x: 3450,
      z: 2100,
    });
    expect(parseCadCoordinateInput('@4200, -500', { x: 1000, z: 1500 }, { x: 0, z: 0 })).toEqual({
      x: 5200,
      z: 1000,
    });
    expect(parseCadCoordinateInput('@3000<90', { x: 1000, z: 1000 }, { x: 0, z: 0 })).toEqual({
      x: 1000,
      z: 4000,
    });
    expect(parseCadCoordinateInput('3425', { x: 1000, z: 2000 }, { x: 9000, z: 2000 })).toEqual({
      x: 4425,
      z: 2000,
    });

    // 2. Build 4000x3800 bay at +4650 mm & create Parallel Offset Beam at 1200 mm -> auto-splits perpendicular side beams!
    let proj = createBlankScratchProject('Precision CAD Suite');
    for (const [cx, cz] of [[0, 0], [4000, 0], [4000, 3800], [0, 3800]]) {
      proj = placeColumnAtPlanPoint(proj, cx, cz, 4650, {
        category: 'column',
        b: 300,
        D: 450,
        alphaDeg: 0,
        fck: 25,
        fy: 500,
        scope: 'all_storeys',
      });
    }
    const beamDef = { b: 230, D: 450, fck: 25, fy: 500, wallBrickLoadKnPerM: 8.5 };
    proj = addBeamWithAutoIntersectionSplit(proj, 0, 0, 4000, 0, 4650, beamDef);
    proj = addBeamWithAutoIntersectionSplit(proj, 4000, 0, 4000, 3800, 4650, beamDef);
    proj = addBeamWithAutoIntersectionSplit(proj, 4000, 3800, 0, 3800, 4650, beamDef);
    proj = addBeamWithAutoIntersectionSplit(proj, 0, 3800, 0, 0, 4650, beamDef);

    const topBeam = proj.members.find((m) => {
      if (m.category !== 'beam') return false;
      const j1 = proj.joints.find((j) => j.id === m.originJointId)!;
      const j2 = proj.joints.find((j) => j.id === m.terminalJointId)!;
      return j1.z === 0 && j2.z === 0;
    })!;

    proj = createParallelOffsetBeam(proj, topBeam.id, 1200, { x: 2000, z: 1500 }).project;
    // Left and right Z-beams should now be auto-split at Z=1200 (+2 segments) plus the new offset beam (+1) = 7 beams total!
    const beamsAfterOffset = proj.members.filter((m) => m.category === 'beam');
    expect(beamsAfterOffset.length).toBe(7);

    // 3. Window (Left->Right) vs Crossing (Right->Left) Box Selection over middle band X=[1000..3000], Z=[-500..1500]
    const winRes = computeBoxSelectionAtLevel(proj, 4650, 1000, -500, 3000, 1500);
    expect(winRes.isCrossing).toBe(false);
    // Neither top beam (0..4000) nor offset beam (0..4000) has BOTH endpoints inside [1000..3000]!
    expect(winRes.selection.memberIds.length).toBe(0);

    const crossRes = computeBoxSelectionAtLevel(proj, 4650, 3000, -500, 1000, 1500);
    expect(crossRes.isCrossing).toBe(true);
    // Both top beam (Z=0) and offset beam (Z=1200) cross X=[1000..3000]!
    expect(crossRes.selection.memberIds.length).toBe(2);

    // 4. Smart Filter + Batch Property Update + Linear Array Copy + Batch Delete
    const allBeamsSel = selectBySmartFilter(proj, 4650, 'all_floor_beams');
    expect(allBeamsSel.memberIds.length).toBe(7);

    proj = batchUpdateSelectedElements(proj, crossRes.selection, {
      b: 300,
      D: 530,
      fck: 30,
      releasePreset: 'secondary_torsion_free',
    });
    for (const mid of crossRes.selection.memberIds) {
      const bm = proj.members.find((m) => m.id === mid)!;
      expect(bm.b).toBe(300);
      expect(bm.D).toBe(530);
      expect(bm.fck).toBe(30);
      expect(bm.releasesOrigin[3]).toBe(true);
    }

    const beforeMemCount = proj.members.length;
    proj = transformSelectedElements(proj, crossRes.selection, 'copy', 0, 0, 500, 2).project;
    expect(proj.members.length).toBe(beforeMemCount + 4);

    proj = deleteMultiSelectedElements(proj, crossRes.selection);
    expect(proj.members.length).toBe(beforeMemCount + 2);
  });

  it('verifies 1-Click Whole-Structure Auto-Sizer & Optimizer both fixes under-sized models to 100% safe with column telescoping AND saves cost on over-designed models', () => {
    const baseVilla = createShowcaseTowerPreset();

    // Case A: Force severely under-sized dummy sections (230x300 beams & 230x300 columns) -> initially unsafe!
    const underSized: StructuralProject = {
      ...baseVilla,
      members: baseVilla.members.map((m) =>
        m.category === 'beam'
          ? { ...m, b: 230, D: 300 }
          : m.category === 'column'
          ? { ...m, b: 230, D: 300 }
          : m
      ),
    };
    const optFromUnder = optimizeWholeStructure(underSized, {
      mode: 'balanced_grouped',
      enforcePracticalBeamGrouping: true,
      enforceColumnTelescoping: true,
      optimizeSlabThickness: true,
      resetSpanBasedTrialSizes: true,
    });

    expect(optFromUnder.report.before.unsafeCount).toBeGreaterThan(0);
    expect(optFromUnder.report.after.unsafeCount).toBe(0);
    expect(optFromUnder.designs.allElementsSafe).toBe(true);

    // Verify vertical column telescoping (lower storey b, D >= upper storey b, D on same X-Z stack)
    const jMap = new Map(optFromUnder.optimizedProject.joints.map((j) => [j.id, j]));
    const colsByXZ = new Map<string, typeof optFromUnder.optimizedProject.members>();
    for (const m of optFromUnder.optimizedProject.members) {
      if (m.category !== 'column') continue;
      const j1 = jMap.get(m.originJointId)!;
      const key = `${j1.x}_${j1.z}`;
      if (!colsByXZ.has(key)) colsByXZ.set(key, []);
      colsByXZ.get(key)!.push(m);
    }
    for (const stack of colsByXZ.values()) {
      stack.sort((a, b) => jMap.get(a.originJointId)!.y - jMap.get(b.originJointId)!.y);
      for (let i = 0; i < stack.length - 1; i++) {
        expect(stack[i].b).toBeGreaterThanOrEqual(stack[i + 1].b);
        expect(stack[i].D).toBeGreaterThanOrEqual(stack[i + 1].D);
      }
    }

    // Case B: Force bloated over-designed sections (400x900 beams & 600x1000 columns) -> optimizer reduces ₹ cost while staying 100% safe!
    const bloated: StructuralProject = {
      ...baseVilla,
      members: baseVilla.members.map((m) =>
        m.category === 'beam'
          ? { ...m, b: 400, D: 900 }
          : m.category === 'column'
          ? { ...m, b: 600, D: 1000 }
          : m
      ),
    };
    const optFromBloated = optimizeWholeStructure(bloated, {
      mode: 'economy_min_cost',
      enforcePracticalBeamGrouping: true,
      enforceColumnTelescoping: true,
      optimizeSlabThickness: true,
      resetSpanBasedTrialSizes: true,
    });

    const unsafeList = [
      ...optFromBloated.designs.slabs.filter((x) => !x.isSafe).map((x) => `Slab ${x.label} (${x.thicknessMm}mm): ${x.checks.filter((c) => !c.passed).map((c) => c.clause + '=' + c.valueStr).join(',')}`),
      ...optFromBloated.designs.beams.filter((x) => !x.isSafe).map((x) => `Beam ${x.label}#${x.memberId} (${x.b}x${x.D}): ${x.checks.filter((c) => !c.passed).map((c) => c.clause + '=' + c.valueStr).join(',')}`),
      ...optFromBloated.designs.columns.filter((x) => !x.isSafe).map((x) => `Col ${x.label}#${x.memberId} (${x.b}x${x.D}): ${x.checks.filter((c) => !c.passed).map((c) => c.clause + '=' + c.valueStr).join(',')}`),
      ...optFromBloated.designs.shearWalls.filter((x) => !x.isSafe).map((x) => `Wall ${x.label}#${x.memberId} (${x.tw}x${x.lw}): ${x.checks.filter((c) => !c.passed).map((c) => c.clause + '=' + c.valueStr).join(',')}`),
      ...optFromBloated.designs.staircases.filter((x) => !x.isSafe).map((x) => `Stair ${x.label}`),
      ...optFromBloated.designs.footings.filter((x) => !x.isSafe).map((x) => `Ftg ${x.label}`),
      ...optFromBloated.designs.combinedFootings.filter((x) => !x.isSafe).map((x) => `CF ${x.label}`),
    ];
    expect(unsafeList).toEqual([]);
    expect(optFromBloated.report.after.unsafeCount).toBe(0);
    expect(optFromBloated.report.after.costInr).toBeLessThan(optFromBloated.report.before.costInr * 0.85);

    // Case C: Verify 100% Standard Site Sizes, Standard IS 1786 TMT Bars, Uniform Beam Face Bar Dias, Standard Spacings & Report Application!
    const validDias = new Set<number>(STANDARD_TMT_BAR_DIAS);
    const validSpacings = new Set<number>(STANDARD_SITE_SPACINGS_MM);

    for (const s of optFromUnder.optimizedProject.slabs) {
      expect(STANDARD_SLAB_THICKNESSES_MM).toContain(s.thickness);
    }
    for (const m of optFromUnder.optimizedProject.members) {
      if (m.category === 'beam') {
        expect(STANDARD_BEAM_SIZES.some((c) => c.b === m.b && c.D === m.D)).toBe(true);
      } else if (m.category === 'column') {
        expect(STANDARD_RECT_COL_SIZES.some((c) => c.b === m.b && c.D === m.D)).toBe(true);
      } else if (m.category === 'circular_column') {
        expect(STANDARD_CIRC_COL_DIAS).toContain(m.b);
      }
    }
    for (const bd of optFromUnder.designs.beams) {
      // Uniform continuous top & bottom bar diameter along each beam
      expect(bd.left.topDia).toBe(bd.mid.topDia);
      expect(bd.right.topDia).toBe(bd.mid.topDia);
      expect(bd.left.botDia).toBe(bd.mid.botDia);
      expect(bd.right.botDia).toBe(bd.mid.botDia);
      expect(validDias.has(bd.mid.topDia)).toBe(true);
      expect(validDias.has(bd.mid.botDia)).toBe(true);
      expect(validDias.has(bd.stirrupDia)).toBe(true);
      expect(validSpacings.has(bd.stirrupSpacingZoneMm)).toBe(true);
      expect(validSpacings.has(bd.stirrupSpacingMidMm)).toBe(true);
    }
    for (const cd of optFromUnder.designs.columns) {
      expect(validDias.has(cd.barDia)).toBe(true);
      expect(validDias.has(cd.tieDia)).toBe(true);
      expect(validSpacings.has(cd.confiningSpacingSoMm)).toBe(true);
      expect(validSpacings.has(cd.midTieSpacingMm)).toBe(true);
    }
    for (const sd of optFromUnder.designs.slabs) {
      expect(validDias.has(sd.shortBarDia)).toBe(true);
      expect(validSpacings.has(sd.shortSpacingMm)).toBe(true);
      expect(validSpacings.has(sd.longSpacingMm)).toBe(true);
    }

    // Verify optimizationStamp is persisted and rendered inside Printable Calculation Report HTML!
    expect(optFromUnder.optimizedProject.optimizationStamp).toBeTruthy();
    const optHtml = generatePrintableCalculationReportHtml(
      optFromUnder.optimizedProject,
      optFromUnder.analysis,
      optFromUnder.designs,
      optFromUnder.boq
    );
    expect(optHtml).toContain('WHOLE-STRUCTURE OPTIMIZATION & IS-STANDARD DETAILING APPLIED');
    expect(optHtml).toContain('Master Grouped Site Execution Schedule');
    expect(optHtml).toContain('BM-G1');
    expect(optHtml).toContain('COL-G1');
  });
});
