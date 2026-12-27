// OpenRCC Studio — Core Structural Engineering Data Model
// Right-handed 3D Cartesian Coordinate System:
//   X-Z = Horizontal Floor Plan Plane (mm)
//   Y   = Vertical Building Elevation Axis (mm)

export type LoadCaseId = 'DL' | 'LL' | 'SIDL' | 'EQX' | 'EQZ' | 'WLX' | 'WLZ';

export type DOF6 = [boolean, boolean, boolean, boolean, boolean, boolean]; // [ux, uy, uz, rx, ry, rz]

export interface GridLine {
  id: string;
  label: string; // e.g., '1', '2', '3' for X or 'A', 'B', 'C' for Z
  coordMm: number;
}

export interface StoreyLevelDef {
  levelY: number; // mm
  name: string; // e.g., 'Foundation Base', 'Plinth Level', '1st Floor Slab', 'Terrace'
  defaultSlabThicknessMm?: number;
  defaultLiveLoadKpa?: number;
}

export interface CustomGridSystem {
  xGrids: GridLine[];
  zGrids: GridLine[];
  storeys: StoreyLevelDef[];
}

export interface DxfUnderlayLayer {
  name: string;
  colorHex: string;
  visible: boolean;
  lineCount: number;
  pointOrCircleCount: number;
  textCount: number;
}

export interface DxfUnderlayData {
  fileName: string;
  visible: boolean;
  opacity: number;
  offsetXMm: number;
  offsetZMm: number;
  scaleFactor: number;
  layers: DxfUnderlayLayer[];
  lines: { x1: number; z1: number; x2: number; z2: number; layer: string }[];
  circles: { x: number; z: number; r: number; layer: string }[];
  points: { x: number; z: number; layer: string }[];
  texts: { x: number; z: number; text: string; height: number; layer: string }[];
}

export interface Joint {
  id: number;
  label: string;
  x: number; // mm
  y: number; // mm (Elevation level)
  z: number; // mm
  isSupport: boolean;
  restraints: DOF6; // true = Restrained (R), false = Free (F)
  descriptionNote?: string;
}

export type MemberCategory = 'beam' | 'column' | 'shear_wall' | 'circular_column';

export interface Member {
  id: number;
  label: string; // e.g., B1, C1, CW1, SW1
  category: MemberCategory;
  originJointId: number;
  terminalJointId: number;
  b: number; // width in mm (or diameter for circular_column, thickness for shear_wall)
  D: number; // depth in mm (equal to b for circular_column, wall length lw for shear_wall)
  fck: number; // MPa (M20, M25, M30, M35, M40, M45, M50)
  fy: number; // MPa (Fe415, Fe500, Fe550)
  fys: number; // Transverse/stirrup steel grade MPa
  cover: number; // Clear cover in mm
  alphaDeg: number; // Roll angle about local X-axis (0 or 90 deg for column orientation)
  releasesOrigin: DOF6; // true = Released (Hinged/Free), false = Rigid/Continuous
  releasesTerminal: DOF6;
  wallBrickLoadKnPerM: number; // Superimposed masonry wall UDL on beam (kN/m)
  wallThicknessMm?: number; // Describing detail: 230, 150, 115, 0
  wallHeightMm?: number; // Clear masonry wall height mm
  wallOpeningPercent?: number; // Door/window opening reduction % (0..60)
  masonryUnitWeightKnM3?: number; // 20 = Clay Brick, 8.5 = AAC Block
  groupTag?: string; // e.g. 'Main Frame Beam', 'Secondary Tie Beam', 'Corner Col'
  descriptionNote?: string; // Free-form engineer describing note
  includeSelfWeight: boolean;
}

export type SlabType = 'two_way' | 'one_way' | 'cantilever';

export type SlabEdgeCondition =
  | 'interior_panel'
  | 'one_short_discontinuous'
  | 'one_long_discontinuous'
  | 'two_adjacent_discontinuous'
  | 'two_short_discontinuous'
  | 'two_long_discontinuous'
  | 'three_discontinuous_one_long_cont'
  | 'three_discontinuous_one_short_cont'
  | 'four_edges_discontinuous';

export interface SlabPanel {
  id: number;
  label: string; // S1, S2, CS1...
  type: SlabType;
  levelY: number; // mm
  cornerJointIds: number[]; // 4 corners for panel, or 2 joints for cantilever edge
  supportingBeamIds: number[];
  cantileverSpanMm?: number;
  cantileverDirection?: 'AUTO' | '+X' | '-X' | '+Z' | '-Z';
  cantileverSideSign?: 1 | -1; // +1 or -1 perpendicular normal sign relative to j1->j2
  lx: number; // Short span mm
  ly: number; // Long span mm
  thickness: number; // mm
  liveLoad: number; // kN/m^2
  floorFinish: number; // kN/m^2
  sunkenDepthMm?: number; // e.g., 200 or 300 mm for toilet/bath sunken slab fill!
  roomUsage?: string; // e.g., 'Living / Bedroom', 'Kitchen', 'Sunken Toilet', 'Corridor', 'Balcony', 'Terrace'
  descriptionNote?: string;
  fck: number; // MPa
  fy: number; // MPa
  cover: number; // mm
  edgeCondition: SlabEdgeCondition;
}

export interface StaircaseUnit {
  id: number;
  label: string; // ST1, ST2...
  levelY: number; // Bottom level mm
  topLevelY: number; // Top level mm
  type: 'dog_legged' | 'open_well' | 'single_flight';
  supportBeamIds: number[]; // Beams receiving staircase reactions
  goingSpanMm: number; // Horizontal center-to-center span mm
  flightWidthMm: number; // mm
  waistThicknessMm: number; // mm
  riserMm: number; // e.g., 150 mm
  treadMm: number; // e.g., 250 or 300 mm
  landingWidthMm: number; // mm
  liveLoad: number; // kN/m^2 (typically 3.0 - 5.0)
  floorFinish: number; // kN/m^2
  fck: number;
  fy: number;
  descriptionNote?: string;
}

export interface JointLoad {
  id: number;
  jointId: number;
  loadCase: 'DL' | 'LL' | 'SIDL';
  fx: number; // kN
  fy: number; // kN (+Y up, -Y gravity down)
  fz: number; // kN
  mx: number; // kN-m
  my: number; // kN-m
  mz: number; // kN-m
  note?: string;
}

export interface MemberPointLoad {
  id: number;
  memberId: number;
  loadCase: 'DL' | 'LL' | 'SIDL';
  coordSystem: 'global' | 'local';
  direction: 'X' | 'Y' | 'Z';
  magnitudeKn: number; // kN (negative = downward for Y)
  distanceFromOriginMm: number; // mm
  note?: string;
}

export interface MemberUDLoad {
  id: number;
  memberId: number;
  loadCase: 'DL' | 'LL' | 'SIDL';
  coordSystem: 'global' | 'local';
  direction: 'X' | 'Y' | 'Z';
  wKnPerM: number; // kN/m (negative = downward for Y)
  startMm?: number;
  endMm?: number;
  source?: 'manual' | 'slab_yield_line' | 'staircase' | 'wall';
  sourceRef?: string;
}

export interface MemberTrapezoidalLoad {
  id: number;
  memberId: number;
  loadCase: 'DL' | 'LL' | 'SIDL';
  coordSystem: 'global' | 'local';
  direction: 'X' | 'Y' | 'Z';
  w1KnPerM: number; // Start intensity kN/m
  wMaxKnPerM: number; // Peak/end intensity kN/m
  shape: 'triangular_sym' | 'trapezoidal_sym' | 'linear_ramp';
  source?: 'manual' | 'slab_yield_line';
  sourceRef?: string;
}

export interface SeismicConfig {
  enabled: boolean;
  zone: 'II' | 'III' | 'IV' | 'V';
  importanceFactor: number;
  soilType: 'I_Rocky' | 'II_Medium' | 'III_Soft';
  dampingPercent: number;
  frameSystem: 'SMRF' | 'OMRF' | 'DUAL_SMRF_WALL' | 'SHEAR_WALL_ONLY';
  responseReductionR: number;
  buildingTypeForTa: 'bare_rc_frame' | 'rc_frame_with_infill_or_wall';
  method: 'ESM' | 'RSA_SRSS' | 'RSA_CQC';
  liveLoadReductionFactor: number;
  rigidDiaphragm: boolean;
  crackedSectionModifiers: boolean;
  accidentalEccentricity: boolean;
}

export interface WindConfig {
  enabled: boolean;
  basicWindSpeedVb: number;
  terrainCategory: 1 | 2 | 3 | 4;
  k1RiskCoeff: number;
  k3TopographyFactor: number;
  k4ImportanceCyclonic: number;
  dragForceCoeffCf: number;
}

export interface LoadCombination {
  id: string;
  name: string;
  enabled: boolean;
  factors: Partial<Record<LoadCaseId, number>>;
  isServiceability?: boolean;
}

export interface AnalysisConfig {
  pDeltaEnabled: boolean;
  pDeltaMaxIter: number;
  pDeltaTolerance: number;
  combinations: LoadCombination[];
}

export type ExposureCondition = 'Mild' | 'Moderate' | 'Severe' | 'Very_Severe' | 'Extreme';
export type BuildingOccupancy = 'Residential' | 'Commercial_Office' | 'Hospital_Institutional' | 'Assembly_Mall' | 'Industrial';

export interface ProjectNamePlate {
  projectTitle: string;
  projectCode: string;
  clientName: string;
  architectName: string;
  structuralEngineer: string;
  licenseRegNo: string;
  locationCity: string;
  occupancyType?: BuildingOccupancy;
  exposureCondition?: ExposureCondition;
  defaultMasonryType?: 'Clay_Brick_20' | 'AAC_Block_8_5' | 'FlyAsh_Brick_18';
  waterTableDepthMm?: number;
  soilSbcKpa: number;
  foundationDepthMm: number;
  safePileCapacityKn: number;
  drawingScale: number;
  concreteRatePerM3: number;
  steelRatePerKg: number;
  shutteringRatePerM2: number;
  notes: string;
}

export interface AppliedOptimizationStamp {
  appliedAtDisplay: string;
  strategyLabel: string;
  iterationsRun: number;
  beamsResizedCount: number;
  columnsResizedCount: number;
  slabsResizedCount: number;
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
  groupedBeamSchedule: string[];
  groupedColumnSchedule: string[];
}

export interface StructuralProject {
  version: string;
  namePlate: ProjectNamePlate;
  gridSystem?: CustomGridSystem;
  dxfUnderlay?: DxfUnderlayData | null;
  optimizationStamp?: AppliedOptimizationStamp | null;
  joints: Joint[];
  members: Member[];
  slabs: SlabPanel[];
  staircases: StaircaseUnit[];
  jointLoads: JointLoad[];
  pointLoads: MemberPointLoad[];
  udLoads: MemberUDLoad[];
  trapLoads: MemberTrapezoidalLoad[];
  seismic: SeismicConfig;
  wind: WindConfig;
  analysisConfig: AnalysisConfig;
  foundationAssignments: Record<number, FoundationTypeChoice>;
  combinedFootingPairs: CombinedFootingPair[];
  designOverrides: DesignOverrides;
}

export type FoundationTypeChoice = 'isolated_sloped' | 'isolated_pad' | 'combined' | 'strap' | 'pile_cap' | 'raft';

export interface CombinedFootingPair {
  id: number;
  label: string;
  type: 'combined_rect' | 'strap';
  jointIdA: number;
  jointIdB: number;
}

export interface BeamManualOverride {
  b: number;
  D: number;
  fck: number;
  fy: number;
  topLeftDia: number;
  topLeftCount: number;
  botLeftDia: number;
  botLeftCount: number;
  topMidDia: number;
  topMidCount: number;
  botMidDia: number;
  botMidCount: number;
  topRightDia: number;
  topRightCount: number;
  botRightDia: number;
  botRightCount: number;
  stirrupDia: number;
  stirrupLegs: number;
  stirrupSpacingZoneMm: number;
  stirrupSpacingMidMm: number;
}

export interface ColumnManualOverride {
  b: number;
  D: number;
  fck: number;
  fy: number;
  barDia: number;
  barCount: number;
  tieDia: number;
  tieSpacingMm: number;
}

export interface FootingManualOverride {
  widthW: number;
  lengthL: number;
  depthMaxT: number;
  depthMinEdge: number;
  fck: number;
  fy: number;
  barDiaX: number;
  spacingX: number;
  barDiaZ: number;
  spacingZ: number;
}

export interface DesignOverrides {
  beams: Record<number, BeamManualOverride>;
  columns: Record<number, ColumnManualOverride>;
  footings: Record<number, FootingManualOverride>;
}

// ==================== SOLVER OUTPUT TYPES ====================

export interface MemberStationForce {
  xRatio: number;
  xMm: number;
  N: number;
  Vy: number;
  Vz: number;
  Tx: number;
  My: number;
  Mz: number;
  dyMm: number;
  dzMm: number;
}

export interface MemberEndForceResult {
  memberId: number;
  originForces: [number, number, number, number, number, number];
  terminalForces: [number, number, number, number, number, number];
  stations: MemberStationForce[];
}

export interface FloorDiaphragmSummary {
  levelY: number;
  heightFromBaseM: number;
  seismicWeightWiKn: number;
  centerOfMassX: number;
  centerOfMassZ: number;
  centerOfStiffnessX: number;
  centerOfStiffnessZ: number;
  eccentricityExMm: number;
  eccentricityEzMm: number;
  designEccEdxMaxMm: number;
  designEccEdzMaxMm: number;
  massPolarInertiaKnM2: number;
  storeyStiffnessKxKnPerM: number;
  storeyStiffnessKzKnPerM: number;
  eqLateralForceQixKn: number;
  eqLateralForceQizKn: number;
  storeyShearVxKn: number;
  storeyShearVzKn: number;
  windForceWxKn: number;
  windForceWzKn: number;
  maxDispXMm: number;
  maxDispZMm: number;
  storeyDriftXRatio: number;
  storeyDriftZRatio: number;
  driftSafe: boolean;
  torsionalIrregularityRatioX: number;
  torsionalIrregularityRatioZ: number;
  isSoftStoreyX: boolean;
  isSoftStoreyZ: boolean;
}

export interface ModalModeResult {
  modeNumber: number;
  direction: 'X' | 'Z';
  periodSec: number;
  frequencyRadSec: number;
  saOverG: number;
  participationFactorPk: number;
  modalMassKn: number;
  modalMassPercent: number;
  modeShapeByLevel: Record<number, number>;
  modalStoreyForcesKn: Record<number, number>;
  modalBaseShearKn: number;
}

export interface AnalysisResults {
  timestamp: string;
  pDeltaIterations: number;
  pDeltaAmplificationFactor: number;
  generatedSlabLoadsCount: number;
  displacementsByCase: Record<string, Record<number, [number, number, number, number, number, number]>>;
  reactionsByCase: Record<string, Record<number, [number, number, number, number, number, number]>>;
  memberForcesByCase: Record<string, Record<number, MemberEndForceResult>>;
  memberEnvelopes: Record<number, {
    maxCompressionKn: number;
    maxTensionKn: number;
    maxShearVyKn: number;
    maxShearVzKn: number;
    maxTorsionKnM: number;
    leftHoggingMzKnM: number;
    leftSaggingMzKnM: number;
    midHoggingMzKnM: number;
    midSaggingMzKnM: number;
    rightHoggingMzKnM: number;
    rightSaggingMzKnM: number;
    maxAbsMyKnM: number;
    maxAbsMzKnM: number;
    maxDeflectionMm: number;
    governingComboId: string;
  }>;
  floorSummaries: FloorDiaphragmSummary[];
  seismicSummary: {
    zoneFactorZ: number;
    fundamentalPeriodTaXSec: number;
    fundamentalPeriodTaZSec: number;
    ahX: number;
    ahZ: number;
    totalSeismicWeightWKn: number;
    esmBaseShearVbXKn: number;
    esmBaseShearVbZKn: number;
    rsaRawBaseShearXKn: number;
    rsaRawBaseShearZKn: number;
    rsaScaleFactorX: number;
    rsaScaleFactorZ: number;
    designBaseShearXKn: number;
    designBaseShearZKn: number;
    modesX: ModalModeResult[];
    modesZ: ModalModeResult[];
    codeWarnings: string[];
  };
  windSummary: {
    totalWindBaseShearXKn: number;
    totalWindBaseShearZKn: number;
    topDesignWindPressurePa: number;
  };
}
