import {
  CombinedFootingPair,
  DOF6,
  FoundationTypeChoice,
  Joint,
  LoadCombination,
  Member,
  SlabEdgeCondition,
  SlabPanel,
  StaircaseUnit,
  StructuralProject,
} from '../types/structural';

export function getStandardISLoadCombinations(): LoadCombination[] {
  return [
    { id: 'ULS1', name: '1.5 (DL + LL)', enabled: true, factors: { DL: 1.5, LL: 1.5 } },
    { id: 'ULS2', name: '1.2 (DL + LL + EQX)', enabled: true, factors: { DL: 1.2, LL: 1.2, EQX: 1.2 } },
    { id: 'ULS3', name: '1.2 (DL + LL - EQX)', enabled: true, factors: { DL: 1.2, LL: 1.2, EQX: -1.2 } },
    { id: 'ULS4', name: '1.2 (DL + LL + EQZ)', enabled: true, factors: { DL: 1.2, LL: 1.2, EQZ: 1.2 } },
    { id: 'ULS5', name: '1.2 (DL + LL - EQZ)', enabled: true, factors: { DL: 1.2, LL: 1.2, EQZ: -1.2 } },
    { id: 'ULS6', name: '1.5 (DL + EQX)', enabled: true, factors: { DL: 1.5, EQX: 1.5 } },
    { id: 'ULS7', name: '1.5 (DL - EQX)', enabled: true, factors: { DL: 1.5, EQX: -1.5 } },
    { id: 'ULS8', name: '1.5 (DL + EQZ)', enabled: true, factors: { DL: 1.5, EQZ: 1.5 } },
    { id: 'ULS9', name: '1.5 (DL - EQZ)', enabled: true, factors: { DL: 1.5, EQZ: -1.5 } },
    { id: 'ULS10', name: '0.9 DL + 1.5 EQX', enabled: true, factors: { DL: 0.9, EQX: 1.5 } },
    { id: 'ULS11', name: '0.9 DL - 1.5 EQX', enabled: true, factors: { DL: 0.9, EQX: -1.5 } },
    { id: 'ULS12', name: '0.9 DL + 1.5 EQZ', enabled: true, factors: { DL: 0.9, EQZ: 1.5 } },
    { id: 'ULS13', name: '0.9 DL - 1.5 EQZ', enabled: true, factors: { DL: 0.9, EQZ: -1.5 } },
    { id: 'ULS14', name: '1.2 (DL + LL + WLX)', enabled: true, factors: { DL: 1.2, LL: 1.2, WLX: 1.2 } },
    { id: 'ULS15', name: '1.2 (DL + LL + WLZ)', enabled: true, factors: { DL: 1.2, LL: 1.2, WLZ: 1.2 } },
    { id: 'SLS1', name: '1.0 (DL + LL) [Service]', enabled: true, factors: { DL: 1.0, LL: 1.0 }, isServiceability: true },
  ];
}

export function createDefaultProjectSettings(projectTitle = 'New RCC Building Project'): StructuralProject {
  return {
    version: '1.0.0',
    namePlate: {
      projectTitle,
      projectCode: 'ORCC-2026-01',
      clientName: 'Emerald Urban Infrastructure Ltd.',
      architectName: 'Atelier Form & Space',
      structuralEngineer: 'Lead Structural Engineer (M.Tech Structures)',
      licenseRegNo: 'PE-STR-2026-108',
      locationCity: 'Pune / Mumbai, India',
      soilSbcKpa: 250,
      foundationDepthMm: 1500,
      safePileCapacityKn: 500,
      drawingScale: 100,
      concreteRatePerM3: 6800,
      steelRatePerKg: 72,
      shutteringRatePerM2: 520,
      notes: 'Designed as per IS 456:2000, IS 1893 (Part 1): 2016, IS 13920:2016 & IS 875 (Part 3): 2015.',
    },
    joints: [],
    members: [],
    slabs: [],
    staircases: [],
    jointLoads: [],
    pointLoads: [],
    udLoads: [],
    trapLoads: [],
    seismic: {
      enabled: true,
      zone: 'III',
      importanceFactor: 1.2,
      soilType: 'II_Medium',
      dampingPercent: 5,
      frameSystem: 'DUAL_SMRF_WALL',
      responseReductionR: 5.0,
      buildingTypeForTa: 'rc_frame_with_infill_or_wall',
      method: 'RSA_CQC',
      liveLoadReductionFactor: 0.25,
      rigidDiaphragm: true,
      crackedSectionModifiers: true,
      accidentalEccentricity: true,
    },
    wind: {
      enabled: true,
      basicWindSpeedVb: 39,
      terrainCategory: 2,
      k1RiskCoeff: 1.0,
      k3TopographyFactor: 1.0,
      k4ImportanceCyclonic: 1.0,
      dragForceCoeffCf: 1.2,
    },
    analysisConfig: {
      pDeltaEnabled: true,
      pDeltaMaxIter: 4,
      pDeltaTolerance: 0.002,
      combinations: getStandardISLoadCombinations(),
    },
    foundationAssignments: {},
    combinedFootingPairs: [],
    designOverrides: {
      beams: {},
      columns: {},
      footings: {},
    },
  };
}

export interface ParametricWizardParams {
  projectTitle: string;
  baysXMm: number[]; // e.g. [4000, 4500, 4000]
  baysZMm: number[]; // e.g. [3800, 4400]
  plinthHeightMm: number; // e.g. 1500
  storeysCount: number; // e.g. 4 (for G+3 / 4 upper slabs)
  storeyHeightMm: number; // e.g. 3000
  beamB: number;
  beamD: number;
  colB: number;
  colD: number;
  slabThicknessMm: number;
  fck: number;
  fy: number;
  liveLoadKpa: number;
  wallBrickLoadKnPerM: number;
  includeShearWallCore: boolean;
  includeCantileverBalcony: boolean;
  includeStaircase: boolean;
  includeCircularFrontCols: boolean;
  soilSbcKpa: number;
  seismicZone: 'II' | 'III' | 'IV' | 'V';
  windVb: number;
}

export function generateParametricBuilding(params: ParametricWizardParams): StructuralProject {
  const base = createDefaultProjectSettings(params.projectTitle);
  base.namePlate.soilSbcKpa = params.soilSbcKpa;
  base.seismic.zone = params.seismicZone;
  base.seismic.frameSystem = params.includeShearWallCore ? 'DUAL_SMRF_WALL' : 'SMRF';
  base.seismic.responseReductionR = 5.0;
  base.wind.basicWindSpeedVb = params.windVb;

  const coordsX = [0];
  for (const bx of params.baysXMm) coordsX.push(coordsX[coordsX.length - 1] + bx);

  const coordsZ = [0];
  for (const bz of params.baysZMm) coordsZ.push(coordsZ[coordsZ.length - 1] + bz);

  const levelsY = [0];
  if (params.plinthHeightMm > 0) levelsY.push(params.plinthHeightMm);
  for (let s = 1; s <= params.storeysCount; s++) {
    levelsY.push(levelsY[levelsY.length - 1] + params.storeyHeightMm);
  }

  const nx = coordsX.length;
  const nz = coordsZ.length;
  const fixedDof: DOF6 = [true, true, true, true, true, true];
  const freeDof: DOF6 = [false, false, false, false, false, false];

  const joints: Joint[] = [];
  const members: Member[] = [];
  const slabs: SlabPanel[] = [];
  const staircases: StaircaseUnit[] = [];
  const foundationAssignments: Record<number, FoundationTypeChoice> = {};
  const combinedFootingPairs: CombinedFootingPair[] = [];

  let nextJid = 1;
  let nextMid = 1;
  let nextSid = 1;

  // jointGrid[lvlIdx][ix][iz] -> jointId
  const jointGrid: number[][][] = [];
  for (let l = 0; l < levelsY.length; l++) {
    const plane: number[][] = [];
    for (let ix = 0; ix < nx; ix++) {
      const row: number[] = [];
      for (let iz = 0; iz < nz; iz++) {
        const jid = nextJid++;
        joints.push({
          id: jid,
          label: `J${jid}`,
          x: coordsX[ix],
          y: levelsY[l],
          z: coordsZ[iz],
          isSupport: l === 0,
          restraints: l === 0 ? [...fixedDof] : [...freeDof],
        });
        if (l === 0) {
          foundationAssignments[jid] = 'isolated_sloped';
        }
        row.push(jid);
      }
      plane.push(row);
    }
    jointGrid.push(plane);
  }

  // Create Vertical Columns / Circular Columns / Shear Wall Core
  let colSeq = 1;
  let swSeq = 1;
  const midIx = Math.floor(nx / 2);

  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const isShearWallLoc = params.includeShearWallCore && ix === midIx && iz === nz - 1;
      const isCircularLoc =
        params.includeCircularFrontCols && iz === 0 && (ix === 0 || ix === nx - 1) && !isShearWallLoc;

      const labelPrefix = isShearWallLoc ? `SW${swSeq++}` : `C${colSeq++}`;

      for (let l = 0; l < levelsY.length - 1; l++) {
        const jBot = jointGrid[l][ix][iz];
        const jTop = jointGrid[l + 1][ix][iz];

        if (isShearWallLoc) {
          members.push({
            id: nextMid++,
            label: labelPrefix,
            category: 'shear_wall',
            originJointId: jBot,
            terminalJointId: jTop,
            b: 230,
            D: 1500,
            fck: Math.max(params.fck, 30),
            fy: params.fy,
            fys: 415,
            cover: 40,
            alphaDeg: 0,
            releasesOrigin: [...freeDof],
            releasesTerminal: [...freeDof],
            wallBrickLoadKnPerM: 0,
            includeSelfWeight: true,
          });
        } else if (isCircularLoc) {
          members.push({
            id: nextMid++,
            label: labelPrefix,
            category: 'circular_column',
            originJointId: jBot,
            terminalJointId: jTop,
            b: Math.max(params.colD, 400),
            D: Math.max(params.colD, 400),
            fck: params.fck,
            fy: params.fy,
            fys: 415,
            cover: 40,
            alphaDeg: 0,
            releasesOrigin: [...freeDof],
            releasesTerminal: [...freeDof],
            wallBrickLoadKnPerM: 0,
            includeSelfWeight: true,
          });
        } else {
          members.push({
            id: nextMid++,
            label: labelPrefix,
            category: 'column',
            originJointId: jBot,
            terminalJointId: jTop,
            b: params.colB,
            D: params.colD,
            fck: params.fck,
            fy: params.fy,
            fys: 415,
            cover: 40,
            alphaDeg: (ix + iz) % 2 === 1 ? 90 : 0, // Alternate orientation for balanced X/Z frame stiffness
            releasesOrigin: [...freeDof],
            releasesTerminal: [...freeDof],
            wallBrickLoadKnPerM: 0,
            includeSelfWeight: true,
          });
        }
      }
    }
  }

  // Create Floor Beams, Slabs, Cantilever Balconies & Staircase Units at each elevated level
  let stairSeq = 1;
  for (let l = 1; l < levelsY.length; l++) {
    const lvlY = levelsY[l];
    const isPlinth = params.plinthHeightMm > 0 && l === 1;
    const isRoof = l === levelsY.length - 1;
    let beamSeq = 1;

    // X-direction beams: beamX[ix][iz] for ix in 0..nx-2, iz in 0..nz-1
    const beamX: number[][] = Array.from({ length: nx - 1 }, () => new Array(nz).fill(0));
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const isOuter = iz === 0 || iz === nz - 1;
        const wallLoad = isRoof
          ? isOuter ? 3.5 : 0
          : isOuter
          ? params.wallBrickLoadKnPerM
          : params.wallBrickLoadKnPerM * 0.5;
        const bid = nextMid++;
        beamX[ix][iz] = bid;
        members.push({
          id: bid,
          label: `B${beamSeq++}`,
          category: 'beam',
          originJointId: jointGrid[l][ix][iz],
          terminalJointId: jointGrid[l][ix + 1][iz],
          b: params.beamB,
          D: isPlinth ? Math.max(params.beamD - 75, 375) : params.beamD,
          fck: params.fck,
          fy: params.fy,
          fys: 415,
          cover: 25,
          alphaDeg: 0,
          releasesOrigin: [...freeDof],
          releasesTerminal: [...freeDof],
          wallBrickLoadKnPerM: wallLoad,
          includeSelfWeight: true,
        });
      }
    }

    // Z-direction beams: beamZ[ix][iz] for ix in 0..nx-1, iz in 0..nz-2
    const beamZ: number[][] = Array.from({ length: nx }, () => new Array(nz - 1).fill(0));
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz - 1; iz++) {
        const isOuter = ix === 0 || ix === nx - 1;
        const wallLoad = isRoof
          ? isOuter ? 3.5 : 0
          : isOuter
          ? params.wallBrickLoadKnPerM
          : params.wallBrickLoadKnPerM * 0.5;
        const bid = nextMid++;
        beamZ[ix][iz] = bid;
        members.push({
          id: bid,
          label: `B${beamSeq++}`,
          category: 'beam',
          originJointId: jointGrid[l][ix][iz],
          terminalJointId: jointGrid[l][ix][iz + 1],
          b: params.beamB,
          D: isPlinth ? Math.max(params.beamD - 75, 375) : params.beamD,
          fck: params.fck,
          fy: params.fy,
          fys: 415,
          cover: 25,
          alphaDeg: 0,
          releasesOrigin: [...freeDof],
          releasesTerminal: [...freeDof],
          wallBrickLoadKnPerM: wallLoad,
          includeSelfWeight: true,
        });
      }
    }

    if (!isPlinth) {
      let slabFloorSeq = 1;
      for (let ix = 0; ix < nx - 1; ix++) {
        for (let iz = 0; iz < nz - 1; iz++) {
          // Reserve top-right corner bay for dog-legged staircase if enabled (except roof where head-room slab covers it!)
          const isStairBay = params.includeStaircase && !isRoof && ix === nx - 2 && iz === nz - 2;
          if (isStairBay) {
            staircases.push({
              id: stairSeq++,
              label: `ST${l}`,
              levelY: levelsY[l - 1],
              topLevelY: lvlY,
              type: 'dog_legged',
              supportBeamIds: [beamZ[ix][iz], beamZ[ix + 1][iz]],
              goingSpanMm: params.baysXMm[ix],
              flightWidthMm: Math.round(params.baysZMm[iz] * 0.46),
              waistThicknessMm: 175,
              riserMm: 150,
              treadMm: 275,
              landingWidthMm: 1100,
              liveLoad: 3.0,
              floorFinish: 1.0,
              fck: params.fck,
              fy: params.fy,
            });
            continue;
          }

          const spanX = params.baysXMm[ix];
          const spanZ = params.baysZMm[iz];
          const lx = Math.min(spanX, spanZ);
          const ly = Math.max(spanX, spanZ);

          const discEdges =
            (ix === 0 ? 1 : 0) +
            (ix === nx - 2 ? 1 : 0) +
            (iz === 0 ? 1 : 0) +
            (iz === nz - 2 ? 1 : 0);

          let edgeCond: SlabEdgeCondition = 'interior_panel';
          if (discEdges === 1) {
            edgeCond = spanX <= spanZ && (iz === 0 || iz === nz - 2) ? 'one_short_discontinuous' : 'one_long_discontinuous';
          } else if (discEdges === 2) {
            edgeCond = 'two_adjacent_discontinuous';
          } else if (discEdges === 3) {
            edgeCond = 'three_discontinuous_one_long_cont';
          } else if (discEdges >= 4) {
            edgeCond = 'four_edges_discontinuous';
          }

          slabs.push({
            id: nextSid++,
            label: `S${slabFloorSeq++}`,
            type: ly / Math.max(lx, 1) > 2.0 ? 'one_way' : 'two_way',
            levelY: lvlY,
            cornerJointIds: [
              jointGrid[l][ix][iz],
              jointGrid[l][ix + 1][iz],
              jointGrid[l][ix + 1][iz + 1],
              jointGrid[l][ix][iz + 1],
            ],
            supportingBeamIds: [
              beamX[ix][iz],
              beamZ[ix + 1][iz],
              beamX[ix][iz + 1],
              beamZ[ix][iz],
            ],
            lx,
            ly,
            thickness: params.slabThicknessMm,
            liveLoad: isRoof ? 1.5 : params.liveLoadKpa,
            floorFinish: 1.2,
            fck: params.fck,
            fy: params.fy,
            cover: 20,
            edgeCondition: edgeCond,
          });
        }
      }

      // Optional Front Cantilever Balcony Slab along Z = 0 edge
      if (params.includeCantileverBalcony && !isRoof && nx >= 2) {
        slabs.push({
          id: nextSid++,
          label: `CS${l}`,
          type: 'cantilever',
          levelY: lvlY,
          cornerJointIds: [jointGrid[l][0][0], jointGrid[l][1][0]],
          supportingBeamIds: [beamX[0][0]],
          cantileverSpanMm: 1350,
          cantileverDirection: '-Z',
          lx: 1350,
          ly: params.baysXMm[0],
          thickness: 150,
          liveLoad: 3.0,
          floorFinish: 1.2,
          fck: params.fck,
          fy: params.fy,
          cover: 20,
          edgeCondition: 'three_discontinuous_one_long_cont',
        });
      }
    }
  }

  // Showcase Combined Footing pair on two adjacent rear columns if nx >= 3
  if (nx >= 3 && nz >= 2) {
    const jA = jointGrid[0][0][nz - 1];
    const jB = jointGrid[0][1][nz - 1];
    combinedFootingPairs.push({
      id: 1,
      label: 'CF1',
      type: 'combined_rect',
      jointIdA: jA,
      jointIdB: jB,
    });
  }

  return {
    ...base,
    joints,
    members,
    slabs,
    staircases,
    foundationAssignments,
    combinedFootingPairs,
  };
}

export function createShowcaseTowerPreset(): StructuralProject {
  return generateParametricBuilding({
    projectTitle: 'Emerald Meridian G+4 SMRF + Shear Wall Tower',
    baysXMm: [4200, 4800, 4200],
    baysZMm: [4000, 4500],
    plinthHeightMm: 1500,
    storeysCount: 4,
    storeyHeightMm: 3150,
    beamB: 230,
    beamD: 450,
    colB: 300,
    colD: 525,
    slabThicknessMm: 150,
    fck: 25,
    fy: 500,
    liveLoadKpa: 2.5,
    wallBrickLoadKnPerM: 9.5,
    includeShearWallCore: true,
    includeCantileverBalcony: true,
    includeStaircase: true,
    includeCircularFrontCols: true,
    soilSbcKpa: 240,
    seismicZone: 'III',
    windVb: 39,
  });
}

export function createVillaPreset(): StructuralProject {
  return generateParametricBuilding({
    projectTitle: 'Cedar Courtyard G+2 Residential Residence',
    baysXMm: [3800, 4400],
    baysZMm: [4000, 3600],
    plinthHeightMm: 1200,
    storeysCount: 2,
    storeyHeightMm: 3000,
    beamB: 230,
    beamD: 375,
    colB: 300,
    colD: 375,
    slabThicknessMm: 125,
    fck: 25,
    fy: 500,
    liveLoadKpa: 2.0,
    wallBrickLoadKnPerM: 8.5,
    includeShearWallCore: false,
    includeCantileverBalcony: true,
    includeStaircase: true,
    includeCircularFrontCols: false,
    soilSbcKpa: 220,
    seismicZone: 'III',
    windVb: 39,
  });
}
