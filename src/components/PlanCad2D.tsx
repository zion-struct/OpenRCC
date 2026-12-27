import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnalysisResults, Joint, Member, StructuralProject } from '../types/structural';
import { BuildingDesignBundle } from '../engine/foundations';
import {
  addBeamWithAutoIntersectionSplit,
  applyMatchedPropertiesToTarget,
  attachCantileverSlabToBeam,
  CantileverDirOption,
  computeCantileverProjectionOffsetMm,
  detectAndCreateSlabAtClickPoint,
  divideBeamIntoSegments,
  ensureGridSystem,
  findOrCreateJointAt,
  MatchPropertySource,
  placeColumnAtPlanPoint,
  purgeDanglingReferences,
} from '../engine/cadOperations';
import {
  CadMultiSelection,
  computeBoxSelectionAtLevel,
  countSelectedItems,
  createParallelOffsetBeam,
  deleteMultiSelectedElements,
  EMPTY_MULTI_SELECTION,
  parseCadCoordinateInput,
  selectBySmartFilter,
  SmartSelectionFilterKind,
} from '../engine/precisionCad';

export type CadToolMode =
  | 'select'
  | 'draw_beam'
  | 'offset_beam'
  | 'place_column'
  | 'place_wall'
  | 'add_slab'
  | 'add_cantilever'
  | 'add_joint'
  | 'measure'
  | 'paint_load'
  | 'apply_props'
  | 'divide_beam';

export interface ActiveCadToolPresets {
  beamB: number;
  beamD: number;
  beamWallLoadKnM: number;
  beamGroupTag: string;
  offsetDistMm: number;
  colCategory: 'column' | 'circular_column';
  colB: number;
  colD: number;
  colAlphaDeg: number;
  colScope: 'all_storeys' | 'below_current_level';
  wallTw: number;
  wallLw: number;
  wallAlphaDeg: number;
  slabThickness: number;
  slabLiveLoad: number;
  slabFloorFinish: number;
  slabRoomUsage: string;
  slabSunkenMm: number;
  cantileverSpanMm: number;
  cantileverDir: CantileverDirOption;
  paintLoadType: 'wall_udl' | 'point_mid';
  paintLoadValue: number;
  divideParts: number;
  fck: number;
  fy: number;
}

interface PlanCad2DProps {
  project: StructuralProject;
  analysis: AnalysisResults | null;
  designs: BuildingDesignBundle | null;
  activeLevelY: number;
  onChangeLevelY: (lvlY: number) => void;
  cadTool: CadToolMode;
  onCadToolChange: (tool: CadToolMode) => void;
  toolPresets: ActiveCadToolPresets;
  onToolPresetsChange: (patch: Partial<ActiveCadToolPresets>) => void;
  showYieldLines: boolean;
  showCmCs: boolean;
  showBeamLoadsOverlay: boolean;
  selectedMemberId: number | null;
  selectedJointId: number | null;
  selectedSlabId: number | null;
  multiSelection: CadMultiSelection;
  onChangeMultiSelection: (sel: CadMultiSelection) => void;
  matchSource: MatchPropertySource | null;
  onChangeMatchSource: (src: MatchPropertySource | null) => void;
  onSelectMember: (id: number | null) => void;
  onSelectJoint: (id: number | null) => void;
  onSelectSlab: (id: number | null) => void;
  onMutateProject: (updater: (prev: StructuralProject) => StructuralProject, msg?: string) => void;
  onStatusNotice?: (msg: string) => void;
}

interface SnapCandidate {
  x: number;
  z: number;
  rawX: number;
  rawZ: number;
  kind: 'JOINT' | 'GRID' | 'MIDPOINT' | 'DXF' | 'STEP';
  label: string;
}

function pointToSegmentDistMm(
  px: number,
  pz: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number
): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1) return Math.hypot(px - x1, pz - z1);
  const t = Math.min(1, Math.max(0, ((px - x1) * dx + (pz - z1) * dz) / len2));
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
}

function unionMultiSelections(a: CadMultiSelection, b: CadMultiSelection): CadMultiSelection {
  return {
    memberIds: Array.from(new Set([...a.memberIds, ...b.memberIds])),
    slabIds: Array.from(new Set([...a.slabIds, ...b.slabIds])),
    jointIds: Array.from(new Set([...a.jointIds, ...b.jointIds])),
  };
}

export const PlanCad2D: React.FC<PlanCad2DProps> = ({
  project,
  analysis,
  designs,
  activeLevelY,
  onChangeLevelY,
  cadTool,
  onCadToolChange,
  toolPresets,
  onToolPresetsChange,
  showYieldLines,
  showCmCs,
  showBeamLoadsOverlay,
  selectedMemberId,
  selectedJointId,
  selectedSlabId,
  multiSelection,
  onChangeMultiSelection,
  matchSource,
  onChangeMatchSource,
  onSelectMember,
  onSelectJoint,
  onSelectSlab,
  onMutateProject,
  onStatusNotice,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const [zoom, setZoom] = useState(1.0);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => Math.max(0.35, Math.min(6, z * (e.deltaY < 0 ? 1.12 : 0.89))));
    };
    el.addEventListener('wheel', onWheelNative, { passive: false });
    return () => el.removeEventListener('wheel', onWheelNative);
  }, []);

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // AutoCAD Window / Crossing Drag-Box State
  const [boxDrag, setBoxDrag] = useState<{
    startClientX: number;
    startClientY: number;
    startWorldX: number;
    startWorldZ: number;
    curWorldX: number;
    curWorldZ: number;
    active: boolean;
  } | null>(null);

  // Precision Ruler / Measure Tool State
  const [measurePts, setMeasurePts] = useState<{
    p1: { x: number; z: number } | null;
    p2: { x: number; z: number } | null;
  }>({ p1: null, p2: null });

  // Dynamic Coordinate / Distance Command Bar State
  const [coordCmd, setCoordCmd] = useState<string>('');

  const [cursorSnap, setCursorSnap] = useState<SnapCandidate>({
    x: 0,
    z: 0,
    rawX: 0,
    rawZ: 0,
    kind: 'STEP',
    label: '',
  });
  const [beamStartPt, setBeamStartPt] = useState<{ x: number; z: number } | null>(null);
  const [osnapEnabled, setOsnapEnabled] = useState<boolean>(true);
  const [orthoLock, setOrthoLock] = useState<boolean>(false);

  const gridSys = useMemo(() => ensureGridSystem(project), [project]);
  const jointMap = useMemo(() => new Map(project.joints.map((j) => [j.id, j])), [project.joints]);

  const multiMemSet = useMemo(() => new Set(multiSelection.memberIds), [multiSelection.memberIds]);
  const multiSlabSet = useMemo(() => new Set(multiSelection.slabIds), [multiSelection.slabIds]);
  const multiJointSet = useMemo(() => new Set(multiSelection.jointIds), [multiSelection.jointIds]);
  const totalMultiCount = countSelectedItems(multiSelection);

  const bounds = useMemo(() => {
    const xs = [
      ...project.joints.map((j) => j.x),
      ...gridSys.xGrids.map((g) => g.coordMm),
    ];
    const zs = [
      ...project.joints.map((j) => j.z),
      ...gridSys.zGrids.map((g) => g.coordMm),
    ];
    if (project.dxfUnderlay?.visible) {
      const u = project.dxfUnderlay;
      u.lines.slice(0, 400).forEach((l) => {
        xs.push(l.x1 * u.scaleFactor + u.offsetXMm, l.x2 * u.scaleFactor + u.offsetXMm);
        zs.push(l.z1 * u.scaleFactor + u.offsetZMm, l.z2 * u.scaleFactor + u.offsetZMm);
      });
    }
    const minX = xs.length ? Math.min(...xs) : 0;
    const maxX = xs.length ? Math.max(...xs) : 12000;
    const minZ = zs.length ? Math.min(...zs) : 0;
    const maxZ = zs.length ? Math.max(...zs) : 9000;
    return {
      minX,
      maxX,
      minZ,
      maxZ,
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
    };
  }, [project.joints, gridSys, project.dxfUnderlay]);

  const pad = 2500;
  const vbWidth = Math.max(bounds.maxX - bounds.minX + 2 * pad, 7000);
  const vbHeight = Math.max(bounds.maxZ - bounds.minZ + 2 * pad, 6000);
  const txtSize = Math.max(vbWidth, vbHeight) * 0.0145;

  const beamsAtLevel = useMemo(
    () =>
      project.members.filter((m) => {
        if (m.category !== 'beam') return false;
        const j1 = jointMap.get(m.originJointId);
        const j2 = jointMap.get(m.terminalJointId);
        return j1 && j2 && Math.abs(0.5 * (j1.y + j2.y) - activeLevelY) <= 45;
      }),
    [project.members, jointMap, activeLevelY]
  );

  const colsAtLevel = useMemo(
    () =>
      project.members.filter((m) => {
        if (m.category === 'beam') return false;
        const j1 = jointMap.get(m.originJointId);
        const j2 = jointMap.get(m.terminalJointId);
        if (!j1 || !j2) return false;
        const yLo = Math.min(j1.y, j2.y);
        const yHi = Math.max(j1.y, j2.y);
        if (activeLevelY === 0) return yLo <= 25;
        return yHi >= activeLevelY - 35 && yLo <= activeLevelY + 35;
      }),
    [project.members, jointMap, activeLevelY]
  );

  const slabsAtLevel = useMemo(
    () => project.slabs.filter((s) => Math.abs(s.levelY - activeLevelY) <= 45),
    [project.slabs, activeLevelY]
  );

  const jointsAtLevel = useMemo(
    () => project.joints.filter((j) => Math.abs(j.y - activeLevelY) <= 45),
    [project.joints, activeLevelY]
  );

  // Sync single selection controls from a new multiSelection object
  const applyNewMultiSelection = (nextSel: CadMultiSelection, notice?: string) => {
    onChangeMultiSelection(nextSel);
    const total = countSelectedItems(nextSel);
    if (total === 1) {
      onSelectMember(nextSel.memberIds[0] ?? null);
      onSelectSlab(nextSel.slabIds[0] ?? null);
      onSelectJoint(nextSel.jointIds[0] ?? null);
    } else {
      onSelectMember(null);
      onSelectSlab(null);
      onSelectJoint(null);
    }
    if (notice) onStatusNotice?.(notice);
  };

  const handleSmartFilterSelect = (filter: SmartSelectionFilterKind) => {
    const refMemId =
      selectedMemberId ?? (multiSelection.memberIds.length > 0 ? multiSelection.memberIds[0] : null);
    const sel = selectBySmartFilter(project, activeLevelY, filter, refMemId, designs);
    const cnt = countSelectedItems(sel);
    applyNewMultiSelection(
      sel,
      cnt > 0
        ? `Smart Filter selected ${sel.memberIds.length} members & ${sel.slabIds.length} slabs`
        : 'No matching elements found for filter on this level.'
    );
  };

  // Nearest beam to raw cursor within generous hit distance (for live Cantilever / Offset hover preview & fallback clicks!)
  const nearestBeamAtCursor = useMemo((): Member | null => {
    const hitTol = Math.max((vbWidth / zoom) * 0.032, 420);
    let bestBeam: Member | null = null;
    let bestDist = hitTol;
    for (const b of beamsAtLevel) {
      const j1 = jointMap.get(b.originJointId);
      const j2 = jointMap.get(b.terminalJointId);
      if (!j1 || !j2) continue;
      const d = pointToSegmentDistMm(cursorSnap.rawX, cursorSnap.rawZ, j1.x, j1.z, j2.x, j2.z);
      if (d < bestDist) {
        bestDist = d;
        bestBeam = b;
      }
    }
    return bestBeam;
  }, [beamsAtLevel, jointMap, cursorSnap.rawX, cursorSnap.rawZ, vbWidth, zoom]);

  // Keyboard shortcuts (`Esc`, `R` rotate, `Ctrl+A` select all on floor, `Del` single or batch delete)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const allFloorSel: CadMultiSelection = {
          memberIds: [...beamsAtLevel.map((b) => b.id), ...colsAtLevel.map((c) => c.id)],
          slabIds: slabsAtLevel.map((s) => s.id),
          jointIds: [],
        };
        onCadToolChange('select');
        applyNewMultiSelection(
          allFloorSel,
          `Selected all ${allFloorSel.memberIds.length} members & ${allFloorSel.slabIds.length} slabs at +${activeLevelY} mm`
        );
        return;
      }

      if (e.key === 'Escape') {
        if (beamStartPt) setBeamStartPt(null);
        else if (measurePts.p1) setMeasurePts({ p1: null, p2: null });
        else if (totalMultiCount > 0) applyNewMultiSelection(EMPTY_MULTI_SELECTION, 'Cleared selection');
        else onCadToolChange('select');
      } else if (e.key.toLowerCase() === 'r') {
        if (cadTool === 'place_column') {
          onToolPresetsChange({ colAlphaDeg: toolPresets.colAlphaDeg === 0 ? 90 : 0 });
        } else if (cadTool === 'place_wall') {
          onToolPresetsChange({ wallAlphaDeg: toolPresets.wallAlphaDeg === 0 ? 90 : 0 });
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (totalMultiCount > 1) {
          onMutateProject(
            (prev) => deleteMultiSelectedElements(prev, multiSelection),
            `Batch deleted ${totalMultiCount} selected elements & cleaned references`
          );
          applyNewMultiSelection(EMPTY_MULTI_SELECTION);
        } else if (selectedMemberId !== null) {
          onMutateProject(
            (prev) =>
              purgeDanglingReferences({
                ...prev,
                members: prev.members.filter((m) => m.id !== selectedMemberId),
              }),
            'Deleted selected member & cleaned references'
          );
          onSelectMember(null);
          onChangeMultiSelection(EMPTY_MULTI_SELECTION);
        } else if (selectedSlabId !== null) {
          onMutateProject(
            (prev) => ({
              ...prev,
              slabs: prev.slabs.filter((s) => s.id !== selectedSlabId),
            }),
            'Deleted selected slab'
          );
          onSelectSlab(null);
          onChangeMultiSelection(EMPTY_MULTI_SELECTION);
        } else if (selectedJointId !== null) {
          onMutateProject(
            (prev) =>
              purgeDanglingReferences({
                ...prev,
                joints: prev.joints.filter((j) => j.id !== selectedJointId),
              }),
            'Deleted selected joint & attached members'
          );
          onSelectJoint(null);
          onChangeMultiSelection(EMPTY_MULTI_SELECTION);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    beamStartPt,
    measurePts.p1,
    totalMultiCount,
    multiSelection,
    beamsAtLevel,
    colsAtLevel,
    slabsAtLevel,
    activeLevelY,
    cadTool,
    toolPresets.colAlphaDeg,
    toolPresets.wallAlphaDeg,
    selectedMemberId,
    selectedSlabId,
    selectedJointId,
    onCadToolChange,
    onToolPresetsChange,
    onMutateProject,
    onSelectMember,
    onSelectSlab,
    onSelectJoint,
    onChangeMultiSelection,
  ]);

  const snapTargets = useMemo((): Omit<SnapCandidate, 'rawX' | 'rawZ'>[] => {
    const list: Omit<SnapCandidate, 'rawX' | 'rawZ'>[] = [];
    for (const j of jointsAtLevel) {
      list.push({ x: j.x, z: j.z, kind: 'JOINT', label: j.label });
    }
    for (const gx of gridSys.xGrids) {
      for (const gz of gridSys.zGrids) {
        list.push({ x: gx.coordMm, z: gz.coordMm, kind: 'GRID', label: `Grid ${gx.label}-${gz.label}` });
      }
    }
    for (const b of beamsAtLevel) {
      const j1 = jointMap.get(b.originJointId);
      const j2 = jointMap.get(b.terminalJointId);
      if (j1 && j2) {
        list.push({
          x: Math.round((j1.x + j2.x) / 2),
          z: Math.round((j1.z + j2.z) / 2),
          kind: 'MIDPOINT',
          label: `Mid ${b.label}`,
        });
      }
    }
    if (project.dxfUnderlay?.visible) {
      const u = project.dxfUnderlay;
      const visLayers = new Set(u.layers.filter((l) => l.visible).map((l) => l.name));
      for (const pt of u.points) {
        if (!visLayers.has(pt.layer)) continue;
        list.push({
          x: Math.round(pt.x * u.scaleFactor + u.offsetXMm),
          z: Math.round(pt.z * u.scaleFactor + u.offsetZMm),
          kind: 'DXF',
          label: `DXF Pt (${pt.layer})`,
        });
      }
      for (const c of u.circles) {
        if (!visLayers.has(c.layer)) continue;
        list.push({
          x: Math.round(c.x * u.scaleFactor + u.offsetXMm),
          z: Math.round(c.z * u.scaleFactor + u.offsetZMm),
          kind: 'DXF',
          label: `DXF Ctr (${c.layer})`,
        });
      }
      for (const ln of u.lines.slice(0, 600)) {
        if (!visLayers.has(ln.layer)) continue;
        list.push(
          {
            x: Math.round(ln.x1 * u.scaleFactor + u.offsetXMm),
            z: Math.round(ln.z1 * u.scaleFactor + u.offsetZMm),
            kind: 'DXF',
            label: `DXF End (${ln.layer})`,
          },
          {
            x: Math.round(ln.x2 * u.scaleFactor + u.offsetXMm),
            z: Math.round(ln.z2 * u.scaleFactor + u.offsetZMm),
            kind: 'DXF',
            label: `DXF End (${ln.layer})`,
          }
        );
      }
    }
    return list;
  }, [jointsAtLevel, gridSys, beamsAtLevel, jointMap, project.dxfUnderlay]);

  const clientToWorldRaw = (clientX: number, clientY: number): { x: number; z: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, z: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, z: 0 };
    const world = pt.matrixTransform(ctm.inverse());
    return { x: Math.round(world.x), z: Math.round(world.y) };
  };

  const clientToWorldSnap = (clientX: number, clientY: number, shiftHeld: boolean): SnapCandidate => {
    const { x: rawX, z: rawZ } = clientToWorldRaw(clientX, clientY);

    let best: Omit<SnapCandidate, 'rawX' | 'rawZ'> | null = null;
    if (osnapEnabled) {
      const snapRadius = (vbWidth / zoom) * 0.022;
      let bestDist = snapRadius;
      for (const cand of snapTargets) {
        const d = Math.hypot(cand.x - rawX, cand.z - rawZ);
        const weight = cand.kind === 'JOINT' ? 0.8 : cand.kind === 'GRID' ? 0.85 : 1.0;
        if (d * weight < bestDist) {
          bestDist = d * weight;
          best = cand;
        }
      }
    }

    let finalX = best ? best.x : Math.round(rawX / 50) * 50;
    let finalZ = best ? best.z : Math.round(rawZ / 50) * 50;

    const activeOrthoRef =
      cadTool === 'draw_beam' && beamStartPt
        ? beamStartPt
        : cadTool === 'measure' && measurePts.p1 && !measurePts.p2
        ? measurePts.p1
        : null;

    if ((orthoLock || shiftHeld) && activeOrthoRef) {
      if (Math.abs(finalX - activeOrthoRef.x) >= Math.abs(finalZ - activeOrthoRef.z)) {
        finalZ = activeOrthoRef.z;
      } else {
        finalX = activeOrthoRef.x;
      }
    }

    return best && finalX === best.x && finalZ === best.z
      ? { ...best, rawX, rawZ }
      : { x: finalX, z: finalZ, rawX, rawZ, kind: 'STEP', label: '50mm Step' };
  };

  // Toggle or single-select helper for Shift+Click multi-selection
  const handleSelectEntity = (kind: 'member' | 'slab' | 'joint', id: number, shiftHeld: boolean) => {
    if (shiftHeld) {
      let base = multiSelection;
      if (countSelectedItems(base) === 0) {
        base = {
          memberIds: selectedMemberId !== null ? [selectedMemberId] : [],
          slabIds: selectedSlabId !== null ? [selectedSlabId] : [],
          jointIds: selectedJointId !== null ? [selectedJointId] : [],
        };
      }
      const toggleArr = (arr: number[], v: number) =>
        arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
      const next: CadMultiSelection = {
        memberIds: kind === 'member' ? toggleArr(base.memberIds, id) : base.memberIds,
        slabIds: kind === 'slab' ? toggleArr(base.slabIds, id) : base.slabIds,
        jointIds: kind === 'joint' ? toggleArr(base.jointIds, id) : base.jointIds,
      };
      applyNewMultiSelection(next, `Multi-selection: ${countSelectedItems(next)} item(s) selected`);
    } else {
      const next: CadMultiSelection = {
        memberIds: kind === 'member' ? [id] : [],
        slabIds: kind === 'slab' ? [id] : [],
        jointIds: kind === 'joint' ? [id] : [],
      };
      applyNewMultiSelection(next);
    }
  };

  // Unified Point Placement Executor (shared by Mouse Click AND Dynamic Coordinate Command Input!)
  const executePointPlacementAt = (px: number, pz: number) => {
    if (cadTool === 'add_joint') {
      onMutateProject(
        (prev) => {
          const res = findOrCreateJointAt(prev.joints, px, activeLevelY, pz, activeLevelY === 0, 30);
          return { ...prev, joints: res.joints };
        },
        `Placed Joint at (${px}, ${activeLevelY}, ${pz}) mm`
      );
      return true;
    }

    if (cadTool === 'draw_beam') {
      if (!beamStartPt) {
        setBeamStartPt({ x: px, z: pz });
        onStatusNotice?.(`Beam Start anchored at (${px}, ${pz}) mm — Click or type next point (@dX,dZ / Length)`);
      } else if (Math.hypot(px - beamStartPt.x, pz - beamStartPt.z) > 120) {
        const pStart = beamStartPt;
        onMutateProject(
          (prev) =>
            addBeamWithAutoIntersectionSplit(prev, pStart.x, pStart.z, px, pz, activeLevelY, {
              b: toolPresets.beamB,
              D: toolPresets.beamD,
              fck: toolPresets.fck,
              fy: toolPresets.fy,
              wallBrickLoadKnPerM: toolPresets.beamWallLoadKnM,
              groupTag: toolPresets.beamGroupTag,
            }),
          `Drew Beam (${pStart.x},${pStart.z}) → (${px},${pz}) at +${activeLevelY}mm`
        );
        setBeamStartPt({ x: px, z: pz });
      }
      return true;
    }

    if (cadTool === 'place_column') {
      onMutateProject(
        (prev) =>
          placeColumnAtPlanPoint(prev, px, pz, activeLevelY, {
            category: toolPresets.colCategory,
            b: toolPresets.colB,
            D: toolPresets.colD,
            alphaDeg: toolPresets.colAlphaDeg,
            fck: toolPresets.fck,
            fy: toolPresets.fy,
            scope: toolPresets.colScope,
          }),
        `Placed Column (${toolPresets.colB}×${toolPresets.colD}) at (${px}, ${pz}) mm`
      );
      return true;
    }

    if (cadTool === 'place_wall') {
      onMutateProject(
        (prev) =>
          placeColumnAtPlanPoint(prev, px, pz, activeLevelY, {
            category: 'shear_wall',
            b: toolPresets.wallTw,
            D: toolPresets.wallLw,
            alphaDeg: toolPresets.wallAlphaDeg,
            fck: Math.max(toolPresets.fck, 30),
            fy: toolPresets.fy,
            scope: toolPresets.colScope,
          }),
        `Placed Ductile Shear Wall (${toolPresets.wallTw}×${toolPresets.wallLw}) at (${px}, ${pz}) mm`
      );
      return true;
    }

    if (cadTool === 'add_slab') {
      let createdLbl: string | null = null;
      onMutateProject((prev) => {
        const res = detectAndCreateSlabAtClickPoint(prev, px, pz, activeLevelY, {
          thickness: toolPresets.slabThickness,
          liveLoad: toolPresets.slabLiveLoad,
          floorFinish: toolPresets.slabFloorFinish,
          roomUsage: toolPresets.slabRoomUsage,
          sunkenDepthMm: toolPresets.slabSunkenMm,
          fck: toolPresets.fck,
          fy: toolPresets.fy,
        });
        createdLbl = res.createdLabel;
        return res.project;
      });
      if (createdLbl) {
        onStatusNotice?.(`Placed Slab ${createdLbl} (${toolPresets.slabRoomUsage}) at +${activeLevelY} mm`);
      } else {
        onStatusNotice?.(
          activeLevelY === 0
            ? 'Switch above 0 mm Foundation Level to place Floor Slabs!'
            : 'No closed beam bay found around point — ensure 4 connected beams enclose the bay.'
        );
      }
      return true;
    }

    if (cadTool === 'measure') {
      if (!measurePts.p1 || measurePts.p2) {
        setMeasurePts({ p1: { x: px, z: pz }, p2: null });
        onStatusNotice?.(`Measure Start: (${px}, ${pz}) mm — Click second point to measure exact distance`);
      } else {
        const dx = px - measurePts.p1.x;
        const dz = pz - measurePts.p1.z;
        const dist = Math.round(Math.hypot(dx, dz));
        const ang = ((Math.atan2(dz, dx) * 180) / Math.PI).toFixed(1);
        setMeasurePts({ p1: measurePts.p1, p2: { x: px, z: pz } });
        onStatusNotice?.(
          `📏 Measured: L = ${dist} mm (${(dist / 1000).toFixed(3)} m) | ΔX = ${dx} mm | ΔZ = ${dz} mm | θ = ${ang}°`
        );
      }
      return true;
    }

    return false;
  };

  // Dynamic Coordinate / Distance Command Bar Submit
  const handleCoordinateCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = coordCmd.trim();
    if (!raw) return;

    // Special convenience: typing a plain number in `offset_beam` sets the offset distance!
    if (cadTool === 'offset_beam' && /^\d+(\.\d+)?$/.test(raw)) {
      const dist = Math.max(150, Math.round(parseFloat(raw)));
      onToolPresetsChange({ offsetDistMm: dist });
      onStatusNotice?.(`Set Parallel Beam Offset Distance = ${dist} mm — Now click near any beam!`);
      setCoordCmd('');
      return;
    }

    const selJointObj = selectedJointId !== null ? jointMap.get(selectedJointId) : null;
    const anchor =
      cadTool === 'draw_beam' && beamStartPt
        ? beamStartPt
        : cadTool === 'measure' && measurePts.p1 && !measurePts.p2
        ? measurePts.p1
        : selJointObj
        ? { x: selJointObj.x, z: selJointObj.z }
        : null;

    const pt = parseCadCoordinateInput(raw, anchor, { x: cursorSnap.x, z: cursorSnap.z });
    if (!pt) {
      onStatusNotice?.('Format: X,Z (e.g. 4000,3000) | @dX,dZ (e.g. @3500,0) | @L<Ang (e.g. @4000<90) | Length (e.g. 3650)');
      return;
    }

    if (cadTool === 'select') {
      // In select mode, if a single joint is selected and user typed `@dX,dZ`, move that joint; otherwise place/find joint
      if (selJointObj && raw.startsWith('@')) {
        onMutateProject(
          (prev) => ({
            ...prev,
            joints: prev.joints.map((j) => (j.id === selJointObj.id ? { ...j, x: pt.x, z: pt.z } : j)),
          }),
          `Moved ${selJointObj.label} precisely to (${pt.x}, ${selJointObj.y}, ${pt.z}) mm`
        );
      } else {
        onCadToolChange('draw_beam');
        setBeamStartPt({ x: pt.x, z: pt.z });
        onStatusNotice?.(`Switched to Draw Beam & anchored start at (${pt.x}, ${pt.z}) mm`);
      }
      setCoordCmd('');
      return;
    }

    if (executePointPlacementAt(pt.x, pt.z)) {
      setCoordCmd('');
    }
  };

  // Unified Beam Action Handler (called from direct SVG beam click OR nearest-beam geometric fallback!)
  const executeActionOnBeam = (
    beamId: number,
    clickWorld: { x: number; z: number },
    altHeld = false,
    shiftHeld = false
  ) => {
    if (cadTool === 'select') {
      handleSelectEntity('member', beamId, shiftHeld);
      return;
    }

    if (cadTool === 'offset_beam') {
      let msg = '';
      onMutateProject((prev) => {
        const res = createParallelOffsetBeam(prev, beamId, toolPresets.offsetDistMm, clickWorld);
        msg = res.message;
        return res.project;
      });
      if (msg) onStatusNotice?.(msg);
      return;
    }

    if (cadTool === 'divide_beam') {
      onMutateProject(
        (prev) => divideBeamIntoSegments(prev, beamId, toolPresets.divideParts),
        `Divided beam into ${toolPresets.divideParts} equal segments`
      );
      return;
    }

    if (cadTool === 'add_cantilever') {
      let statusMsg = '';
      onMutateProject((prev) => {
        const res = attachCantileverSlabToBeam(prev, beamId, {
          spanMm: toolPresets.cantileverSpanMm,
          direction: toolPresets.cantileverDir,
          thicknessMm: toolPresets.slabThickness,
          fck: toolPresets.fck,
          fy: toolPresets.fy,
          clickHint: clickWorld,
        });
        statusMsg = res.message;
        return res.project;
      });
      if (statusMsg && onStatusNotice) onStatusNotice(statusMsg);
      return;
    }

    if (cadTool === 'paint_load') {
      if (toolPresets.paintLoadType === 'wall_udl') {
        onMutateProject(
          (prev) => ({
            ...prev,
            members: prev.members.map((m) =>
              m.id === beamId ? { ...m, wallBrickLoadKnPerM: Math.abs(toolPresets.paintLoadValue) } : m
            ),
          }),
          `Applied ${Math.abs(toolPresets.paintLoadValue)} kN/m Wall UDL on beam`
        );
      } else {
        onMutateProject(
          (prev) => {
            const bm = prev.members.find((m) => m.id === beamId);
            if (!bm) return prev;
            const j1 = prev.joints.find((j) => j.id === bm.originJointId);
            const j2 = prev.joints.find((j) => j.id === bm.terminalJointId);
            const midDist = j1 && j2 ? Math.round(Math.hypot(j2.x - j1.x, j2.z - j1.z) / 2) : 1500;
            return {
              ...prev,
              pointLoads: [
                ...prev.pointLoads,
                {
                  id: Date.now(),
                  memberId: beamId,
                  loadCase: 'DL',
                  coordSystem: 'global',
                  direction: 'Y',
                  magnitudeKn: -Math.abs(toolPresets.paintLoadValue),
                  distanceFromOriginMm: midDist,
                  note: 'Painted Point Load',
                },
              ],
            };
          },
          `Applied ${Math.abs(toolPresets.paintLoadValue)} kN Midspan Point Load on beam`
        );
      }
      return;
    }

    if (cadTool === 'apply_props') {
      const bm = project.members.find((m) => m.id === beamId);
      if (!matchSource || altHeld) {
        onChangeMatchSource({ kind: 'member', id: beamId });
        onSelectMember(beamId);
        onStatusNotice?.(
          `Picked Source Beam ${bm?.label || '#' + beamId} (${bm?.b}×${bm?.D}, M${bm?.fck}) — Now click target beams to paste!`
        );
        return;
      }
      let msg = '';
      onMutateProject((prev) => {
        const res = applyMatchedPropertiesToTarget(prev, matchSource, { kind: 'member', id: beamId });
        msg = res.message;
        return res.project;
      });
      if (msg) onStatusNotice?.(msg);
      return;
    }
  };

  // Unified Column / Wall Click Handler
  const executeActionOnColumn = (colId: number, altHeld = false, shiftHeld = false) => {
    if (cadTool === 'select') {
      handleSelectEntity('member', colId, shiftHeld);
      return;
    }

    if (cadTool === 'apply_props') {
      const col = project.members.find((m) => m.id === colId);
      if (!matchSource || altHeld) {
        onChangeMatchSource({ kind: 'member', id: colId });
        onSelectMember(colId);
        onStatusNotice?.(
          `Picked Source ${col?.label || '#' + colId} (${col?.b}×${col?.D}, α=${col?.alphaDeg}°) — Click target columns/walls to paste!`
        );
        return;
      }
      let msg = '';
      onMutateProject((prev) => {
        const res = applyMatchedPropertiesToTarget(prev, matchSource, { kind: 'member', id: colId });
        msg = res.message;
        return res.project;
      });
      if (msg) onStatusNotice?.(msg);
    }
  };

  // Unified Slab Click Handler (Supports Select, Shift+Multi-Select AND Match Props!)
  const executeActionOnSlab = (slabId: number, altHeld = false, shiftHeld = false) => {
    if (cadTool === 'select') {
      handleSelectEntity('slab', slabId, shiftHeld);
      return;
    }

    if (cadTool === 'apply_props') {
      const sl = project.slabs.find((s) => s.id === slabId);
      if (!matchSource || altHeld) {
        onChangeMatchSource({ kind: 'slab', id: slabId });
        onSelectSlab(slabId);
        onStatusNotice?.(
          `Picked Source Slab ${sl?.label || '#' + slabId} (${sl?.thickness}mm, LL ${sl?.liveLoad} kPa) — Click target slabs to paste!`
        );
        return;
      }
      let msg = '';
      onMutateProject((prev) => {
        const res = applyMatchedPropertiesToTarget(prev, matchSource, { kind: 'slab', id: slabId });
        msg = res.message;
        return res.project;
      });
      if (msg) onStatusNotice?.(msg);
    }
  };

  const handleCanvasPrimaryClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (e.button !== 0 || dragging) return;
    const snap = clientToWorldSnap(e.clientX, e.clientY, e.shiftKey);

    if (
      cadTool === 'add_joint' ||
      cadTool === 'draw_beam' ||
      cadTool === 'place_column' ||
      cadTool === 'place_wall' ||
      cadTool === 'measure'
    ) {
      executePointPlacementAt(snap.x, snap.z);
      return;
    }

    if (cadTool === 'add_slab') {
      executePointPlacementAt(snap.rawX, snap.rawZ);
      return;
    }

    // Geometric Fallback for beam/member tools (`offset_beam`, `add_cantilever`, `apply_props`, `paint_load`, `divide_beam`, `select`)
    if (
      (cadTool === 'offset_beam' ||
        cadTool === 'add_cantilever' ||
        cadTool === 'paint_load' ||
        cadTool === 'divide_beam' ||
        cadTool === 'apply_props' ||
        cadTool === 'select') &&
      nearestBeamAtCursor
    ) {
      executeActionOnBeam(nearestBeamAtCursor.id, { x: snap.rawX, z: snap.rawZ }, e.altKey, e.shiftKey);
      return;
    }

    // Clicking empty canvas in select mode without Shift clears selection
    if (cadTool === 'select' && !e.shiftKey) {
      applyNewMultiSelection(EMPTY_MULTI_SELECTION);
    }

    if ((cadTool === 'add_cantilever' || cadTool === 'offset_beam') && beamsAtLevel.length === 0) {
      onStatusNotice?.('No beams on this level (0 mm Base). Switch to an upper floor level first!');
    }
  };

  // Describe active Match Source label nicely for toolbar UI
  const matchSourceSummary = useMemo(() => {
    if (!matchSource) return null;
    if (matchSource.kind === 'member') {
      const m = project.members.find((x) => x.id === matchSource.id);
      if (!m) return null;
      return `${m.label} (${m.category === 'circular_column' ? 'Ø' + m.b : m.b + '×' + m.D}, M${m.fck}/Fe${m.fy})`;
    }
    const s = project.slabs.find((x) => x.id === matchSource.id);
    if (!s) return null;
    return `Slab ${s.label} (${s.thickness}mm, LL ${s.liveLoad} kPa)`;
  }, [matchSource, project.members, project.slabs]);

  const firstElevatedFloorY = useMemo(() => {
    const elevated = gridSys.storeys.map((s) => s.levelY).filter((y) => y > 10);
    return elevated[1] ?? elevated[0] ?? 3000;
  }, [gridSys.storeys]);

  const isBeamOnlyTool =
    cadTool === 'offset_beam' ||
    cadTool === 'add_cantilever' ||
    cadTool === 'paint_load' ||
    cadTool === 'divide_beam';

  const floorSummary = analysis?.floorSummaries.find((f) => Math.abs(f.levelY - activeLevelY) <= 35);
  const visibleDxfLayers = useMemo(() => {
    if (!project.dxfUnderlay?.visible) return new Map<string, string>();
    return new Map(
      project.dxfUnderlay.layers.filter((l) => l.visible).map((l) => [l.name, l.colorHex])
    );
  }, [project.dxfUnderlay]);

  const rubberBandLen = beamStartPt
    ? Math.round(Math.hypot(cursorSnap.x - beamStartPt.x, cursorSnap.z - beamStartPt.z))
    : 0;
  const rubberBandAngle = beamStartPt
    ? ((Math.atan2(cursorSnap.z - beamStartPt.z, cursorSnap.x - beamStartPt.x) * 180) / Math.PI).toFixed(1)
    : '0.0';

  const activeMeasureTarget = measurePts.p2 || (measurePts.p1 ? { x: cursorSnap.x, z: cursorSnap.z } : null);

  return (
    <div
      ref={wrapperRef}
      className="cad2d-wrapper"
      onMouseDown={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'SELECT') return;
        if (e.button === 1 || (e.button === 2 && !beamStartPt)) {
          setDragging({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
        } else if (e.button === 2 && beamStartPt) {
          setBeamStartPt(null);
        }
      }}
      onMouseMove={(e) => {
        if (dragging) {
          setPan({
            x: dragging.origX + (e.clientX - dragging.startX) * (vbWidth / (800 * zoom)),
            y: dragging.origY + (e.clientY - dragging.startY) * (vbHeight / (600 * zoom)),
          });
          return;
        }
        if (boxDrag) {
          const distPx = Math.hypot(e.clientX - boxDrag.startClientX, e.clientY - boxDrag.startClientY);
          const raw = clientToWorldRaw(e.clientX, e.clientY);
          if (distPx > 7 || boxDrag.active) {
            setBoxDrag((prev) =>
              prev ? { ...prev, curWorldX: raw.x, curWorldZ: raw.z, active: true } : null
            );
          }
        }
        setCursorSnap(clientToWorldSnap(e.clientX, e.clientY, e.shiftKey));
      }}
      onMouseUp={(e) => {
        if (dragging) setDragging(null);
        if (boxDrag) {
          if (boxDrag.active) {
            suppressNextClickRef.current = true;
            const { selection, isCrossing } = computeBoxSelectionAtLevel(
              project,
              activeLevelY,
              boxDrag.startWorldX,
              boxDrag.startWorldZ,
              boxDrag.curWorldX,
              boxDrag.curWorldZ
            );
            const finalSel = e.shiftKey ? unionMultiSelections(multiSelection, selection) : selection;
            applyNewMultiSelection(
              finalSel,
              `${isCrossing ? 'Crossing (Green)' : 'Window (Blue)'} Box selected ${finalSel.memberIds.length} members, ${finalSel.slabIds.length} slabs, ${finalSel.jointIds.length} joints`
            );
          }
          setBoxDrag(null);
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* ==================== TOP CAD MODELING PALETTE ==================== */}
      <div className="cad-palette-bar">
        {(
          [
            ['select', '🖱 Select'],
            ['draw_beam', '━ Beam'],
            ['offset_beam', '⇉ Offset'],
            ['place_column', '⬛ Column'],
            ['place_wall', '🧱 Shear Wall'],
            ['add_slab', '⊞ 1-Click Slab'],
            ['add_cantilever', '◰ Cantilever'],
            ['add_joint', '⊕ Joint'],
            ['measure', '📏 Measure'],
            ['paint_load', '⬇ Paint Load'],
            ['divide_beam', '✂ Split'],
            ['apply_props', '🖌 Match Props'],
          ] as [CadToolMode, string][]
        ).map(([mode, lbl]) => (
          <button
            key={mode}
            className={`cad-tool-btn ${cadTool === mode ? 'active' : ''}`}
            onClick={() => {
              setBeamStartPt(null);
              if (mode !== 'measure') setMeasurePts({ p1: null, p2: null });
              if (
                activeLevelY === 0 &&
                (mode === 'offset_beam' ||
                  mode === 'add_cantilever' ||
                  mode === 'add_slab' ||
                  mode === 'paint_load' ||
                  mode === 'divide_beam')
              ) {
                onChangeLevelY(firstElevatedFloorY);
              }
              onCadToolChange(mode);
            }}
          >
            {lbl}
          </button>
        ))}

        <div className="cad-snap-toggles">
          <button
            className={`cad-mini-tog ${osnapEnabled ? 'on' : ''}`}
            onClick={() => setOsnapEnabled((v) => !v)}
            title="Magnetic Object Snap (Grid, Joint, Midpoint, DXF)"
          >
            OSNAP
          </button>
          <button
            className={`cad-mini-tog ${orthoLock ? 'on' : ''}`}
            onClick={() => setOrthoLock((v) => !v)}
            title="Ortho 0°/90° Lock (or hold Shift)"
          >
            ORTHO
          </button>
          <button className="cad-mini-tog" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>
            FIT
          </button>
        </div>
      </div>

      {/* ==================== SMART SELECTION FILTER BAR (WHEN IN SELECT MODE) ==================== */}
      {cadTool === 'select' && (
        <div className="cad-tool-options-strip">
          <span style={{ color: '#93c5fd', fontWeight: 700 }}>Quick Select:</span>
          <button className="cad-mini-tog" onClick={() => handleSmartFilterSelect('all_floor_beams')}>
            Floor Beams
          </button>
          <button className="cad-mini-tog" onClick={() => handleSmartFilterSelect('perimeter_floor_beams')}>
            Perimeter Beams
          </button>
          <button className="cad-mini-tog" onClick={() => handleSmartFilterSelect('all_floor_columns')}>
            Floor Cols
          </button>
          <button className="cad-mini-tog" onClick={() => handleSmartFilterSelect('all_building_columns')}>
            All Bldg Cols
          </button>
          <button className="cad-mini-tog" onClick={() => handleSmartFilterSelect('all_floor_slabs')}>
            Floor Slabs
          </button>
          <button
            className="cad-mini-tog"
            disabled={selectedMemberId === null && multiSelection.memberIds.length === 0}
            onClick={() => handleSmartFilterSelect('same_section_size')}
            title="Select all members with same b×D as currently selected member"
          >
            Same b×D
          </button>
          {designs && designs.unsafeCount > 0 && (
            <button
              className="cad-mini-tog"
              style={{ color: '#fca5a5', borderColor: '#ef4444' }}
              onClick={() => handleSmartFilterSelect('all_unsafe_elements')}
            >
              Unsafe ({designs.unsafeCount})
            </button>
          )}
          {totalMultiCount > 0 && (
            <>
              <span className="sel-count-pill">{totalMultiCount} Selected</span>
              <button
                className="cad-mini-tog"
                onClick={() => applyNewMultiSelection(EMPTY_MULTI_SELECTION, 'Cleared selection')}
              >
                ✕ Clear
              </button>
            </>
          )}
          <span className="cad-tip">
            Drag Left→Right = Blue Window · Right→Left = Green Crossing · Shift+Click = Multi-Select · Ctrl+A = All
          </span>
        </div>
      )}

      {/* ==================== CONTEXTUAL ACTIVE TOOL OPTIONS STRIP ==================== */}
      {cadTool !== 'select' && (
        <div className="cad-tool-options-strip">
          {activeLevelY === 0 && beamsAtLevel.length === 0 && (
            <button
              className="cad-mini-tog on"
              onClick={() => onChangeLevelY(firstElevatedFloorY)}
            >
              ⚠ At 0mm Foundation Base — Click to Jump to Floor +{firstElevatedFloorY}mm
            </button>
          )}

          {cadTool === 'draw_beam' && (
            <>
              <span>Beam b×D:</span>
              <input type="number" value={toolPresets.beamB} onChange={(e) => onToolPresetsChange({ beamB: Number(e.target.value) })} />
              <span>×</span>
              <input type="number" value={toolPresets.beamD} onChange={(e) => onToolPresetsChange({ beamD: Number(e.target.value) })} />
              <span>Wall UDL (kN/m):</span>
              <input type="number" step={0.5} value={toolPresets.beamWallLoadKnM} onChange={(e) => onToolPresetsChange({ beamWallLoadKnM: Number(e.target.value) })} />
              <span className="cad-tip">Click Start → Click End (or type exact Length / @dX,dZ below + Enter!)</span>
            </>
          )}
          {cadTool === 'offset_beam' && (
            <>
              <span>Parallel Offset (mm):</span>
              <input
                type="number"
                step={50}
                min={150}
                value={toolPresets.offsetDistMm}
                onChange={(e) => onToolPresetsChange({ offsetDistMm: Math.max(150, Number(e.target.value)) })}
              />
              {[900, 1200, 1500, 1800, 2400].map((d) => (
                <button
                  key={d}
                  className={`cad-mini-tog ${toolPresets.offsetDistMm === d ? 'on' : ''}`}
                  onClick={() => onToolPresetsChange({ offsetDistMm: d })}
                >
                  {d}mm
                </button>
              ))}
              <span className="cad-tip">Hover either side of any beam to preview parallel offset & click (auto-splits perpendicular beams!)</span>
            </>
          )}
          {cadTool === 'place_column' && (
            <>
              <select value={toolPresets.colCategory} onChange={(e) => onToolPresetsChange({ colCategory: e.target.value as any })}>
                <option value="column">Rect Column</option>
                <option value="circular_column">Circular Col</option>
              </select>
              <span>Size:</span>
              <input type="number" value={toolPresets.colB} onChange={(e) => onToolPresetsChange({ colB: Number(e.target.value) })} />
              {toolPresets.colCategory === 'column' && (
                <>
                  <span>×</span>
                  <input type="number" value={toolPresets.colD} onChange={(e) => onToolPresetsChange({ colD: Number(e.target.value) })} />
                </>
              )}
              <button className="cad-mini-tog on" onClick={() => onToolPresetsChange({ colAlphaDeg: toolPresets.colAlphaDeg === 0 ? 90 : 0 })}>
                Orient: {toolPresets.colAlphaDeg}° [Press R]
              </button>
              <select value={toolPresets.colScope} onChange={(e) => onToolPresetsChange({ colScope: e.target.value as any })}>
                <option value="all_storeys">Base-to-Roof (All Storeys)</option>
                <option value="below_current_level">Only Below Current Floor</option>
              </select>
            </>
          )}
          {cadTool === 'place_wall' && (
            <>
              <span>Wall tw×lw:</span>
              <input type="number" value={toolPresets.wallTw} onChange={(e) => onToolPresetsChange({ wallTw: Number(e.target.value) })} />
              <span>×</span>
              <input type="number" value={toolPresets.wallLw} onChange={(e) => onToolPresetsChange({ wallLw: Number(e.target.value) })} />
              <button className="cad-mini-tog on" onClick={() => onToolPresetsChange({ wallAlphaDeg: toolPresets.wallAlphaDeg === 0 ? 90 : 0 })}>
                Orient: {toolPresets.wallAlphaDeg}° [Press R]
              </button>
            </>
          )}
          {cadTool === 'add_slab' && (
            <>
              <span>Room:</span>
              <select
                value={toolPresets.slabRoomUsage}
                onChange={(e) => {
                  const usage = e.target.value;
                  const ll = usage === 'Corridor / Lobby' ? 4.0 : usage === 'Kitchen' ? 3.0 : usage === 'Terrace' ? 1.5 : 2.0;
                  const sunk = usage === 'Sunken Toilet' ? 250 : 0;
                  onToolPresetsChange({ slabRoomUsage: usage, slabLiveLoad: ll, slabSunkenMm: sunk });
                }}
              >
                <option value="Living / Bedroom">Living / Bedroom (LL 2.0)</option>
                <option value="Kitchen">Kitchen (LL 3.0)</option>
                <option value="Sunken Toilet">Sunken Toilet (250mm Sunk)</option>
                <option value="Corridor / Lobby">Corridor / Lobby (LL 4.0)</option>
                <option value="Terrace">Terrace (LL 1.5)</option>
              </select>
              <span>Thk (mm):</span>
              <input type="number" value={toolPresets.slabThickness} onChange={(e) => onToolPresetsChange({ slabThickness: Number(e.target.value) })} />
              <span>LL (kPa):</span>
              <input type="number" step={0.5} value={toolPresets.slabLiveLoad} onChange={(e) => onToolPresetsChange({ slabLiveLoad: Number(e.target.value) })} />
              <span className="cad-tip">Click anywhere INSIDE any closed beam bay at +{activeLevelY} mm!</span>
            </>
          )}
          {cadTool === 'add_cantilever' && (
            <>
              <span>Span (mm):</span>
              <input type="number" step={100} min={400} value={toolPresets.cantileverSpanMm} onChange={(e) => onToolPresetsChange({ cantileverSpanMm: Number(e.target.value) })} />
              <span>Thk (mm):</span>
              <input type="number" step={5} min={110} value={toolPresets.slabThickness} onChange={(e) => onToolPresetsChange({ slabThickness: Number(e.target.value) })} />
              <span>Direction:</span>
              <select value={toolPresets.cantileverDir} onChange={(e) => onToolPresetsChange({ cantileverDir: e.target.value as CantileverDirOption })}>
                <option value="AUTO">Auto Outward / Mouse Side (90°)</option>
                <option value="-Z">Top (-Z)</option>
                <option value="+Z">Bottom (+Z)</option>
                <option value="-X">Left (-X)</option>
                <option value="+X">Right (+X)</option>
              </select>
              <span className="cad-tip">Hover near any beam to preview balcony side, then click to attach!</span>
            </>
          )}
          {cadTool === 'measure' && (
            <>
              {measurePts.p1 && activeMeasureTarget ? (
                <span style={{ color: '#38bdf8', fontWeight: 700 }}>
                  📏 L = {Math.round(Math.hypot(activeMeasureTarget.x - measurePts.p1.x, activeMeasureTarget.z - measurePts.p1.z))} mm
                  &nbsp;|&nbsp; ΔX = {activeMeasureTarget.x - measurePts.p1.x} mm
                  &nbsp;|&nbsp; ΔZ = {activeMeasureTarget.z - measurePts.p1.z} mm
                  &nbsp;|&nbsp; θ = {((Math.atan2(activeMeasureTarget.z - measurePts.p1.z, activeMeasureTarget.x - measurePts.p1.x) * 180) / Math.PI).toFixed(1)}°
                </span>
              ) : (
                <span className="cad-tip">Click Point 1 → Click Point 2 to measure exact clear/center-to-center distance & angle!</span>
              )}
              {measurePts.p1 && (
                <button className="cad-mini-tog" onClick={() => setMeasurePts({ p1: null, p2: null })}>
                  Clear Ruler
                </button>
              )}
            </>
          )}
          {cadTool === 'paint_load' && (
            <>
              <select value={toolPresets.paintLoadType} onChange={(e) => onToolPresetsChange({ paintLoadType: e.target.value as any })}>
                <option value="wall_udl">Masonry Wall UDL (kN/m)</option>
                <option value="point_mid">Midspan Point Load (kN)</option>
              </select>
              <button className="cad-mini-tog" onClick={() => onToolPresetsChange({ paintLoadType: 'wall_udl', paintLoadValue: 9.5 })}>9" Brick (9.5)</button>
              <button className="cad-mini-tog" onClick={() => onToolPresetsChange({ paintLoadType: 'wall_udl', paintLoadValue: 4.8 })}>4.5" Wall / AAC (4.8)</button>
              <button className="cad-mini-tog" onClick={() => onToolPresetsChange({ paintLoadType: 'wall_udl', paintLoadValue: 3.2 })}>Parapet (3.2)</button>
              <button className="cad-mini-tog" onClick={() => onToolPresetsChange({ paintLoadType: 'wall_udl', paintLoadValue: 0 })}>Clear Wall (0)</button>
              <input type="number" step={0.5} value={toolPresets.paintLoadValue} onChange={(e) => onToolPresetsChange({ paintLoadValue: Number(e.target.value) })} />
            </>
          )}
          {cadTool === 'divide_beam' && (
            <>
              <span>Split Segments N:</span>
              <input type="number" min={2} max={10} value={toolPresets.divideParts} onChange={(e) => onToolPresetsChange({ divideParts: Number(e.target.value) })} />
              <span className="cad-tip">Click any beam to split it into {toolPresets.divideParts} equal members!</span>
            </>
          )}
          {cadTool === 'apply_props' && (
            <>
              {matchSourceSummary ? (
                <>
                  <span style={{ color: '#4ade80', fontWeight: 700 }}>
                    ✓ Active Source: {matchSourceSummary}
                  </span>
                  <button className="cad-mini-tog on" onClick={() => onChangeMatchSource(null)}>
                    🔄 Pick Different Source
                  </button>
                  <span className="cad-tip">Click any target Beam / Column / Wall / Slab to paste properties (or Alt+Click to pick new source)!</span>
                </>
              ) : (
                <span className="cad-tip">
                  Step 1 (Eyedropper): Click ANY Beam, Column, Shear Wall, or Slab on the canvas to pick its properties!
                </span>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== MAIN INTERACTIVE 2D CAD SVG ==================== */}
      <svg
        ref={svgRef}
        className={`cad2d-svg cursor-${cadTool}`}
        viewBox={`${bounds.minX - pad - pan.x} ${bounds.minZ - pad - pan.y} ${vbWidth / zoom} ${vbHeight / zoom}`}
        onMouseDown={(e) => {
          if (e.button === 0 && cadTool === 'select') {
            const raw = clientToWorldRaw(e.clientX, e.clientY);
            setBoxDrag({
              startClientX: e.clientX,
              startClientY: e.clientY,
              startWorldX: raw.x,
              startWorldZ: raw.z,
              curWorldX: raw.x,
              curWorldZ: raw.z,
              active: false,
            });
          }
        }}
        onClick={handleCanvasPrimaryClick}
      >
        {/* 1. Custom Structural Gridlines & Dimensions */}
        {gridSys.xGrids.map((gx, idx) => (
          <g key={gx.id}>
            <line
              x1={gx.coordMm}
              y1={bounds.minZ - pad * 0.55}
              x2={gx.coordMm}
              y2={bounds.maxZ + pad * 0.45}
              stroke="#1e293b"
              strokeWidth={txtSize * 0.06}
              strokeDasharray={`${txtSize * 0.7} ${txtSize * 0.4}`}
            />
            <circle cx={gx.coordMm} cy={bounds.minZ - pad * 0.68} r={txtSize * 0.85} fill="#0f172a" stroke="#38bdf8" strokeWidth={txtSize * 0.09} />
            <text x={gx.coordMm} y={bounds.minZ - pad * 0.68 + txtSize * 0.32} textAnchor="middle" fill="#38bdf8" fontSize={txtSize * 0.82} fontWeight="bold">
              {gx.label}
            </text>
            {idx < gridSys.xGrids.length - 1 && (
              <text
                x={(gx.coordMm + gridSys.xGrids[idx + 1].coordMm) / 2}
                y={bounds.minZ - pad * 0.32}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize={txtSize * 0.76}
              >
                {gridSys.xGrids[idx + 1].coordMm - gx.coordMm} mm
              </text>
            )}
          </g>
        ))}

        {gridSys.zGrids.map((gz, idx) => (
          <g key={gz.id}>
            <line
              x1={bounds.minX - pad * 0.55}
              y1={gz.coordMm}
              x2={bounds.maxX + pad * 0.45}
              y2={gz.coordMm}
              stroke="#1e293b"
              strokeWidth={txtSize * 0.06}
              strokeDasharray={`${txtSize * 0.7} ${txtSize * 0.4}`}
            />
            <circle cx={bounds.minX - pad * 0.68} cy={gz.coordMm} r={txtSize * 0.85} fill="#0f172a" stroke="#38bdf8" strokeWidth={txtSize * 0.09} />
            <text x={bounds.minX - pad * 0.68} y={gz.coordMm + txtSize * 0.32} textAnchor="middle" fill="#38bdf8" fontSize={txtSize * 0.82} fontWeight="bold">
              {gz.label}
            </text>
            {idx < gridSys.zGrids.length - 1 && (
              <text
                x={bounds.minX - pad * 0.32}
                y={(gz.coordMm + gridSys.zGrids[idx + 1].coordMm) / 2}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize={txtSize * 0.76}
                transform={`rotate(-90 ${bounds.minX - pad * 0.32} ${(gz.coordMm + gridSys.zGrids[idx + 1].coordMm) / 2})`}
              >
                {gridSys.zGrids[idx + 1].coordMm - gz.coordMm} mm
              </text>
            )}
          </g>
        ))}

        {/* 2. Architectural .DXF Ghost Underlay */}
        {project.dxfUnderlay?.visible && (
          <g opacity={project.dxfUnderlay.opacity} pointerEvents="none">
            {project.dxfUnderlay.lines.map((ln, i) => {
              const col = visibleDxfLayers.get(ln.layer);
              if (!col) return null;
              const u = project.dxfUnderlay!;
              return (
                <line
                  key={`ul_${i}`}
                  x1={ln.x1 * u.scaleFactor + u.offsetXMm}
                  y1={ln.z1 * u.scaleFactor + u.offsetZMm}
                  x2={ln.x2 * u.scaleFactor + u.offsetXMm}
                  y2={ln.z2 * u.scaleFactor + u.offsetZMm}
                  stroke={col}
                  strokeWidth={txtSize * 0.09}
                />
              );
            })}
            {project.dxfUnderlay.circles.map((c, i) => {
              const col = visibleDxfLayers.get(c.layer);
              if (!col) return null;
              const u = project.dxfUnderlay!;
              return (
                <circle
                  key={`uc_${i}`}
                  cx={c.x * u.scaleFactor + u.offsetXMm}
                  cy={c.z * u.scaleFactor + u.offsetZMm}
                  r={c.r * u.scaleFactor}
                  fill="none"
                  stroke={col}
                  strokeWidth={txtSize * 0.09}
                />
              );
            })}
            {project.dxfUnderlay.points.map((pt, i) => {
              const col = visibleDxfLayers.get(pt.layer);
              if (!col) return null;
              const u = project.dxfUnderlay!;
              const px = pt.x * u.scaleFactor + u.offsetXMm;
              const pz = pt.z * u.scaleFactor + u.offsetZMm;
              const s = txtSize * 0.45;
              return (
                <g key={`up_${i}`}>
                  <line x1={px - s} y1={pz} x2={px + s} y2={pz} stroke={col} strokeWidth={txtSize * 0.11} />
                  <line x1={px} y1={pz - s} x2={px} y2={pz + s} stroke={col} strokeWidth={txtSize * 0.11} />
                </g>
              );
            })}
            {project.dxfUnderlay.texts.map((t, i) => {
              const col = visibleDxfLayers.get(t.layer);
              if (!col) return null;
              const u = project.dxfUnderlay!;
              return (
                <text
                  key={`ut_${i}`}
                  x={t.x * u.scaleFactor + u.offsetXMm}
                  y={t.z * u.scaleFactor + u.offsetZMm}
                  fill={col}
                  fontSize={Math.max(t.height * u.scaleFactor, txtSize * 0.65)}
                >
                  {t.text}
                </text>
              );
            })}
          </g>
        )}

        {/* 3. Level 0 Footings */}
        {activeLevelY === 0 && designs && (
          <>
            {designs.footings.map((f) => (
              <g
                key={`ftg_${f.supportJointId}`}
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  if (suppressNextClickRef.current) return;
                  e.stopPropagation();
                  handleSelectEntity('joint', f.supportJointId, e.shiftKey);
                }}
              >
                <rect
                  x={f.xMm - f.widthWMm / 2}
                  y={f.zMm - f.lengthLMm / 2}
                  width={f.widthWMm}
                  height={f.lengthLMm}
                  fill={f.isSafe ? 'rgba(99, 102, 241, 0.16)' : 'rgba(239, 68, 68, 0.25)'}
                  stroke={
                    f.supportJointId === selectedJointId || multiJointSet.has(f.supportJointId)
                      ? '#facc15'
                      : f.isSafe
                      ? '#818cf8'
                      : '#ef4444'
                  }
                  strokeWidth={txtSize * 0.14}
                />
                <text
                  x={f.xMm}
                  y={f.zMm + f.lengthLMm / 2 - txtSize * 0.4}
                  textAnchor="middle"
                  fill="#c7d2fe"
                  fontSize={txtSize * 0.72}
                  fontWeight="600"
                >
                  {f.label} ({f.widthWMm}x{f.lengthLMm})
                </text>
              </g>
            ))}
          </>
        )}

        {/* 4. Slabs (Supports Select, Multi-Select & Match Props + True Perpendicular Cantilever Projection!) */}
        {slabsAtLevel.map((s) => {
          const isSel =
            s.id === selectedSlabId ||
            multiSlabSet.has(s.id) ||
            (matchSource?.kind === 'slab' && matchSource.id === s.id);
          const pts = s.cornerJointIds
            .map((id) => jointMap.get(id))
            .filter((j): j is Joint => Boolean(j));
          if (s.type === 'cantilever' && pts.length >= 2) {
            const span = s.cantileverSpanMm || 1200;
            const { dxMm, dzMm } = computeCantileverProjectionOffsetMm(
              pts[0],
              pts[1],
              span,
              s.cantileverDirection || 'AUTO',
              s.cantileverSideSign,
              undefined,
              { x: bounds.cx, z: bounds.cz }
            );
            const poly = `${pts[0].x},${pts[0].z} ${pts[1].x},${pts[1].z} ${pts[1].x + dxMm},${pts[1].z + dzMm} ${pts[0].x + dxMm},${pts[0].z + dzMm}`;
            const cx = (pts[0].x + pts[1].x + dxMm) / 2;
            const cz = (pts[0].z + pts[1].z + dzMm) / 2;
            return (
              <g
                key={`slb_${s.id}`}
                style={{ cursor: cadTool === 'select' || cadTool === 'apply_props' ? 'pointer' : 'crosshair' }}
                onClick={(e) => {
                  if (suppressNextClickRef.current) return;
                  if (cadTool === 'select' || cadTool === 'apply_props') {
                    e.stopPropagation();
                    executeActionOnSlab(s.id, e.altKey, e.shiftKey);
                  }
                }}
              >
                <polygon
                  points={poly}
                  fill={isSel ? 'rgba(250, 204, 21, 0.30)' : 'rgba(245, 158, 11, 0.20)'}
                  stroke={isSel ? '#facc15' : '#f59e0b'}
                  strokeWidth={isSel ? txtSize * 0.16 : txtSize * 0.09}
                />
                <text x={cx} y={cz} textAnchor="middle" fill="#fde68a" fontSize={txtSize * 0.72} fontWeight="600">
                  {s.label} ({s.thickness}mm CANT)
                </text>
              </g>
            );
          }

          if (pts.length < 3) return null;
          const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
          const cz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
          const ordered = [...pts].sort((a, b) => Math.atan2(a.z - cz, a.x - cx) - Math.atan2(b.z - cz, b.x - cx));
          const polyStr = ordered.map((p) => `${p.x},${p.z}`).join(' ');

          const minPx = Math.min(...ordered.map((p) => p.x));
          const maxPx = Math.max(...ordered.map((p) => p.x));
          const minPz = Math.min(...ordered.map((p) => p.z));
          const maxPz = Math.max(...ordered.map((p) => p.z));
          const dx = maxPx - minPx;
          const dz = maxPz - minPz;

          return (
            <g
              key={`slb_${s.id}`}
              style={{ cursor: cadTool === 'select' || cadTool === 'apply_props' ? 'pointer' : 'crosshair' }}
              onClick={(e) => {
                if (suppressNextClickRef.current) return;
                if (cadTool === 'select' || cadTool === 'apply_props') {
                  e.stopPropagation();
                  executeActionOnSlab(s.id, e.altKey, e.shiftKey);
                }
              }}
            >
              <polygon
                points={polyStr}
                fill={
                  isSel
                    ? 'rgba(250, 204, 21, 0.24)'
                    : s.sunkenDepthMm
                    ? 'rgba(168, 85, 247, 0.14)'
                    : 'rgba(56, 189, 248, 0.09)'
                }
                stroke={isSel ? '#facc15' : '#0284c7'}
                strokeWidth={isSel ? txtSize * 0.15 : txtSize * 0.05}
              />
              {showYieldLines && s.type === 'two_way' && ordered.length === 4 && (
                dx >= dz ? (
                  <>
                    <line x1={minPx} y1={minPz} x2={minPx + dz / 2} y2={minPz + dz / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={minPx} y1={maxPz} x2={minPx + dz / 2} y2={minPz + dz / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={maxPx} y1={minPz} x2={maxPx - dz / 2} y2={minPz + dz / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={maxPx} y1={maxPz} x2={maxPx - dz / 2} y2={minPz + dz / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={minPx + dz / 2} y1={minPz + dz / 2} x2={maxPx - dz / 2} y2={minPz + dz / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                  </>
                ) : (
                  <>
                    <line x1={minPx} y1={minPz} x2={minPx + dx / 2} y2={minPz + dx / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={maxPx} y1={minPz} x2={minPx + dx / 2} y2={minPz + dx / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={minPx} y1={maxPz} x2={minPx + dx / 2} y2={maxPz - dx / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={maxPx} y1={maxPz} x2={minPx + dx / 2} y2={maxPz - dx / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                    <line x1={minPx + dx / 2} y1={minPz + dx / 2} x2={minPx + dx / 2} y2={maxPz - dx / 2} stroke="#38bdf8" strokeOpacity={0.45} strokeWidth={txtSize * 0.06} strokeDasharray="60 40" />
                  </>
                )
              )}
              <circle cx={cx} cy={cz} r={txtSize * 1.15} fill="rgba(15, 23, 42, 0.82)" stroke={isSel ? '#facc15' : '#38bdf8'} strokeWidth={txtSize * 0.08} />
              <text x={cx} y={cz - txtSize * 0.12} textAnchor="middle" fill="#e0f2fe" fontSize={txtSize * 0.72} fontWeight="bold">
                {s.label} ({s.thickness})
              </text>
              <text x={cx} y={cz + txtSize * 0.6} textAnchor="middle" fill="#7dd3fc" fontSize={txtSize * 0.52}>
                {s.roomUsage || `${s.liveLoad} kPa`}
              </text>
            </g>
          );
        })}

        {/* 5. Beams + Wide Transparent Hit Corridor + End-Release Hinges + Wall/Point Load Overlay */}
        {beamsAtLevel.map((b) => {
          const j1 = jointMap.get(b.originJointId)!;
          const j2 = jointMap.get(b.terminalJointId)!;
          const isMatchSrc = matchSource?.kind === 'member' && matchSource.id === b.id;
          const isSel = b.id === selectedMemberId || multiMemSet.has(b.id) || isMatchSrc;
          const isHoveredForTool = isBeamOnlyTool && nearestBeamAtCursor?.id === b.id;
          const bRes = designs?.beams.find((x) => x.memberId === b.id);
          const strokeCol = isMatchSrc
            ? '#4ade80'
            : isSel || isHoveredForTool
            ? '#facc15'
            : bRes && !bRes.isSafe
            ? '#ef4444'
            : '#38bdf8';
          const mx = (j1.x + j2.x) / 2;
          const mz = (j1.z + j2.z) / 2;
          const isVertPlan = Math.abs(j2.z - j1.z) > Math.abs(j2.x - j1.x);

          const hasOriginRelease = b.releasesOrigin.some(Boolean);
          const hasTermRelease = b.releasesTerminal.some(Boolean);
          const ptLoadsOnBeam = project.pointLoads.filter((p) => p.memberId === b.id);

          return (
            <g
              key={`bm_${b.id}`}
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                if (suppressNextClickRef.current) return;
                if (
                  cadTool === 'select' ||
                  cadTool === 'offset_beam' ||
                  cadTool === 'add_cantilever' ||
                  cadTool === 'paint_load' ||
                  cadTool === 'divide_beam' ||
                  cadTool === 'apply_props'
                ) {
                  e.stopPropagation();
                  const sp = clientToWorldSnap(e.clientX, e.clientY, e.shiftKey);
                  executeActionOnBeam(b.id, { x: sp.rawX, z: sp.rawZ }, e.altKey, e.shiftKey);
                }
              }}
            >
              <line
                x1={j1.x}
                y1={j1.z}
                x2={j2.x}
                y2={j2.z}
                stroke="rgba(0,0,0,0.001)"
                strokeWidth={Math.max(b.b * 4.2, txtSize * 1.7)}
                strokeLinecap="round"
              />
              <line
                x1={j1.x}
                y1={j1.z}
                x2={j2.x}
                y2={j2.z}
                stroke={strokeCol}
                strokeWidth={isSel || isHoveredForTool ? b.b * 1.45 : b.b}
                strokeLinecap="round"
              />
              {hasOriginRelease && (
                <circle
                  cx={j1.x + 0.12 * (j2.x - j1.x)}
                  cy={j1.z + 0.12 * (j2.z - j1.z)}
                  r={b.b * 0.45}
                  fill="#0f172a"
                  stroke="#fbbf24"
                  strokeWidth={txtSize * 0.1}
                />
              )}
              {hasTermRelease && (
                <circle
                  cx={j2.x - 0.12 * (j2.x - j1.x)}
                  cy={j2.z - 0.12 * (j2.z - j1.z)}
                  r={b.b * 0.45}
                  fill="#0f172a"
                  stroke="#fbbf24"
                  strokeWidth={txtSize * 0.1}
                />
              )}
              <text
                x={isVertPlan ? mx - b.b * 0.9 : mx}
                y={isVertPlan ? mz : mz - b.b * 0.9}
                textAnchor="middle"
                fill={isSel || isHoveredForTool ? '#fef08a' : '#bae6fd'}
                fontSize={txtSize * 0.72}
                fontWeight="600"
                transform={isVertPlan ? `rotate(-90 ${mx - b.b * 0.9} ${mz})` : undefined}
              >
                {showBeamLoadsOverlay && b.wallBrickLoadKnPerM > 0
                  ? `${b.label} [${b.wallBrickLoadKnPerM} kN/m]`
                  : `${b.label} (${b.b}x${b.D})`}
              </text>
              {showBeamLoadsOverlay &&
                ptLoadsOnBeam.map((pl) => {
                  const len = Math.max(Math.hypot(j2.x - j1.x, j2.z - j1.z), 1);
                  const ratio = Math.min(1, Math.max(0, pl.distanceFromOriginMm / len));
                  const px = j1.x + ratio * (j2.x - j1.x);
                  const pz = j1.z + ratio * (j2.z - j1.z);
                  return (
                    <g key={pl.id}>
                      <circle cx={px} cy={pz} r={txtSize * 0.35} fill="#f97316" stroke="#fff" strokeWidth={txtSize * 0.06} />
                      <text x={px} y={pz + txtSize * 0.95} textAnchor="middle" fill="#fdba74" fontSize={txtSize * 0.62} fontWeight="bold">
                        {Math.abs(pl.magnitudeKn)}kN
                      </text>
                    </g>
                  );
                })}
            </g>
          );
        })}

        {/* 6. Columns & Shear Walls (Pass pointer events through during beam-only tools!) */}
        {colsAtLevel.map((c) => {
          const j = jointMap.get(c.terminalJointId) || jointMap.get(c.originJointId)!;
          const isMatchSrc = matchSource?.kind === 'member' && matchSource.id === c.id;
          const isSel = c.id === selectedMemberId || multiMemSet.has(c.id) || isMatchSrc;
          const cRes = designs?.columns.find((x) => x.memberId === c.id);
          const wRes = designs?.shearWalls.find((x) => x.memberId === c.id);
          const safe = cRes ? cRes.isSafe : wRes ? wRes.isSafe : true;
          const fillCol = isMatchSrc
            ? '#4ade80'
            : isSel
            ? '#facc15'
            : !safe
            ? '#ef4444'
            : c.category === 'shear_wall'
            ? '#f43f5e'
            : c.category === 'circular_column'
            ? '#c084fc'
            : '#10b981';

          const rot90 = Math.round(c.alphaDeg) % 180 !== 0;
          const drawW = rot90 ? c.b : c.D;
          const drawH = rot90 ? c.D : c.b;

          return (
            <g
              key={`col_${c.id}`}
              pointerEvents={isBeamOnlyTool ? 'none' : 'auto'}
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                if (suppressNextClickRef.current) return;
                if (cadTool === 'select' || cadTool === 'apply_props') {
                  e.stopPropagation();
                  executeActionOnColumn(c.id, e.altKey, e.shiftKey);
                }
              }}
            >
              {c.category === 'circular_column' ? (
                <circle cx={j.x} cy={j.z} r={c.b / 2} fill={fillCol} stroke="#0f172a" strokeWidth={txtSize * 0.08} />
              ) : (
                <rect
                  x={j.x - drawW / 2}
                  y={j.z - drawH / 2}
                  width={drawW}
                  height={drawH}
                  fill={fillCol}
                  stroke="#0f172a"
                  strokeWidth={txtSize * 0.08}
                />
              )}
              <text
                x={j.x + drawW / 2 + txtSize * 0.35}
                y={j.z - drawH / 2 - txtSize * 0.2}
                fill={isSel ? '#fef08a' : '#a7f3d0'}
                fontSize={txtSize * 0.76}
                fontWeight="bold"
              >
                {c.label}
              </text>
            </g>
          );
        })}

        {/* 7. Joints (Pass pointer events through during beam-only & Match Props tools!) */}
        {jointsAtLevel.map((j) => {
          const isJntSel = j.id === selectedJointId || multiJointSet.has(j.id);
          return (
            <circle
              key={`jnt_${j.id}`}
              cx={j.x}
              cy={j.z}
              r={isJntSel ? txtSize * 0.52 : txtSize * 0.25}
              fill={isJntSel ? '#facc15' : j.isSupport ? '#22c55e' : '#f8fafc'}
              pointerEvents={cadTool === 'select' ? 'auto' : 'none'}
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                if (suppressNextClickRef.current) return;
                if (cadTool === 'select') {
                  e.stopPropagation();
                  handleSelectEntity('joint', j.id, e.shiftKey);
                }
              }}
            />
          );
        })}

        {/* 8. Center of Mass (CM) & Center of Stiffness (CS) */}
        {showCmCs && floorSummary && (
          <g pointerEvents="none">
            <line
              x1={floorSummary.centerOfMassX}
              y1={floorSummary.centerOfMassZ}
              x2={floorSummary.centerOfStiffnessX}
              y2={floorSummary.centerOfStiffnessZ}
              stroke="#f43f5e"
              strokeWidth={txtSize * 0.1}
              strokeDasharray="50 30"
            />
            <circle cx={floorSummary.centerOfMassX} cy={floorSummary.centerOfMassZ} r={txtSize * 0.6} fill="rgba(244,63,94,0.28)" stroke="#f43f5e" strokeWidth={txtSize * 0.11} />
            <text x={floorSummary.centerOfMassX + txtSize * 0.75} y={floorSummary.centerOfMassZ - txtSize * 0.25} fill="#fda4af" fontSize={txtSize * 0.72} fontWeight="bold">
              CM
            </text>
            <circle cx={floorSummary.centerOfStiffnessX} cy={floorSummary.centerOfStiffnessZ} r={txtSize * 0.6} fill="rgba(34,211,238,0.25)" stroke="#22d3ee" strokeWidth={txtSize * 0.11} />
            <text x={floorSummary.centerOfStiffnessX + txtSize * 0.75} y={floorSummary.centerOfStiffnessZ + txtSize * 0.8} fill="#67e8f9" fontSize={txtSize * 0.72} fontWeight="bold">
              CS
            </text>
          </g>
        )}

        {/* 9A. LIVE CANTILEVER BALCONY HOVER GHOST PREVIEW */}
        {cadTool === 'add_cantilever' && nearestBeamAtCursor && (() => {
          const j1 = jointMap.get(nearestBeamAtCursor.originJointId);
          const j2 = jointMap.get(nearestBeamAtCursor.terminalJointId);
          if (!j1 || !j2) return null;
          const span = Math.max(400, toolPresets.cantileverSpanMm || 1200);
          const { dxMm, dzMm } = computeCantileverProjectionOffsetMm(
            j1,
            j2,
            span,
            toolPresets.cantileverDir,
            undefined,
            { x: cursorSnap.rawX, z: cursorSnap.rawZ },
            { x: bounds.cx, z: bounds.cz }
          );
          const poly = `${j1.x},${j1.z} ${j2.x},${j2.z} ${j2.x + dxMm},${j2.z + dzMm} ${j1.x + dxMm},${j1.z + dzMm}`;
          const cx = (j1.x + j2.x + dxMm) / 2;
          const cz = (j1.z + j2.z + dzMm) / 2;
          return (
            <g pointerEvents="none">
              <polygon
                points={poly}
                fill="rgba(250, 204, 21, 0.24)"
                stroke="#facc15"
                strokeWidth={txtSize * 0.13}
                strokeDasharray="130 70"
              />
              <text x={cx} y={cz} textAnchor="middle" fill="#fef08a" fontSize={txtSize * 0.74} fontWeight="bold">
                + CANTILEVER ({span} mm on {nearestBeamAtCursor.label})
              </text>
            </g>
          );
        })()}

        {/* 9B. LIVE PARALLEL OFFSET BEAM HOVER PREVIEW */}
        {cadTool === 'offset_beam' && nearestBeamAtCursor && (() => {
          const j1 = jointMap.get(nearestBeamAtCursor.originJointId);
          const j2 = jointMap.get(nearestBeamAtCursor.terminalJointId);
          if (!j1 || !j2) return null;
          const bx = j2.x - j1.x;
          const bz = j2.z - j1.z;
          const bLen = Math.max(Math.hypot(bx, bz), 1);
          const nx = -bz / bLen;
          const nz = bx / bLen;
          const midX = 0.5 * (j1.x + j2.x);
          const midZ = 0.5 * (j1.z + j2.z);
          const sign = (cursorSnap.rawX - midX) * nx + (cursorSnap.rawZ - midZ) * nz >= 0 ? 1 : -1;
          const dist = Math.max(150, Math.abs(toolPresets.offsetDistMm));
          const dxOff = Math.round(nx * sign * dist);
          const dzOff = Math.round(nz * sign * dist);
          return (
            <g pointerEvents="none">
              <line
                x1={midX}
                y1={midZ}
                x2={midX + dxOff}
                y2={midZ + dzOff}
                stroke="#22d3ee"
                strokeWidth={txtSize * 0.1}
                strokeDasharray="80 50"
              />
              <line
                x1={j1.x + dxOff}
                y1={j1.z + dzOff}
                x2={j2.x + dxOff}
                y2={j2.z + dzOff}
                stroke="#22d3ee"
                strokeWidth={nearestBeamAtCursor.b}
                strokeOpacity={0.75}
                strokeDasharray="160 80"
              />
              <text
                x={midX + dxOff}
                y={midZ + dzOff - txtSize * 0.6}
                textAnchor="middle"
                fill="#67e8f9"
                fontSize={txtSize * 0.74}
                fontWeight="bold"
              >
                + OFFSET BEAM ({dist} mm from {nearestBeamAtCursor.label})
              </text>
            </g>
          );
        })()}

        {/* 9C. LIVE PRECISION RULER / MEASURE OVERLAY */}
        {measurePts.p1 && activeMeasureTarget && (() => {
          const p1 = measurePts.p1;
          const p2 = activeMeasureTarget;
          const dx = p2.x - p1.x;
          const dz = p2.z - p1.z;
          const len = Math.round(Math.hypot(dx, dz));
          const ang = ((Math.atan2(dz, dx) * 180) / Math.PI).toFixed(1);
          const mx = (p1.x + p2.x) / 2;
          const mz = (p1.z + p2.z) / 2;
          return (
            <g pointerEvents="none">
              <line x1={p1.x} y1={p1.z} x2={p2.x} y2={p1.z} stroke="#94a3b8" strokeWidth={txtSize * 0.07} strokeDasharray="70 50" />
              <line x1={p2.x} y1={p1.z} x2={p2.x} y2={p2.z} stroke="#94a3b8" strokeWidth={txtSize * 0.07} strokeDasharray="70 50" />
              <line x1={p1.x} y1={p1.z} x2={p2.x} y2={p2.z} stroke="#38bdf8" strokeWidth={txtSize * 0.14} />
              <circle cx={p1.x} cy={p1.z} r={txtSize * 0.36} fill="#38bdf8" />
              <circle cx={p2.x} cy={p2.z} r={txtSize * 0.36} fill="#facc15" />
              <rect
                x={mx - txtSize * 5.2}
                y={mz - txtSize * 1.35}
                width={txtSize * 10.4}
                height={txtSize * 1.75}
                rx={txtSize * 0.25}
                fill="rgba(15, 23, 42, 0.94)"
                stroke="#38bdf8"
                strokeWidth={txtSize * 0.09}
              />
              <text x={mx} y={mz - txtSize * 0.22} textAnchor="middle" fill="#e0f2fe" fontSize={txtSize * 0.72} fontWeight="bold">
                L={len}mm | ΔX={dx} | ΔZ={dz} ({ang}°)
              </text>
            </g>
          );
        })()}

        {/* 9D. LIVE BEAM RUBBER-BAND & COLUMN/WALL GHOST PREVIEWS */}
        {cadTool === 'draw_beam' && beamStartPt && (
          <g pointerEvents="none">
            <line
              x1={beamStartPt.x}
              y1={beamStartPt.z}
              x2={cursorSnap.x}
              y2={cursorSnap.z}
              stroke="#facc15"
              strokeWidth={toolPresets.beamB}
              strokeOpacity={0.55}
              strokeDasharray="160 90"
            />
            <rect
              x={(beamStartPt.x + cursorSnap.x) / 2 - txtSize * 3.1}
              y={(beamStartPt.z + cursorSnap.z) / 2 - txtSize * 1.1}
              width={txtSize * 6.2}
              height={txtSize * 1.5}
              rx={txtSize * 0.25}
              fill="#0f172a"
              stroke="#facc15"
              strokeWidth={txtSize * 0.08}
            />
            <text
              x={(beamStartPt.x + cursorSnap.x) / 2}
              y={(beamStartPt.z + cursorSnap.z) / 2 - txtSize * 0.1}
              textAnchor="middle"
              fill="#fef08a"
              fontSize={txtSize * 0.74}
              fontWeight="bold"
            >
              L = {rubberBandLen} mm ({rubberBandAngle}°)
            </text>
          </g>
        )}

        {(cadTool === 'place_column' || cadTool === 'place_wall') && (
          <g pointerEvents="none" opacity={0.65}>
            {cadTool === 'place_column' && toolPresets.colCategory === 'circular_column' ? (
              <circle cx={cursorSnap.x} cy={cursorSnap.z} r={toolPresets.colB / 2} fill="#c084fc" stroke="#fff" strokeWidth={txtSize * 0.08} />
            ) : (
              (() => {
                const isWall = cadTool === 'place_wall';
                const b = isWall ? toolPresets.wallTw : toolPresets.colB;
                const D = isWall ? toolPresets.wallLw : toolPresets.colD;
                const rot = (isWall ? toolPresets.wallAlphaDeg : toolPresets.colAlphaDeg) % 180 !== 0;
                const w = rot ? b : D;
                const h = rot ? D : b;
                return (
                  <rect
                    x={cursorSnap.x - w / 2}
                    y={cursorSnap.z - h / 2}
                    width={w}
                    height={h}
                    fill={isWall ? '#f43f5e' : '#10b981'}
                    stroke="#facc15"
                    strokeWidth={txtSize * 0.1}
                  />
                );
              })()
            )}
          </g>
        )}

        {/* 9E. AUTOCAD WINDOW (BLUE) / CROSSING (GREEN DASHED) DRAG-BOX RECTANGLE */}
        {boxDrag?.active && (() => {
          const isCrossing = boxDrag.curWorldX < boxDrag.startWorldX;
          const rx = Math.min(boxDrag.startWorldX, boxDrag.curWorldX);
          const rz = Math.min(boxDrag.startWorldZ, boxDrag.curWorldZ);
          const rw = Math.abs(boxDrag.curWorldX - boxDrag.startWorldX);
          const rh = Math.abs(boxDrag.curWorldZ - boxDrag.startWorldZ);
          return (
            <g pointerEvents="none">
              <rect
                x={rx}
                y={rz}
                width={rw}
                height={rh}
                fill={isCrossing ? 'rgba(34, 197, 94, 0.16)' : 'rgba(59, 130, 246, 0.16)'}
                stroke={isCrossing ? '#22c55e' : '#3b82f6'}
                strokeWidth={txtSize * 0.11}
                strokeDasharray={isCrossing ? `${txtSize * 0.55} ${txtSize * 0.35}` : undefined}
              />
              <text
                x={rx + txtSize * 0.35}
                y={rz - txtSize * 0.3}
                fill={isCrossing ? '#4ade80' : '#60a5fa'}
                fontSize={txtSize * 0.68}
                fontWeight="bold"
              >
                {isCrossing ? 'CROSSING (Touch)' : 'WINDOW (Inside)'}
              </text>
            </g>
          );
        })()}

        {/* Magnetic OSNAP Indicator */}
        {cadTool !== 'select' && (
          <g pointerEvents="none">
            {cursorSnap.kind === 'JOINT' && (
              <rect
                x={cursorSnap.x - txtSize * 0.48}
                y={cursorSnap.z - txtSize * 0.48}
                width={txtSize * 0.96}
                height={txtSize * 0.96}
                fill="none"
                stroke="#facc15"
                strokeWidth={txtSize * 0.12}
              />
            )}
            {cursorSnap.kind === 'GRID' && (
              <polygon
                points={`${cursorSnap.x},${cursorSnap.z - txtSize * 0.6} ${cursorSnap.x + txtSize * 0.6},${cursorSnap.z} ${cursorSnap.x},${cursorSnap.z + txtSize * 0.6} ${cursorSnap.x - txtSize * 0.6},${cursorSnap.z}`}
                fill="none"
                stroke="#22d3ee"
                strokeWidth={txtSize * 0.12}
              />
            )}
            {cursorSnap.kind === 'MIDPOINT' && (
              <polygon
                points={`${cursorSnap.x},${cursorSnap.z - txtSize * 0.55} ${cursorSnap.x + txtSize * 0.55},${cursorSnap.z + txtSize * 0.45} ${cursorSnap.x - txtSize * 0.55},${cursorSnap.z + txtSize * 0.45}`}
                fill="none"
                stroke="#4ade80"
                strokeWidth={txtSize * 0.12}
              />
            )}
            {cursorSnap.kind === 'DXF' && (
              <circle
                cx={cursorSnap.x}
                cy={cursorSnap.z}
                r={txtSize * 0.52}
                fill="none"
                stroke="#f59e0b"
                strokeWidth={txtSize * 0.12}
              />
            )}
          </g>
        )}
      </svg>

      {/* ==================== BOTTOM LIVE CAD COORDINATE, SNAP & COMMAND INPUT HUD ==================== */}
      <div className="cad-bottom-hud">
        <span>
          <strong>Lvl:</strong> {activeLevelY === 0 ? '0 mm' : `+${activeLevelY} mm`}
        </span>
        <span>
          <strong>X:</strong> {cursorSnap.x} &nbsp; <strong>Z:</strong> {cursorSnap.z} mm
        </span>
        <span className={`snap-badge kind-${cursorSnap.kind.toLowerCase()}`}>
          {cursorSnap.kind} {cursorSnap.label ? `(${cursorSnap.label})` : ''}
        </span>

        <form className="cad-cmd-form" onSubmit={handleCoordinateCommandSubmit}>
          <input
            className="cad-cmd-input"
            value={coordCmd}
            onChange={(e) => setCoordCmd(e.target.value)}
            placeholder="Coord / Dist: X,Z | @dX,dZ | @L<Ang | Length ↵"
            title="Exact Coordinate Entry: e.g. '4000,3000' (Abs), '@3500,0' (Rel), '@4000<90' (Polar), or '3425' (Direct Distance along cursor)"
          />
          <button type="submit" className="cad-mini-tog on">
            Go ↵
          </button>
        </form>
      </div>
    </div>
  );
};
