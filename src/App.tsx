import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AnalysisResults,
  BeamManualOverride,
  ColumnManualOverride,
  FootingManualOverride,
  FoundationTypeChoice,
  StructuralProject,
} from './types/structural';
import { runFullStructuralAnalysis } from './engine/femSolver';
import { BuildingDesignBundle, runCompleteBuildingDesign } from './engine/foundations';
import {
  BoqSummary,
  generateBbsAndBoq,
  generatePrintableCalculationReportHtml,
} from './engine/bbsBoqReport';
import { exportIndianSiteDrawingDxf, parseDxfCenterlineToProject } from './engine/dxfCad';
import { createShowcaseTowerPreset, createVillaPreset } from './engine/presets';
import {
  applyMatchedPropertiesToTarget,
  attachCantileverSlabToBeam,
  createBlankScratchProject,
  divideBeamIntoSegments,
  ensureGridSystem,
  extractDxfLayersAndUnderlay,
  MatchPropertySource,
  validateModelReadiness,
} from './engine/cadOperations';
import { Viewport3D, ViewportColorMode } from './components/Viewport3D';
import { ActiveCadToolPresets, CadToolMode, PlanCad2D } from './components/PlanCad2D';
import { DesignInspectorPanel } from './components/DesignInspectorPanel';
import { ModelDescriberPanel } from './components/ModelDescriberPanel';
import {
  GridAndStoreyManagerModal,
  SmartDxfStudioModal,
} from './components/GridAndDxfManagerModal';
import {
  BottomTabId,
  BuildingWizardModal,
  EngineeringBottomDrawer,
} from './components/ModalsAndTables';
import { OptimizationModal, ReportPreviewModal } from './components/OptimizationModal';
import { CadMultiSelection, EMPTY_MULTI_SELECTION } from './engine/precisionCad';
import { optimizeWholeStructure } from './engine/structureOptimizer';

type WorkspaceLayoutMode = 'split' | '3d_only' | '2d_only';
type WorkflowStage = 'model_describe' | 'analyze_design';

export const App: React.FC = () => {
  const [project, setProject] = useState<StructuralProject>(() => createShowcaseTowerPreset());
  const [historyPast, setHistoryPast] = useState<StructuralProject[]>([]);
  const [historyFuture, setHistoryFuture] = useState<StructuralProject[]>([]);

  const [workflowStage, setWorkflowStage] = useState<WorkflowStage>('model_describe');
  const [autoSolveOnEdit, setAutoSolveOnEdit] = useState<boolean>(true);

  const [analysis, setAnalysis] = useState<AnalysisResults | null>(null);
  const [designs, setDesigns] = useState<BuildingDesignBundle | null>(null);
  const [boq, setBoq] = useState<BoqSummary | null>(null);
  const [solveTimeMs, setSolveTimeMs] = useState<number>(0);
  const lastActionRef = React.useRef<string>('');
  const [statusMessage, setStatusMessage] = useState<string>(
    'Stage 1: Build Model from Scratch or DXF & Add Describing Details -> Stage 2: Run 3D FEM & RCC Design'
  );

  // Interactive 2D CAD Tool State
  const [cadTool, setCadTool] = useState<CadToolMode>('select');
  const [matchSource, setMatchSource] = useState<MatchPropertySource | null>(null);
  const [toolPresets, setToolPresets] = useState<ActiveCadToolPresets>({
    beamB: 230,
    beamD: 450,
    beamWallLoadKnM: 8.5,
    beamGroupTag: 'Primary Frame',
    offsetDistMm: 1200,
    colCategory: 'column',
    colB: 300,
    colD: 450,
    colAlphaDeg: 0,
    colScope: 'all_storeys',
    wallTw: 230,
    wallLw: 1500,
    wallAlphaDeg: 0,
    slabThickness: 125,
    slabLiveLoad: 2.0,
    slabFloorFinish: 1.2,
    slabRoomUsage: 'Living / Bedroom',
    slabSunkenMm: 0,
    cantileverSpanMm: 1200,
    cantileverDir: 'AUTO',
    paintLoadType: 'wall_udl',
    paintLoadValue: 9.5,
    divideParts: 2,
    fck: 25,
    fy: 500,
  });

  // Viewport & Selection State
  const [layoutMode, setLayoutMode] = useState<WorkspaceLayoutMode>('split');
  const [activeCaseId, setActiveCaseId] = useState<string>('ULS1');
  const [colorMode, setColorMode] = useState<ViewportColorMode>('category');
  const [deformedScale, setDeformedScale] = useState<number>(0);
  const [animateMode, setAnimateMode] = useState<{ active: boolean; dir: 'X' | 'Z'; modeIdx: number }>({
    active: false,
    dir: 'X',
    modeIdx: 0,
  });
  const [showSlabs3D, setShowSlabs3D] = useState<boolean>(true);
  const [showFootings3D, setShowFootings3D] = useState<boolean>(true);
  const [showYieldLines2D, setShowYieldLines2D] = useState<boolean>(true);
  const [showCmCs2D, setShowCmCs2D] = useState<boolean>(true);
  const [showBeamLoads2D, setShowBeamLoads2D] = useState<boolean>(true);
  const [filter3DLevel, setFilter3DLevel] = useState<number | null>(null);
  // Default to +4650 mm (1st Floor Slab with full beams, slabs & cantilever balcony!)
  const [active2DLevelY, setActive2DLevelY] = useState<number>(4650);

  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [selectedJointId, setSelectedJointId] = useState<number | null>(null);
  const [selectedSlabId, setSelectedSlabId] = useState<number | null>(null);
  const [multiSelection, setMultiSelection] = useState<CadMultiSelection>(EMPTY_MULTI_SELECTION);
  const [bottomTab, setBottomTab] = useState<BottomTabId>('seismic_wind');

  // Modals
  const [showWizard, setShowWizard] = useState<boolean>(false);
  const [showDxfStudio, setShowDxfStudio] = useState<boolean>(false);
  const [showGridManager, setShowGridManager] = useState<boolean>(false);
  const [showOptimizerModal, setShowOptimizerModal] = useState<boolean>(false);
  const [showReportModal, setShowReportModal] = useState<boolean>(false);
  const [showAboutOssModal, setShowAboutOssModal] = useState<boolean>(false);

  const gridSys = useMemo(() => ensureGridSystem(project), [project]);
  const levelsList = useMemo(() => {
    const setY = new Set<number>([
      ...gridSys.storeys.map((s) => Math.round(s.levelY)),
      ...project.joints.map((j) => Math.round(j.y)),
    ]);
    return Array.from(setY).sort((a, b) => a - b);
  }, [gridSys.storeys, project.joints]);

  useEffect(() => {
    if (!levelsList.includes(active2DLevelY)) {
      const slabLvl = project.slabs[0]?.levelY;
      if (slabLvl && levelsList.includes(Math.round(slabLvl))) {
        setActive2DLevelY(Math.round(slabLvl));
      } else {
        setActive2DLevelY(levelsList[2] ?? levelsList[1] ?? levelsList[0] ?? 0);
      }
    }
  }, [levelsList, active2DLevelY, project.slabs]);

  const executeFullPipeline = useCallback((targetProj: StructuralProject, switchStage = false) => {
    const readiness = validateModelReadiness(targetProj);
    if (!readiness.isReadyForAnalysis) {
      setAnalysis(null);
      setDesigns(null);
      setBoq(null);
      setStatusMessage(
        'Modeling Mode: Place columns/supports and draw beams on the 2D CAD Plan. Click "Run FEM & Design" once ready.'
      );
      return;
    }

    try {
      const t0 = performance.now();
      const ana = runFullStructuralAnalysis(targetProj);
      const des = runCompleteBuildingDesign(targetProj, ana);
      const bq = generateBbsAndBoq(targetProj, des);
      const dt = Math.round(performance.now() - t0);
      setAnalysis(ana);
      setDesigns(des);
      setBoq(bq);
      setSolveTimeMs(dt);
      if (switchStage) setWorkflowStage('analyze_design');
      const solveSummary = `Solved ${targetProj.joints.length} Joints, ${targetProj.members.length} Members & ${targetProj.slabs.length} Slabs in ${dt} ms — ${
        des.allElementsSafe ? '100% IS Code Safe' : `${des.unsafeCount} items need review`
      }`;
      setStatusMessage(
        lastActionRef.current ? `✓ ${lastActionRef.current}  ·  ${solveSummary}` : solveSummary
      );
    } catch (err) {
      setStatusMessage(`Model Notice: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  useEffect(() => {
    if (autoSolveOnEdit || workflowStage === 'analyze_design') {
      executeFullPipeline(project, false);
    }
  }, [project, autoSolveOnEdit, workflowStage, executeFullPipeline]);

  const mutateProject = useCallback(
    (updater: (prev: StructuralProject) => StructuralProject, msg?: string) => {
      if (msg) {
        lastActionRef.current = msg;
        setStatusMessage(`✓ ${msg}`);
      }
      setProject((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setHistoryPast((h) => [...h.slice(-29), prev]);
        setHistoryFuture([]);
        return next;
      });
    },
    []
  );

  const loadFreshProject = useCallback(
    (newProj: StructuralProject, targetStage: WorkflowStage = 'model_describe') => {
      setHistoryPast((h) => [...h.slice(-29), project]);
      setHistoryFuture([]);
      setSelectedMemberId(null);
      setSelectedJointId(null);
      setSelectedSlabId(null);
      setMultiSelection(EMPTY_MULTI_SELECTION);
      setMatchSource(null);
      setFilter3DLevel(null);
      setCadTool('select');
      setWorkflowStage(targetStage);
      setProject(newProj);
    },
    [project]
  );

  const handleCadToolSwitch = useCallback(
    (nextTool: CadToolMode) => {
      setCadTool(nextTool);
      if (nextTool === 'apply_props') {
        // Auto-seed Match Props source from currently selected Member or Slab!
        if (!matchSource) {
          if (selectedMemberId !== null) {
            const m = project.members.find((x) => x.id === selectedMemberId);
            if (m) {
              setMatchSource({ kind: 'member', id: m.id });
              setStatusMessage(
                `Match Props Active (Source: ${m.label} ${m.b}×${m.D}) — Click target members to paste, or click "Pick Different Source"!`
              );
              return;
            }
          }
          if (selectedSlabId !== null) {
            const s = project.slabs.find((x) => x.id === selectedSlabId);
            if (s) {
              setMatchSource({ kind: 'slab', id: s.id });
              setStatusMessage(
                `Match Props Active (Source: Slab ${s.label} ${s.thickness}mm) — Click target slabs to paste!`
              );
              return;
            }
          }
          setStatusMessage('Match Props: Click any Beam, Column, Shear Wall, or Slab to pick its properties!');
        }
      }
    },
    [matchSource, selectedMemberId, selectedSlabId, project.members, project.slabs]
  );

  // 3D Viewport member click ALSO supports Match Props, Cantilever, Paint Load & Split!
  const handle3DMemberClick = useCallback(
    (memberId: number) => {
      if (cadTool === 'apply_props') {
        const mem = project.members.find((m) => m.id === memberId);
        if (!matchSource) {
          setMatchSource({ kind: 'member', id: memberId });
          setSelectedMemberId(memberId);
          setStatusMessage(`Picked Source ${mem?.label || '#' + memberId} in 3D — Now click target members to paste!`);
          return;
        }
        let msg = '';
        mutateProject((prev) => {
          const res = applyMatchedPropertiesToTarget(prev, matchSource, { kind: 'member', id: memberId });
          msg = res.message;
          return res.project;
        });
        if (msg) setStatusMessage(msg);
        return;
      }

      if (cadTool === 'add_cantilever') {
        let msg = '';
        mutateProject((prev) => {
          const res = attachCantileverSlabToBeam(prev, memberId, {
            spanMm: toolPresets.cantileverSpanMm,
            direction: toolPresets.cantileverDir,
            thicknessMm: toolPresets.slabThickness,
            fck: toolPresets.fck,
            fy: toolPresets.fy,
          });
          msg = res.message;
          return res.project;
        });
        if (msg) setStatusMessage(msg);
        return;
      }

      if (cadTool === 'divide_beam') {
        mutateProject(
          (prev) => divideBeamIntoSegments(prev, memberId, toolPresets.divideParts),
          `Divided member into ${toolPresets.divideParts} segments`
        );
        return;
      }

      if (cadTool === 'paint_load') {
        mutateProject(
          (prev) => ({
            ...prev,
            members: prev.members.map((m) =>
              m.id === memberId && m.category === 'beam'
                ? { ...m, wallBrickLoadKnPerM: Math.abs(toolPresets.paintLoadValue) }
                : m
            ),
          }),
          `Applied ${Math.abs(toolPresets.paintLoadValue)} kN/m Wall UDL`
        );
        return;
      }

      setSelectedJointId(null);
      setSelectedSlabId(null);
      setSelectedMemberId(memberId);
      setMultiSelection({ memberIds: [memberId], slabIds: [], jointIds: [] });
    },
    [cadTool, matchSource, project.members, mutateProject, toolPresets]
  );

  const handleUndo = useCallback(() => {
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryPast((h) => h.slice(0, -1));
    setHistoryFuture((f) => [project, ...f]);
    setProject(prev);
  }, [historyPast, project]);

  const handleRedo = useCallback(() => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryFuture((f) => f.slice(1));
    setHistoryPast((h) => [...h, project]);
    setProject(next);
  }, [historyFuture, project]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleStartBlankScratchModel = () => {
    const blank = createBlankScratchProject('New Custom Building Model');
    loadFreshProject(blank, 'model_describe');
    setLayoutMode('split');
    setActive2DLevelY(4650);
    setCadTool('place_column');
    setStatusMessage(
      'Blank CAD Canvas Ready! Step 1: Click grid intersections to place Columns -> Step 2: Draw Beams -> Step 3: 1-Click Slabs -> Step 4: Describe & Run Design!'
    );
  };

  const handleAutoOptimizeAll = () => {
    const res = optimizeWholeStructure(project, {
      mode: 'balanced_grouped',
      enforcePracticalBeamGrouping: true,
      enforceColumnTelescoping: true,
      optimizeSlabThickness: true,
      resetSpanBasedTrialSizes: false,
      standardizeGroupReinforcement: true,
    });
    mutateProject(
      () => res.optimizedProject,
      `Auto-designed & standardized all sizes and TMT reinforcement (${res.report.after.unsafeCount === 0 ? '100% IS Safe' : res.report.after.unsafeCount + ' unsafe'}) — Applied to Schedules & Report`
    );
    setWorkflowStage('analyze_design');
  };

  const handleExportDxf = () => {
    if (!designs) {
      setStatusMessage('Run FEM & RCC Design first to generate full GFC Site Drawings (.DXF).');
      return;
    }
    const dxfContent = exportIndianSiteDrawingDxf(project, designs);
    const blob = new Blob([dxfContent], { type: 'application/dxf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.namePlate.projectTitle.replace(/[^a-z0-9]+/gi, '_')}_SiteDrawings.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCalcReport = () => {
    if (!analysis || !designs || !boq) return;
    setShowReportModal(true);
  };

  const handleSaveProjectJson = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.namePlate.projectTitle.replace(/[^a-z0-9]+/gi, '_')}.openrcc.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const quickLoadSampleCommercialHubDxf = async () => {
    try {
      const res = await fetch('./samples/openrcc_commercial_hub.dxf');
      const txt = await res.text();
      const underlay = extractDxfLayersAndUnderlay(txt, 'openrcc_commercial_hub.dxf');
      const imported = parseDxfCenterlineToProject(txt, {
        projectName: 'OpenRCC Commercial Hub (3D Multi-Storey DXF Frame)',
        numberOfStoreys: 3,
        plinthHeightMm: 1500,
        storeyHeightMm: 3000,
        beamB: 230,
        beamD: 450,
        colB: 300,
        colD: 450,
        slabThicknessMm: 125,
        fck: 25,
        fy: 500,
        wallBrickLoadKnPerM: 8.5,
      });
      imported.dxfUnderlay = underlay;
      loadFreshProject(imported, 'model_describe');
    } catch (err) {
      setStatusMessage(`Could not load sample DXF: ${String(err)}`);
    }
  };

  const readiness = useMemo(() => validateModelReadiness(project), [project]);

  return (
    <div className="app-shell">
      {/* ==================== TOP OPENRCC STUDIO RIBBON ==================== */}
      <header className="top-ribbon">
        <div className="brand-block">
          <div className="brand-logo" title="OpenRCC — Open-Source Structural Engineering Suite">
            <svg width="22" height="22" viewBox="0 0 64 64" fill="none">
              <path d="M32 8L54 20V44L32 56L10 44V20L32 8Z" stroke="#fff" strokeWidth="5" strokeLinejoin="round" />
              <path d="M32 8V32M32 32L54 20M32 32L10 20M32 32V56" stroke="#fde047" strokeWidth="4" strokeLinecap="round" />
            </svg>
          </div>
          <div>
            <div className="brand-title">
              OpenRCC <span className="pro-tag">v1.0 · MIT OSS</span>
            </div>
            <div className="brand-sub">Open-Source 3D Space-Frame FEM · Precision 2D CAD · IS-Code RCC Suite</div>
          </div>
        </div>

        <div className="ribbon-group">
          <button className="rb-btn new-blank" onClick={handleStartBlankScratchModel} title="Start from zero on custom grids">
            ✦ Blank CAD
          </button>
          <button className="rb-btn" onClick={() => setShowGridManager(true)} title="Edit X/Z Gridlines & Storey Levels">
            ⌗ Grids
          </button>
          <button className="rb-btn accent" onClick={() => setShowDxfStudio(true)} title="Ghost Underlay Trace OR Auto-Convert DXF">
            ⇪ DXF Studio
          </button>
          <button className="rb-btn" onClick={() => setShowWizard(true)}>
            ⊞ Parametric
          </button>
          <select
            className="rb-select"
            value=""
            onChange={(e) => {
              if (e.target.value === 'tower') loadFreshProject(createShowcaseTowerPreset(), 'model_describe');
              else if (e.target.value === 'villa') loadFreshProject(createVillaPreset(), 'model_describe');
              else if (e.target.value === 'hub_dxf') quickLoadSampleCommercialHubDxf();
            }}
          >
            <option value="" disabled>Benchmarks...</option>
            <option value="tower">Emerald Meridian G+4 Tower</option>
            <option value="villa">Cedar Courtyard G+2 Residence</option>
            <option value="hub_dxf">OpenRCC Commercial Hub (.DXF)</option>
          </select>
          <button className="rb-btn" onClick={handleSaveProjectJson} title="Save .openrcc.json">
            💾
          </button>
          <label className="rb-btn" title="Open .openrcc.json">
            📂
            <input
              type="file"
              accept=".json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const r = new FileReader();
                r.onload = () => {
                  try {
                    const parsed = JSON.parse(String(r.result)) as StructuralProject;
                    if (parsed.joints && parsed.members) loadFreshProject(parsed, 'model_describe');
                  } catch {
                    setStatusMessage('Invalid OpenRCC project JSON file.');
                  }
                };
                r.readAsText(file);
              }}
            />
          </label>
          <button className="rb-btn" disabled={historyPast.length === 0} onClick={handleUndo} title="Undo (Ctrl+Z)">
            ↶
          </button>
          <button className="rb-btn" disabled={historyFuture.length === 0} onClick={handleRedo} title="Redo (Ctrl+Y)">
            ↷
          </button>
          <button className="rb-btn" onClick={() => setShowAboutOssModal(true)} title="About OpenRCC Clean-Room Architecture & MIT License">
            ★ OSS
          </button>
        </div>

        <div className="workflow-stepper">
          <button
            className={`wf-step ${workflowStage === 'model_describe' ? 'active' : ''}`}
            onClick={() => setWorkflowStage('model_describe')}
          >
            ① CAD Model & Specs ({readiness.readyScorePercent}%)
          </button>
          <button
            className={`wf-step ${workflowStage === 'analyze_design' ? 'active' : ''}`}
            disabled={!readiness.isReadyForAnalysis}
            onClick={() => {
              executeFullPipeline(project, true);
              setWorkflowStage('analyze_design');
            }}
          >
            ② 3D FEM & RCC Design {solveTimeMs > 0 ? `(${solveTimeMs}ms)` : ''}
          </button>
        </div>

        <div className="ribbon-group">
          <button
            className="rb-btn opt-rocket"
            disabled={!readiness.isReadyForAnalysis}
            onClick={() => setShowOptimizerModal(true)}
            title="1-Click Whole-Structure Auto-Sizer & IS Code Steel/Cost Optimizer"
          >
            🚀 Optimize Structure
          </button>
          <button className="rb-btn safe-opt" disabled={!designs} onClick={handleAutoOptimizeAll}>
            ⚡ Auto-Design All
          </button>
          <button className="rb-btn dxf-out" disabled={!designs} onClick={handleExportDxf}>
            📐 GFC .DXF
          </button>
          <button className="rb-btn" disabled={!designs} onClick={handleExportCalcReport}>
            🖨 Report {project.optimizationStamp ? '✓' : ''}
          </button>
        </div>
      </header>

      {/* ==================== SECONDARY VIEWPORT & FLOOR CONTROL BAR ==================== */}
      <div className="sub-toolbar">
        <div className="seg-group">
          <button className={layoutMode === 'split' ? 'active' : ''} onClick={() => setLayoutMode('split')}>
            Split 3D + 2D CAD
          </button>
          <button className={layoutMode === '2d_only' ? 'active' : ''} onClick={() => setLayoutMode('2d_only')}>
            Full 2D CAD Modeler
          </button>
          <button className={layoutMode === '3d_only' ? 'active' : ''} onClick={() => setLayoutMode('3d_only')}>
            Full 3D Space Frame
          </button>
        </div>

        <label className="tb-ctrl">
          Active Storey / Plan Level:
          <select
            value={active2DLevelY}
            onChange={(e) => {
              const val = Number(e.target.value);
              setActive2DLevelY(val);
              if (filter3DLevel !== null) setFilter3DLevel(val);
            }}
          >
            {levelsList.map((ly) => {
              const stDef = gridSys.storeys.find((s) => Math.abs(s.levelY - ly) <= 25);
              return (
                <option key={ly} value={ly}>
                  {stDef ? `${stDef.name} (${ly} mm)` : ly === 0 ? '0 mm (Foundation Base)' : `+${ly} mm Level`}
                </option>
              );
            })}
          </select>
        </label>

        <label className="tb-ctrl">
          Load Case / Combo:
          <select value={activeCaseId} onChange={(e) => setActiveCaseId(e.target.value)}>
            {project.analysisConfig.combinations
              .filter((c) => c.enabled)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id}: {c.name}
                </option>
              ))}
            <option value="DL">Primary: Dead Load (DL)</option>
            <option value="LL">Primary: Live Load (LL)</option>
            <option value="SIDL">Primary: Wall / SIDL</option>
            <option value="EQX">Primary: Seismic EQX</option>
            <option value="EQZ">Primary: Seismic EQZ</option>
            <option value="WLX">Primary: Wind WLX</option>
            <option value="WLZ">Primary: Wind WLZ</option>
          </select>
        </label>

        <label className="tb-ctrl">
          3D View:
          <select value={colorMode} onChange={(e) => setColorMode(e.target.value as ViewportColorMode)}>
            <option value="category">Solid Extruded Elements</option>
            <option value="utilization">IS Code Utilization Ratio</option>
            <option value="diagram_bmd">3D Bending Moment (Mz)</option>
            <option value="diagram_sfd">3D Shear Force (Vy)</option>
            <option value="diagram_axial">3D Axial Force (N)</option>
          </select>
        </label>

        <label className="tb-ctrl">
          Defl:
          <input
            type="range"
            min={0}
            max={120}
            value={deformedScale}
            onChange={(e) => {
              setAnimateMode((a) => ({ ...a, active: false }));
              setDeformedScale(Number(e.target.value));
            }}
          />
        </label>

        <button
          className={`tb-toggle ${animateMode.active ? 'on' : ''}`}
          disabled={!analysis}
          onClick={() =>
            setAnimateMode((prev) =>
              !prev.active
                ? { active: true, dir: 'X', modeIdx: 0 }
                : prev.dir === 'X'
                ? { active: true, dir: 'Z', modeIdx: 0 }
                : { active: false, dir: 'X', modeIdx: 0 }
            )
          }
        >
          {animateMode.active ? `〰 Mode 1 (${animateMode.dir})` : '〰 Mode'}
        </button>

        <label className="tb-chk">
          <input type="checkbox" checked={showBeamLoads2D} onChange={(e) => setShowBeamLoads2D(e.target.checked)} /> Wall/Pt Loads
        </label>
        <label className="tb-chk">
          <input type="checkbox" checked={showYieldLines2D} onChange={(e) => setShowYieldLines2D(e.target.checked)} /> Yield-Lines
        </label>
        <label className="tb-chk">
          <input type="checkbox" checked={showSlabs3D} onChange={(e) => setShowSlabs3D(e.target.checked)} /> 3D Slabs
        </label>
        {project.dxfUnderlay && (
          <label className="tb-chk" style={{ color: '#fbbf24' }}>
            <input
              type="checkbox"
              checked={project.dxfUnderlay.visible}
              onChange={(e) =>
                mutateProject((p) => ({
                  ...p,
                  dxfUnderlay: p.dxfUnderlay ? { ...p.dxfUnderlay, visible: e.target.checked } : null,
                }))
              }
            />
            DXF Underlay
          </label>
        )}
        <label className="tb-chk" title="Uncheck while building huge models from scratch so solver runs only when you click Stage 2!">
          <input type="checkbox" checked={autoSolveOnEdit} onChange={(e) => setAutoSolveOnEdit(e.target.checked)} /> Live FEM
        </label>
      </div>

      {/* ==================== SEISMIC / CODE WARNINGS STRIP ==================== */}
      {workflowStage === 'analyze_design' && analysis && analysis.seismicSummary.codeWarnings.length > 0 && (
        <div className="code-warning-strip">
          ⚠ {analysis.seismicSummary.codeWarnings.join('  |  ')}
        </div>
      )}

      {/* ==================== MAIN CAD + 3D + DUAL-MODE RIGHT INSPECTOR ==================== */}
      <main className="main-workspace">
        <div className={`canvases-area layout-${layoutMode}`}>
          {(layoutMode === 'split' || layoutMode === '3d_only') && (
            <Viewport3D
              project={project}
              analysis={analysis}
              designs={designs}
              activeCaseId={activeCaseId}
              colorMode={colorMode}
              deformedScale={deformedScale}
              animateMode={animateMode}
              showSlabs={showSlabs3D}
              showFootings={showFootings3D}
              showLabels={true}
              selectedMemberId={selectedMemberId}
              selectedJointId={selectedJointId}
              multiSelectedMemberIds={multiSelection.memberIds}
              multiSelectedJointIds={multiSelection.jointIds}
              filterLevelY={filter3DLevel}
              onSelectMember={handle3DMemberClick}
              onSelectJoint={(id) => {
                setSelectedMemberId(null);
                setSelectedSlabId(null);
                setSelectedJointId(id);
                setMultiSelection({ memberIds: [], slabIds: [], jointIds: [id] });
              }}
            />
          )}

          {(layoutMode === 'split' || layoutMode === '2d_only') && (
            <PlanCad2D
              project={project}
              analysis={analysis}
              designs={designs}
              activeLevelY={active2DLevelY}
              onChangeLevelY={setActive2DLevelY}
              cadTool={cadTool}
              onCadToolChange={handleCadToolSwitch}
              toolPresets={toolPresets}
              onToolPresetsChange={(patch) => setToolPresets((p) => ({ ...p, ...patch }))}
              showYieldLines={showYieldLines2D}
              showCmCs={showCmCs2D}
              showBeamLoadsOverlay={showBeamLoads2D}
              selectedMemberId={selectedMemberId}
              selectedJointId={selectedJointId}
              selectedSlabId={selectedSlabId}
              multiSelection={multiSelection}
              onChangeMultiSelection={setMultiSelection}
              matchSource={matchSource}
              onChangeMatchSource={setMatchSource}
              onSelectMember={setSelectedMemberId}
              onSelectJoint={setSelectedJointId}
              onSelectSlab={setSelectedSlabId}
              onMutateProject={mutateProject}
              onStatusNotice={(msg) => {
                lastActionRef.current = msg;
                setStatusMessage(`✓ ${msg}`);
              }}
            />
          )}
        </div>

        <div className="right-dock-column">
          <div className="inspector-mode-tabs">
            <button
              className={workflowStage === 'model_describe' ? 'active' : ''}
              onClick={() => setWorkflowStage('model_describe')}
            >
              ✎ Describe Model & Loads
            </button>
            <button
              className={workflowStage === 'analyze_design' ? 'active' : ''}
              disabled={!readiness.isReadyForAnalysis}
              onClick={() => {
                executeFullPipeline(project, true);
                setWorkflowStage('analyze_design');
              }}
            >
              ⚙ Forces & RCC Design
            </button>
          </div>

          {workflowStage === 'model_describe' ? (
            <aside className="inspector-panel">
              <ModelDescriberPanel
                project={project}
                selectedMemberId={selectedMemberId}
                selectedJointId={selectedJointId}
                selectedSlabId={selectedSlabId}
                multiSelection={multiSelection}
                onClearMultiSelection={() => setMultiSelection(EMPTY_MULTI_SELECTION)}
                onSelectMember={setSelectedMemberId}
                onSelectJoint={setSelectedJointId}
                onSelectSlab={setSelectedSlabId}
                onCopySourceForPainting={(src) => {
                  setMatchSource(src);
                  setCadTool('apply_props');
                  setStatusMessage(
                    `Match Props Ready — Click target ${src.kind === 'slab' ? 'Slabs' : 'Beams / Columns'} on 2D or 3D view to paste!`
                  );
                }}
                onMutateProject={mutateProject}
                onProceedToAnalysisAndDesign={() => executeFullPipeline(project, true)}
              />
            </aside>
          ) : (
            <DesignInspectorPanel
              project={project}
              analysis={analysis}
              designs={designs}
              activeCaseId={activeCaseId}
              selectedMemberId={selectedMemberId}
              selectedJointId={selectedJointId}
              onSaveBeamOverride={(memberId: number, ov: BeamManualOverride | null) =>
                mutateProject((prev) => {
                  const nextBeams = { ...prev.designOverrides.beams };
                  if (ov) nextBeams[memberId] = ov;
                  else delete nextBeams[memberId];
                  return { ...prev, designOverrides: { ...prev.designOverrides, beams: nextBeams } };
                }, 'Saved beam schedule override')
              }
              onSaveColumnOverride={(memberId: number, ov: ColumnManualOverride | null) =>
                mutateProject((prev) => {
                  const nextCols = { ...prev.designOverrides.columns };
                  if (ov) nextCols[memberId] = ov;
                  else delete nextCols[memberId];
                  return { ...prev, designOverrides: { ...prev.designOverrides, columns: nextCols } };
                }, 'Saved column schedule override')
              }
              onSaveFootingConfig={(
                jointId: number,
                ftgType: FoundationTypeChoice,
                ov: FootingManualOverride | null
              ) =>
                mutateProject((prev) => {
                  const nextFtgs = { ...prev.designOverrides.footings };
                  if (ov) nextFtgs[jointId] = ov;
                  else delete nextFtgs[jointId];
                  return {
                    ...prev,
                    foundationAssignments: { ...prev.foundationAssignments, [jointId]: ftgType },
                    designOverrides: { ...prev.designOverrides, footings: nextFtgs },
                  };
                }, `Updated foundation type to ${ftgType}`)
              }
              onUpdateMemberProps={(memberId, patch) =>
                mutateProject((prev) => ({
                  ...prev,
                  members: prev.members.map((m) => (m.id === memberId ? { ...m, ...patch } : m)),
                }))
              }
              onCopyMemberForMatch={(memberId) => {
                setMatchSource({ kind: 'member', id: memberId });
                setCadTool('apply_props');
                setStatusMessage('Match Design & Props Active — Click target members in 2D or 3D to paste!');
              }}
            />
          )}
        </div>
      </main>

      {/* ==================== BOTTOM SCHEDULES / BBS / SEISMIC WORKBENCH ==================== */}
      <EngineeringBottomDrawer
        activeTab={bottomTab}
        onTabChange={setBottomTab}
        project={project}
        analysis={analysis}
        designs={designs}
        boq={boq}
        onSelectMember={(id) => {
          setSelectedJointId(null);
          setSelectedSlabId(null);
          setSelectedMemberId(id);
        }}
        onSelectJoint={(id) => {
          setSelectedMemberId(null);
          setSelectedSlabId(null);
          setSelectedJointId(id);
        }}
        onMutateProject={mutateProject}
      />

      {/* ==================== STATUS BAR ==================== */}
      <footer className="status-bar">
        <span>{statusMessage}</span>
        <span>
          <strong>{project.namePlate.projectTitle}</strong> · {project.joints.length} Joints ·{' '}
          {project.members.length} Members · {project.slabs.length} Slabs ·{' '}
          {boq ? `Est. ₹${(boq.totalEstimatedCostInr / 100000).toFixed(2)} Lakh` : 'Model Ready Score: ' + readiness.readyScorePercent + '%'}
        </span>
      </footer>

      {showOptimizerModal && (
        <OptimizationModal
          project={project}
          onClose={() => setShowOptimizerModal(false)}
          onApplyOptimizedProject={(optProj, summaryMsg, openReportAfter) => {
            mutateProject(() => optProj, summaryMsg);
            setWorkflowStage('analyze_design');
            if (openReportAfter) {
              setTimeout(() => setShowReportModal(true), 40);
            }
          }}
        />
      )}
      {showReportModal && analysis && designs && boq && (
        <ReportPreviewModal
          reportHtml={generatePrintableCalculationReportHtml(project, analysis, designs, boq)}
          projectCode={project.namePlate.projectCode}
          isOptimized={Boolean(project.optimizationStamp)}
          onClose={() => setShowReportModal(false)}
        />
      )}
      {showAboutOssModal && (
        <div className="modal-backdrop" onClick={() => setShowAboutOssModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-hdr">
              <h2>OpenRCC Studio v1.0.0 — Clean-Room Open-Source Structural Suite</h2>
              <button className="btn-close" onClick={() => setShowAboutOssModal(false)}>✕</button>
            </div>
            <p className="modal-desc">
              <strong>OpenRCC</strong> is an independent, clean-room, MIT-licensed open-source computational structural engineering platform built from first principles of matrix structural mechanics and Indian Standard reinforced concrete codes.
            </p>
            <div className="clause-checklist" style={{ marginBottom: 14 }}>
              <div className="clause-row ok">
                <span><strong>3D Space-Frame FEM Kernel:</strong> 6-DOF per node (12×12 local stiffness + static condensation for member end-releases), Banded Cholesky/Gaussian solver, Rigid Floor Diaphragm constraints, and 2nd-Order P-Delta geometric stiffness iteration.</span>
              </div>
              <div className="clause-row ok">
                <span><strong>Dynamic Seismic & Wind Analysis:</strong> Jacobi Modal Eigenvalue Solver + Complete Quadratic Combination (CQC) & SRSS per IS 1893 (Part 1): 2016 + Wind Loads per IS 875 (Part 3): 2015.</span>
              </div>
              <div className="clause-row ok">
                <span><strong>IS-Standard RCC Design & Discrete Optimizer:</strong> IS 456:2000 + IS 13920:2016 ductile beams, biaxial P-Mz-My fiber-integrated columns, boundary-element shear walls, planar half-edge slabs, 5 foundation systems, IS 2502 BBS, and multi-pass coupled section optimization.</span>
              </div>
              <div className="clause-row ok">
                <span><strong>License:</strong> MIT Open-Source License · Zero proprietary dependencies · Full automated Vitest verification suite.</span>
              </div>
            </div>
            <div className="modal-ftr">
              <button className="btn-accent" onClick={() => setShowAboutOssModal(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
      {showWizard && (
        <BuildingWizardModal
          onClose={() => setShowWizard(false)}
          onGenerate={(proj) => loadFreshProject(proj, 'model_describe')}
        />
      )}
      {showGridManager && (
        <GridAndStoreyManagerModal
          project={project}
          onClose={() => setShowGridManager(false)}
          onApplyGrids={(nextGrid, wipeToBlank) => {
            if (wipeToBlank) {
              const blank = createBlankScratchProject(project.namePlate.projectTitle);
              blank.gridSystem = nextGrid;
              loadFreshProject(blank, 'model_describe');
              setActive2DLevelY(nextGrid.storeys[2]?.levelY ?? nextGrid.storeys[1]?.levelY ?? 0);
            } else {
              mutateProject((prev) => ({ ...prev, gridSystem: nextGrid }), 'Updated custom structural gridlines & storey schedule');
            }
          }}
        />
      )}
      {showDxfStudio && (
        <SmartDxfStudioModal
          existingUnderlay={project.dxfUnderlay}
          onClose={() => setShowDxfStudio(false)}
          onSetGhostUnderlay={(underlay, startBlank) => {
            if (startBlank && underlay) {
              const blank = createBlankScratchProject(underlay.fileName.replace(/\.dxf$/i, ''));
              blank.dxfUnderlay = underlay;
              loadFreshProject(blank, 'model_describe');
              setLayoutMode('2d_only');
              setCadTool('place_column');
              setStatusMessage(
                `DXF Ghost Underlay '${underlay.fileName}' loaded with Magnetic OSNAP! Place Columns, Draw Beams & Add Slabs over the plan.`
              );
            } else {
              mutateProject((prev) => ({ ...prev, dxfUnderlay: underlay }), 'Updated DXF Ghost Underlay');
            }
          }}
          onAutoConvertProject={(proj) => loadFreshProject(proj, 'model_describe')}
        />
      )}
    </div>
  );
};
