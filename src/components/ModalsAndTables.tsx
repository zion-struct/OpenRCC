import React, { useState } from 'react';
import {
  AnalysisResults,
  CombinedFootingPair,
  DOF6,
  StructuralProject,
} from '../types/structural';
import { BuildingDesignBundle } from '../engine/foundations';
import { BoqSummary, exportBbsToCsv } from '../engine/bbsBoqReport';
import { generateParametricBuilding, ParametricWizardParams } from '../engine/presets';
import { DxfImportOptions, parseDxfCenterlineToProject } from '../engine/dxfCad';

// ============================================================================
// 1. PARAMETRIC G+N BUILDING GRID WIZARD MODAL
// ============================================================================

export const BuildingWizardModal: React.FC<{
  onClose: () => void;
  onGenerate: (proj: StructuralProject) => void;
}> = ({ onClose, onGenerate }) => {
  const [title, setTitle] = useState('Custom Multi-Storey RCC Building');
  const [baysXText, setBaysXText] = useState('4200, 4800, 4200');
  const [baysZText, setBaysZText] = useState('4000, 4500');
  const [plinthMm, setPlinthMm] = useState(1500);
  const [storeys, setStoreys] = useState(4);
  const [storeyHMm, setStoreyHMm] = useState(3150);
  const [beamB, setBeamB] = useState(230);
  const [beamD, setBeamD] = useState(450);
  const [colB, setColB] = useState(300);
  const [colD, setColD] = useState(500);
  const [slabThk, setSlabThk] = useState(135);
  const [fck, setFck] = useState(25);
  const [fy, setFy] = useState(500);
  const [liveLoad, setLiveLoad] = useState(2.5);
  const [wallLoad, setWallLoad] = useState(9.0);
  const [sbc, setSbc] = useState(240);
  const [zone, setZone] = useState<'II' | 'III' | 'IV' | 'V'>('III');
  const [windVb, setWindVb] = useState(39);
  const [incWall, setIncWall] = useState(true);
  const [incCant, setIncCant] = useState(true);
  const [incStair, setIncStair] = useState(true);
  const [incCirc, setIncCirc] = useState(true);

  const handleBuild = () => {
    const baysXMm = baysXText
      .split(',')
      .map((s) => Math.max(1500, parseInt(s.trim(), 10) || 4000));
    const baysZMm = baysZText
      .split(',')
      .map((s) => Math.max(1500, parseInt(s.trim(), 10) || 4000));
    const params: ParametricWizardParams = {
      projectTitle: title,
      baysXMm,
      baysZMm,
      plinthHeightMm: plinthMm,
      storeysCount: Math.max(1, Math.min(25, storeys)),
      storeyHeightMm: storeyHMm,
      beamB,
      beamD,
      colB,
      colD,
      slabThicknessMm: slabThk,
      fck,
      fy,
      liveLoadKpa: liveLoad,
      wallBrickLoadKnPerM: wallLoad,
      includeShearWallCore: incWall,
      includeCantileverBalcony: incCant,
      includeStaircase: incStair,
      includeCircularFrontCols: incCirc,
      soilSbcKpa: sbc,
      seismicZone: zone,
      windVb,
    };
    onGenerate(generateParametricBuilding(params));
    onClose();
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box">
        <div className="modal-hdr">
          <h2>Parametric Multi-Storey RCC Building Wizard</h2>
          <button className="btn-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-grid">
          <label className="span-2">
            Project Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label>
            X-Direction Bay Spans (mm, comma separated)
            <input value={baysXText} onChange={(e) => setBaysXText(e.target.value)} />
          </label>
          <label>
            Z-Direction Bay Spans (mm, comma separated)
            <input value={baysZText} onChange={(e) => setBaysZText(e.target.value)} />
          </label>
          <label>
            Number of Upper Storeys (G+N)
            <input type="number" min={1} max={25} value={storeys} onChange={(e) => setStoreys(Number(e.target.value))} />
          </label>
          <label>
            Typical Storey Height (mm)
            <input type="number" step={150} value={storeyHMm} onChange={(e) => setStoreyHMm(Number(e.target.value))} />
          </label>
          <label>
            Plinth Tie-Beam Level (mm, 0 = none)
            <input type="number" step={150} value={plinthMm} onChange={(e) => setPlinthMm(Number(e.target.value))} />
          </label>
          <label>
            Soil Safe Bearing Capacity SBC (kN/m²)
            <input type="number" step={10} value={sbc} onChange={(e) => setSbc(Number(e.target.value))} />
          </label>
          <label>
            Initial Beam b x D (mm)
            <div className="pair-in">
              <input type="number" value={beamB} onChange={(e) => setBeamB(Number(e.target.value))} />
              <input type="number" value={beamD} onChange={(e) => setBeamD(Number(e.target.value))} />
            </div>
          </label>
          <label>
            Initial Column b x D (mm)
            <div className="pair-in">
              <input type="number" value={colB} onChange={(e) => setColB(Number(e.target.value))} />
              <input type="number" value={colD} onChange={(e) => setColD(Number(e.target.value))} />
            </div>
          </label>
          <label>
            Slab Thickness (mm) & Live Load (kPa)
            <div className="pair-in">
              <input type="number" value={slabThk} onChange={(e) => setSlabThk(Number(e.target.value))} />
              <input type="number" step={0.5} value={liveLoad} onChange={(e) => setLiveLoad(Number(e.target.value))} />
            </div>
          </label>
          <label>
            Concrete fck / Steel fy
            <div className="pair-in">
              <select value={fck} onChange={(e) => setFck(Number(e.target.value))}>
                {[20, 25, 30, 35, 40].map((g) => <option key={g} value={g}>M{g}</option>)}
              </select>
              <select value={fy} onChange={(e) => setFy(Number(e.target.value))}>
                {[415, 500, 550].map((g) => <option key={g} value={g}>Fe{g}</option>)}
              </select>
            </div>
          </label>
          <label>
            Seismic Zone (IS 1893:2016)
            <select value={zone} onChange={(e) => setZone(e.target.value as 'II' | 'III' | 'IV' | 'V')}>
              <option value="II">Zone II (Z = 0.10)</option>
              <option value="III">Zone III (Z = 0.16)</option>
              <option value="IV">Zone IV (Z = 0.24)</option>
              <option value="V">Zone V (Z = 0.36)</option>
            </select>
          </label>
          <label>
            Basic Wind Speed Vb (m/s, IS 875:2015)
            <select value={windVb} onChange={(e) => setWindVb(Number(e.target.value))}>
              {[33, 39, 44, 47, 50, 55].map((v) => <option key={v} value={v}>{v} m/s</option>)}
            </select>
          </label>

          <div className="checkbox-bar span-2">
            <label><input type="checkbox" checked={incWall} onChange={(e) => setIncWall(e.target.checked)} /> Include Ductile Shear Wall Core</label>
            <label><input type="checkbox" checked={incCirc} onChange={(e) => setIncCirc(e.target.checked)} /> Circular Front Columns</label>
            <label><input type="checkbox" checked={incCant} onChange={(e) => setIncCant(e.target.checked)} /> Cantilever Balcony Slabs</label>
            <label><input type="checkbox" checked={incStair} onChange={(e) => setIncStair(e.target.checked)} /> Dog-Legged Staircase Bay</label>
          </div>
        </div>
        <div className="modal-ftr">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={handleBuild}>Generate & Analyze 3D Building</button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. ASCII .DXF CENTERLINE IMPORTER MODAL
// ============================================================================

export const DxfImportModal: React.FC<{
  onClose: () => void;
  onImported: (proj: StructuralProject) => void;
}> = ({ onClose, onImported }) => {
  const [opts, setOpts] = useState<DxfImportOptions>({
    projectName: 'Imported DXF Centerline Building',
    numberOfStoreys: 3,
    plinthHeightMm: 1500,
    storeyHeightMm: 3000,
    beamB: 230,
    beamD: 450,
    colB: 230,
    colD: 450,
    slabThicknessMm: 125,
    fck: 25,
    fy: 500,
    wallBrickLoadKnPerM: 8.5,
    targetLayerFilter: '',
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDxfText = (text: string, titleOverride?: string) => {
    try {
      const proj = parseDxfCenterlineToProject(text, {
        ...opts,
        projectName: titleOverride || opts.projectName,
      });
      onImported(proj);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const loadBundledSampleDxf = async () => {
    try {
      const res = await fetch('./samples/openrcc_commercial_hub.dxf');
      if (!res.ok) throw new Error('Could not fetch bundled openrcc_commercial_hub.dxf');
      const txt = await res.text();
      handleDxfText(txt, 'OpenRCC Commercial Hub (3D Multi-Storey DXF Frame)');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box">
        <div className="modal-hdr">
          <h2>Import Architectural Centerline (.DXF)</h2>
          <button className="btn-close" onClick={onClose}>✕</button>
        </div>
        <p className="modal-desc">
          Imports CAD <code>LINE</code> / <code>LWPOLYLINE</code> beam centerlines and <code>POINT</code> / <code>CIRCLE</code> column markers (auto-detects structural centerline layers, splits intersections, extrudes G+N storeys, and detects closed slab panels!).
        </p>
        {errorMsg && <div className="unsafe-lock-banner">{errorMsg}</div>}
        <div className="modal-grid">
          <label>
            Project Name
            <input value={opts.projectName} onChange={(e) => setOpts({ ...opts, projectName: e.target.value })} />
          </label>
          <label>
            Layer Filter (blank = auto structural / all)
            <input placeholder="e.g. S_CENTERLINE" value={opts.targetLayerFilter} onChange={(e) => setOpts({ ...opts, targetLayerFilter: e.target.value })} />
          </label>
          <label>
            Storeys Above Plinth
            <input type="number" min={1} max={20} value={opts.numberOfStoreys} onChange={(e) => setOpts({ ...opts, numberOfStoreys: Number(e.target.value) })} />
          </label>
          <label>
            Plinth / Storey Height (mm)
            <div className="pair-in">
              <input type="number" value={opts.plinthHeightMm} onChange={(e) => setOpts({ ...opts, plinthHeightMm: Number(e.target.value) })} />
              <input type="number" value={opts.storeyHeightMm} onChange={(e) => setOpts({ ...opts, storeyHeightMm: Number(e.target.value) })} />
            </div>
          </label>
          <label>
            Default Beam b x D (mm)
            <div className="pair-in">
              <input type="number" value={opts.beamB} onChange={(e) => setOpts({ ...opts, beamB: Number(e.target.value) })} />
              <input type="number" value={opts.beamD} onChange={(e) => setOpts({ ...opts, beamD: Number(e.target.value) })} />
            </div>
          </label>
          <label>
            Default Column b x D (mm)
            <div className="pair-in">
              <input type="number" value={opts.colB} onChange={(e) => setOpts({ ...opts, colB: Number(e.target.value) })} />
              <input type="number" value={opts.colD} onChange={(e) => setOpts({ ...opts, colD: Number(e.target.value) })} />
            </div>
          </label>
        </div>

        <div className="dxf-upload-actions">
          <button className="btn-accent" onClick={loadBundledSampleDxf}>
            ★ One-Click Import Sample `openrcc_commercial_hub.dxf`
          </button>
          <label className="btn-primary file-lbl">
            Browse Custom .DXF File...
            <input
              type="file"
              accept=".dxf"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => handleDxfText(String(reader.result || ''), file.name.replace(/\.dxf$/i, ''));
                reader.readAsText(file);
              }}
            />
          </label>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 3. BOTTOM / FULL WORKBENCH TABS (SCHEDULES, SEISMIC/WIND, BBS/BOQ, MODEL EDITOR)
// ============================================================================

export type BottomTabId =
  | 'seismic_wind'
  | 'beams'
  | 'columns'
  | 'slabs_stairs'
  | 'foundations'
  | 'bbs_boq'
  | 'model_editor'
  | 'combos_settings';

export const EngineeringBottomDrawer: React.FC<{
  activeTab: BottomTabId;
  onTabChange: (t: BottomTabId) => void;
  project: StructuralProject;
  analysis: AnalysisResults | null;
  designs: BuildingDesignBundle | null;
  boq: BoqSummary | null;
  onSelectMember: (id: number) => void;
  onSelectJoint: (id: number) => void;
  onMutateProject: (updater: (prev: StructuralProject) => StructuralProject) => void;
}> = ({
  activeTab,
  onTabChange,
  project,
  analysis,
  designs,
  boq,
  onSelectMember,
  onSelectJoint,
  onMutateProject,
}) => {
  // Quick Add Joint / Member / Load form state inside Model Editor tab
  const firstMid = project.members[0]?.id ?? 1;
  const supIds = project.joints.filter((j) => j.isSupport).map((j) => j.id);
  const [newJ, setNewJ] = useState({ x: 0, y: 3000, z: 0, isSupport: false });
  const [newM, setNewM] = useState({ label: 'B99', cat: 'beam' as const, j1: project.joints[0]?.id ?? 1, j2: project.joints[1]?.id ?? 2, b: 230, D: 450 });
  const [newUdl, setNewUdl] = useState({ memberId: firstMid, loadCase: 'DL' as const, wKnPerM: -12 });
  const [cfPair, setCfPair] = useState({ jA: supIds[0] ?? 1, jB: supIds[1] ?? 2, type: 'combined_rect' as 'combined_rect' | 'strap' });

  const downloadCsv = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="bottom-workbench">
      <div className="workbench-tabs">
        {(
          [
            ['seismic_wind', 'Seismic / Wind / Drift'],
            ['beams', `Beam Schedule (${designs?.beams.length || 0})`],
            ['columns', `Columns & Walls (${(designs?.columns.length || 0) + (designs?.shearWalls.length || 0)})`],
            ['slabs_stairs', `Slabs & Stairs (${(designs?.slabs.length || 0) + (designs?.staircases.length || 0)})`],
            ['foundations', `Foundations (${(designs?.footings.length || 0) + (designs?.combinedFootings.length || 0)})`],
            ['bbs_boq', 'BBS (IS 2502) & Cost BOQ'],
            ['model_editor', 'Model & Loads Editor'],
            ['combos_settings', 'IS Codes, P-Delta & NamePlate'],
          ] as [BottomTabId, string][]
        ).map(([tid, label]) => (
          <button
            key={tid}
            className={`wb-tab ${activeTab === tid ? 'active' : ''}`}
            onClick={() => onTabChange(tid)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="workbench-body">
        {/* 1. SEISMIC, DYNAMIC RSA, CM/CS, DRIFT & WIND */}
        {activeTab === 'seismic_wind' && analysis && (
          <div className="wb-split">
            <div className="wb-card">
              <h4>Floor Diaphragm CM, CS, Torsional Eccentricity, Drift & Lateral Forces</h4>
              <table className="eng-table">
                <thead>
                  <tr>
                    <th>Level (mm)</th>
                    <th>Wi (kN)</th>
                    <th>CM (X, Z)</th>
                    <th>CS (X, Z)</th>
                    <th>Ecc (ex, ez)</th>
                    <th>EQ (Qix / Qiz)</th>
                    <th>Wind (Wx / Wz)</th>
                    <th>Storey Shear Vx/Vz</th>
                    <th>Max Drift (&le;0.004)</th>
                    <th>Torsion Ratio</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.floorSummaries.map((f) => (
                    <tr key={f.levelY}>
                      <td><strong>+{f.levelY}</strong></td>
                      <td>{f.seismicWeightWiKn.toFixed(0)}</td>
                      <td>{Math.round(f.centerOfMassX)}, {Math.round(f.centerOfMassZ)}</td>
                      <td>{Math.round(f.centerOfStiffnessX)}, {Math.round(f.centerOfStiffnessZ)}</td>
                      <td>{Math.round(f.eccentricityExMm)}, {Math.round(f.eccentricityEzMm)}</td>
                      <td>{f.eqLateralForceQixKn.toFixed(1)} / {f.eqLateralForceQizKn.toFixed(1)}</td>
                      <td>{f.windForceWxKn.toFixed(1)} / {f.windForceWzKn.toFixed(1)}</td>
                      <td>{f.storeyShearVxKn.toFixed(1)} / {f.storeyShearVzKn.toFixed(1)}</td>
                      <td className={f.driftSafe ? 'cell-ok' : 'cell-fail'}>
                        {Math.max(f.storeyDriftXRatio, f.storeyDriftZRatio).toFixed(5)}
                      </td>
                      <td className={Math.max(f.torsionalIrregularityRatioX, f.torsionalIrregularityRatioZ) <= 1.5 ? 'cell-ok' : 'cell-warn'}>
                        {Math.max(f.torsionalIrregularityRatioX, f.torsionalIrregularityRatioZ).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="wb-card">
              <h4>Dynamic Response Spectrum Modes ({project.seismic.method})</h4>
              <div className="kpi-chips">
                <span>W = <strong>{analysis.seismicSummary.totalSeismicWeightWKn.toFixed(0)} kN</strong></span>
                <span>VBx = <strong>{analysis.seismicSummary.designBaseShearXKn.toFixed(1)} kN</strong></span>
                <span>VBz = <strong>{analysis.seismicSummary.designBaseShearZKn.toFixed(1)} kN</strong></span>
                <span>WLx/z = <strong>{analysis.windSummary.totalWindBaseShearXKn.toFixed(1)} / {analysis.windSummary.totalWindBaseShearZKn.toFixed(1)} kN</strong></span>
                <span>P-Delta Amp = <strong>{analysis.pDeltaAmplificationFactor.toFixed(3)}x</strong></span>
              </div>
              <table className="eng-table">
                <thead>
                  <tr>
                    <th>Mode</th>
                    <th>Dir</th>
                    <th>Period T (s)</th>
                    <th>Freq (rad/s)</th>
                    <th>Sa/g</th>
                    <th>Part. Pk</th>
                    <th>Modal Mass %</th>
                    <th>Modal Vb (kN)</th>
                  </tr>
                </thead>
                <tbody>
                  {[...analysis.seismicSummary.modesX.slice(0, 3), ...analysis.seismicSummary.modesZ.slice(0, 3)].map((m) => (
                    <tr key={`${m.direction}_${m.modeNumber}`}>
                      <td>Mode {m.modeNumber}</td>
                      <td><strong>{m.direction}</strong></td>
                      <td>{m.periodSec.toFixed(3)}</td>
                      <td>{m.frequencyRadSec.toFixed(2)}</td>
                      <td>{m.saOverG.toFixed(2)}</td>
                      <td>{m.participationFactorPk.toFixed(3)}</td>
                      <td>{m.modalMassPercent.toFixed(1)}%</td>
                      <td>{m.modalBaseShearKn.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 2. SCHEDULE OF BEAMS */}
        {activeTab === 'beams' && designs && (
          <table className="eng-table">
            <thead>
              <tr>
                <th>Beam</th>
                <th>Level</th>
                <th>Size (bxD)</th>
                <th>Grade</th>
                <th>Left (Top / Bot)</th>
                <th>Midspan (Top / Bot)</th>
                <th>Right (Top / Bot)</th>
                <th>Ductile Sway Ve (kN)</th>
                <th>Torsion Tu</th>
                <th>Stirrups (2d Hinge / Mid)</th>
                <th>Crack w_cr</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {designs.beams.map((b) => (
                <tr key={b.memberId} className="click-row" onClick={() => onSelectMember(b.memberId)}>
                  <td><strong>{b.label}</strong></td>
                  <td>+{b.levelY}</td>
                  <td>{b.b}x{b.D}</td>
                  <td>M{b.fck}/Fe{b.fy}</td>
                  <td>{b.left.topCount}-T{b.left.topDia} / {b.left.botCount}-T{b.left.botDia}</td>
                  <td>{b.mid.topCount}-T{b.mid.topDia} / {b.mid.botCount}-T{b.mid.botDia}</td>
                  <td>{b.right.topCount}-T{b.right.topDia} / {b.right.botCount}-T{b.right.botDia}</td>
                  <td>{b.veEquivalentShearKn.toFixed(1)}</td>
                  <td>{b.torsionTuKnM.toFixed(1)} kNm</td>
                  <td>{b.stirrupLegs}L-T{b.stirrupDia}@{b.stirrupSpacingZoneMm} / @{b.stirrupSpacingMidMm}</td>
                  <td>{b.estimatedCrackWidthMm.toFixed(3)} mm</td>
                  <td className={b.isSafe ? 'cell-ok' : 'cell-fail'}>{b.isSafe ? 'SAFE' : 'UNSAFE'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* 3. SCHEDULE OF COLUMNS & SHEAR WALLS */}
        {activeTab === 'columns' && designs && (
          <table className="eng-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Type</th>
                <th>Top Level</th>
                <th>Size (mm)</th>
                <th>Pu (kN)</th>
                <th>Muz / Muy (kNm)</th>
                <th>Main Longitudinal Steel</th>
                <th>IS 13920 Confining Links</th>
                <th>Bresler UR</th>
                <th>SCWB Ratio</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {designs.columns.map((c) => (
                <tr key={c.memberId} className="click-row" onClick={() => onSelectMember(c.memberId)}>
                  <td><strong>{c.label}</strong></td>
                  <td>{c.isCircular ? 'Circular Col' : 'Rect Column'}</td>
                  <td>+{c.levelY}</td>
                  <td>{c.isCircular ? `Ø${c.b}` : `${c.b}x${c.D}`}</td>
                  <td>{c.puDesignKn.toFixed(1)}</td>
                  <td>{c.muzDesignKnM.toFixed(1)} / {c.muyDesignKnM.toFixed(1)}</td>
                  <td>{c.barCount}-T{c.barDia} ({c.ptPercent.toFixed(2)}%)</td>
                  <td>T{c.tieDia}@{c.confiningSpacingSoMm} (lo={c.confiningZoneLoMm}) / @{c.midTieSpacingMm}</td>
                  <td>{c.breslerUtilization.toFixed(3)}</td>
                  <td>{c.scwbApplicable ? c.strongColumnWeakBeamRatio.toFixed(2) : 'Roof/OK'}</td>
                  <td className={c.isSafe ? 'cell-ok' : 'cell-fail'}>{c.isSafe ? 'SAFE' : 'UNSAFE'}</td>
                </tr>
              ))}
              {designs.shearWalls.map((w) => (
                <tr key={w.memberId} className="click-row" onClick={() => onSelectMember(w.memberId)}>
                  <td><strong>{w.label}</strong></td>
                  <td>Shear Wall</td>
                  <td>+{w.levelY}</td>
                  <td>{w.tw}x{w.lw}</td>
                  <td>{w.puKn.toFixed(1)}</td>
                  <td>{w.muKnM.toFixed(1)} (Vu={w.vuKn.toFixed(0)}kN)</td>
                  <td>2L-T{w.webVertDia}@{w.webVertSpacingMm} + {w.needsBoundaryElement ? `BE ${w.boundaryBarsEachEnd}-T${w.boundaryBarDia}` : 'Nom'}</td>
                  <td>2L-T{w.webHorizDia}@{w.webHorizSpacingMm} Horiz</td>
                  <td>{w.utilizationRatio.toFixed(3)}</td>
                  <td>Wall Core</td>
                  <td className={w.isSafe ? 'cell-ok' : 'cell-fail'}>{w.isSafe ? 'SAFE' : 'UNSAFE'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* 4. SCHEDULE OF SLABS & STAIRCASES */}
        {activeTab === 'slabs_stairs' && designs && (
          <table className="eng-table">
            <thead>
              <tr>
                <th>Mark</th>
                <th>Element</th>
                <th>Level</th>
                <th>Span (mm)</th>
                <th>Thickness</th>
                <th>Factored wu (kPa)</th>
                <th>Primary Reinforcement</th>
                <th>Secondary / Dist Steel</th>
                <th>L/d Deflection</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {designs.slabs.map((s) => (
                <tr key={`s_${s.slabId}`}>
                  <td><strong>{s.label}</strong></td>
                  <td>Slab ({s.resolvedType})</td>
                  <td>+{s.levelY}</td>
                  <td>{s.lxMm} x {s.lyMm}</td>
                  <td>{s.thicknessMm} mm</td>
                  <td>{s.factoredLoadWuKpa.toFixed(2)}</td>
                  <td>T{s.shortBarDia}@{s.shortSpacingMm} c/c ({Math.round(s.shortAstProvidedMm2)} mm²/m)</td>
                  <td>T{s.longBarDia}@{s.longSpacingMm} c/c {s.torsionMeshRequired ? '+ Torsion Mesh' : ''}</td>
                  <td>{s.actualLOverD.toFixed(1)} &le; {s.allowableLOverD.toFixed(1)}</td>
                  <td className={s.isSafe ? 'cell-ok' : 'cell-fail'}>{s.isSafe ? 'SAFE' : 'UNSAFE'}</td>
                </tr>
              ))}
              {designs.staircases.map((st) => (
                <tr key={`st_${st.stairId}`}>
                  <td><strong>{st.label}</strong></td>
                  <td>Waist-Slab Staircase</td>
                  <td>+{st.levelY}</td>
                  <td>Going {st.goingSpanMm}</td>
                  <td>{st.waistThicknessMm} mm</td>
                  <td>{st.factoredLoadWuKpa.toFixed(2)}</td>
                  <td>T{st.mainBarDia}@{st.mainSpacingMm} c/c (Mu={st.muDesignKnMPerM.toFixed(1)} kNm/m)</td>
                  <td>T{st.distBarDia}@{st.distSpacingMm} c/c</td>
                  <td>{st.actualLOverD.toFixed(1)} &le; {st.allowableLOverD.toFixed(1)}</td>
                  <td className={st.isSafe ? 'cell-ok' : 'cell-fail'}>{st.isSafe ? 'SAFE' : 'UNSAFE'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* 5. SCHEDULE OF FOUNDATIONS (ISOLATED, PILE CAP, COMBINED, STRAP, RAFT) */}
        {activeTab === 'foundations' && designs && (
          <div>
            <div className="kpi-chips" style={{ marginBottom: 8 }}>
              <span>Soil SBC = <strong>{project.namePlate.soilSbcKpa} kPa</strong></span>
              <span>Raft Mat Option: <strong>{designs.raft.widthXM.toFixed(1)}m x {designs.raft.lengthZM.toFixed(1)}m x {designs.raft.thicknessMm}mm ({designs.raft.topMeshText}, q_max={designs.raft.qMaxKpa.toFixed(1)} kPa)</strong></span>
              <button
                className="hud-btn"
                onClick={() =>
                  onMutateProject((prev) => {
                    const nextMap = { ...prev.foundationAssignments };
                    const allPile = Object.values(nextMap).every((v) => v === 'pile_cap');
                    prev.joints.filter((j) => j.isSupport).forEach((j) => {
                      nextMap[j.id] = allPile ? 'isolated_sloped' : 'pile_cap';
                    });
                    return { ...prev, foundationAssignments: nextMap };
                  })
                }
              >
                Toggle All Supports: Sloped Footing ⇄ Pile Caps (IS 2911)
              </button>
            </div>
            <table className="eng-table">
              <thead>
                <tr>
                  <th>Footing</th>
                  <th>Column(s)</th>
                  <th>System Type</th>
                  <th>Plan Size W x L (mm)</th>
                  <th>Thickness T/t</th>
                  <th>Bearing / Pile Demand</th>
                  <th>Reinforcement X / Top</th>
                  <th>Reinforcement Z / Bot</th>
                  <th>Punching Shear</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {designs.footings.map((f) => (
                  <tr key={f.supportJointId} className="click-row" onClick={() => onSelectJoint(f.supportJointId)}>
                    <td><strong>{f.label}</strong></td>
                    <td>{f.columnLabel}</td>
                    <td>{f.type}</td>
                    <td>{f.widthWMm} x {f.lengthLMm}</td>
                    <td>{f.depthMaxTMm}/{f.depthEdgeMm} mm</td>
                    <td>
                      {f.type === 'pile_cap'
                        ? `${f.pileCount}xØ${f.pileDiaMm} (${f.maxSinglePileLoadKn?.toFixed(0)}/${f.safePileCapacityKn} kN)`
                        : `${f.pMaxSoilKpa.toFixed(1)} / ${f.sbcKpa} kPa`}
                    </td>
                    <td>{f.barsCountX}-T{f.barDiaX}@{f.spacingXMm}</td>
                    <td>{f.barsCountZ}-T{f.barDiaZ}@{f.spacingZMm}</td>
                    <td>{f.punchingShearTauVMpa.toFixed(2)} &le; {f.punchingShearAllowMpa.toFixed(2)} MPa</td>
                    <td className={f.isSafe ? 'cell-ok' : 'cell-fail'}>{f.isSafe ? 'SAFE' : 'UNSAFE'}</td>
                  </tr>
                ))}
                {designs.combinedFootings.map((cf) => (
                  <tr key={`cf_${cf.pairId}`}>
                    <td><strong>{cf.label}</strong></td>
                    <td>{cf.colLabelA} + {cf.colLabelB}</td>
                    <td>{cf.type === 'strap' ? 'Strap Cantilever' : 'Combined Footing'}</td>
                    <td>{cf.widthWMm} x {cf.lengthLMm}</td>
                    <td>{cf.thicknessMm} mm</td>
                    <td>{cf.pMaxSoilKpa.toFixed(1)} / {cf.sbcKpa} kPa</td>
                    <td>{cf.topLongBarsText}</td>
                    <td>{cf.botLongBarsText} {cf.strapBeamSizeText ? `| ${cf.strapBeamSizeText}` : ''}</td>
                    <td>{cf.transverseBarsText}</td>
                    <td className={cf.isSafe ? 'cell-ok' : 'cell-fail'}>{cf.isSafe ? 'SAFE' : 'UNSAFE'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 6. BAR BENDING SCHEDULE (IS 2502) & COST BOQ */}
        {activeTab === 'bbs_boq' && boq && (
          <div className="wb-split">
            <div className="wb-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <h4>Bar Bending Schedule (IS 2502) — {boq.bbsRows.length} Bar Marks</h4>
                <button
                  className="hud-btn"
                  onClick={() => downloadCsv(`${project.namePlate.projectCode}_BBS_IS2502.csv`, exportBbsToCsv(boq))}
                >
                  Export BBS (.CSV / Excel)
                </button>
              </div>
              <table className="eng-table">
                <thead>
                  <tr>
                    <th>Mark</th>
                    <th>Element</th>
                    <th>Bar Description</th>
                    <th>Shape</th>
                    <th>Dia</th>
                    <th>Nos</th>
                    <th>Cut Len (m)</th>
                    <th>Weight (kg)</th>
                  </tr>
                </thead>
                <tbody>
                  {boq.bbsRows.slice(0, 120).map((r) => (
                    <tr key={r.barMark}>
                      <td><code>{r.barMark}</code></td>
                      <td><strong>{r.elementLabel}</strong></td>
                      <td>{r.description}</td>
                      <td>{r.shapeCode}</td>
                      <td>T{r.diaMm}</td>
                      <td>{r.totalBars}</td>
                      <td>{r.cuttingLengthM.toFixed(2)}</td>
                      <td><strong>{r.totalWeightKg.toFixed(1)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="wb-card">
              <h4>Material Bill of Quantities (BOQ) & Cost Summary</h4>
              <div className="kpi-chips">
                <span>Concrete: <strong>{boq.totalConcreteM3.toFixed(2)} m³</strong></span>
                <span>Steel: <strong>{boq.totalSteelKg.toFixed(0)} kg ({boq.totalSteelMetricTonnes.toFixed(2)} MT)</strong></span>
                <span>Ratio: <strong>{boq.avgSteelKgPerM3.toFixed(1)} kg/m³</strong></span>
                <span>Total Cost: <strong>₹ {Math.round(boq.totalEstimatedCostInr).toLocaleString('en-IN')}</strong></span>
              </div>
              <table className="eng-table">
                <thead>
                  <tr><th>Item / Diameter / Grade</th><th>Quantity</th><th>Estimated Amount (INR)</th></tr>
                </thead>
                <tbody>
                  {Object.entries(boq.concreteByGradeM3).map(([grade, vol]) => (
                    <tr key={grade}>
                      <td>RCC Concrete Grade {grade}</td>
                      <td>{vol.toFixed(2)} m³</td>
                      <td>₹ {Math.round(vol * project.namePlate.concreteRatePerM3).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                  {Object.entries(boq.steelByDiameterKg)
                    .sort((a, b) => Number(a[0]) - Number(b[0]))
                    .map(([dia, kg]) => (
                      <tr key={`d_${dia}`}>
                        <td>HYSD / TMT Rebar Ø {dia} mm</td>
                        <td>{kg.toFixed(1)} kg</td>
                        <td>₹ {Math.round(kg * project.namePlate.steelRatePerKg).toLocaleString('en-IN')}</td>
                      </tr>
                    ))}
                  <tr>
                    <td>Formwork / Centering & Shuttering</td>
                    <td>{boq.shutteringAreaM2.toFixed(1)} m²</td>
                    <td>₹ {Math.round(boq.shutteringCostInr).toLocaleString('en-IN')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 7. INTERACTIVE MODEL, FLOOR COPY, MIRROR & LOADS EDITOR */}
        {activeTab === 'model_editor' && (
          <div className="editor-cards-grid">
            <div className="wb-card">
              <h4>Add New Joint / Support</h4>
              <div className="inline-form">
                <input type="number" placeholder="X (mm)" value={newJ.x} onChange={(e) => setNewJ({ ...newJ, x: Number(e.target.value) })} />
                <input type="number" placeholder="Y Level (mm)" value={newJ.y} onChange={(e) => setNewJ({ ...newJ, y: Number(e.target.value) })} />
                <input type="number" placeholder="Z (mm)" value={newJ.z} onChange={(e) => setNewJ({ ...newJ, z: Number(e.target.value) })} />
                <label><input type="checkbox" checked={newJ.isSupport} onChange={(e) => setNewJ({ ...newJ, isSupport: e.target.checked })} /> Fixed Support</label>
                <button
                  className="btn-primary"
                  onClick={() =>
                    onMutateProject((prev) => {
                      const nextId = Math.max(0, ...prev.joints.map((j) => j.id)) + 1;
                      const dof: DOF6 = newJ.isSupport
                        ? [true, true, true, true, true, true]
                        : [false, false, false, false, false, false];
                      return {
                        ...prev,
                        joints: [
                          ...prev.joints,
                          { id: nextId, label: `J${nextId}`, x: newJ.x, y: newJ.y, z: newJ.z, isSupport: newJ.isSupport, restraints: dof },
                        ],
                      };
                    })
                  }
                >
                  + Add Joint
                </button>
              </div>
            </div>

            <div className="wb-card">
              <h4>Add New Beam / Column / Shear Wall</h4>
              <div className="inline-form">
                <input placeholder="Label" value={newM.label} onChange={(e) => setNewM({ ...newM, label: e.target.value })} style={{ width: 70 }} />
                <select value={newM.cat} onChange={(e) => setNewM({ ...newM, cat: e.target.value as any })}>
                  <option value="beam">Beam</option>
                  <option value="column">Rect Column</option>
                  <option value="circular_column">Circular Col</option>
                  <option value="shear_wall">Shear Wall</option>
                </select>
                <input type="number" placeholder="Origin J#" value={newM.j1} onChange={(e) => setNewM({ ...newM, j1: Number(e.target.value) })} style={{ width: 80 }} />
                <input type="number" placeholder="Term J#" value={newM.j2} onChange={(e) => setNewM({ ...newM, j2: Number(e.target.value) })} style={{ width: 80 }} />
                <input type="number" placeholder="b" value={newM.b} onChange={(e) => setNewM({ ...newM, b: Number(e.target.value) })} style={{ width: 70 }} />
                <input type="number" placeholder="D" value={newM.D} onChange={(e) => setNewM({ ...newM, D: Number(e.target.value) })} style={{ width: 70 }} />
                <button
                  className="btn-primary"
                  onClick={() =>
                    onMutateProject((prev) => {
                      if (!prev.joints.some((j) => j.id === newM.j1) || !prev.joints.some((j) => j.id === newM.j2) || newM.j1 === newM.j2) {
                        return prev;
                      }
                      const nextId = Math.max(0, ...prev.members.map((m) => m.id)) + 1;
                      const free: DOF6 = [false, false, false, false, false, false];
                      return {
                        ...prev,
                        members: [
                          ...prev.members,
                          {
                            id: nextId,
                            label: newM.label || `M${nextId}`,
                            category: newM.cat,
                            originJointId: newM.j1,
                            terminalJointId: newM.j2,
                            b: newM.b,
                            D: newM.D,
                            fck: 25,
                            fy: 500,
                            fys: 415,
                            cover: newM.cat === 'beam' ? 25 : 40,
                            alphaDeg: 0,
                            releasesOrigin: free,
                            releasesTerminal: free,
                            wallBrickLoadKnPerM: 0,
                            includeSelfWeight: true,
                          },
                        ],
                      };
                    })
                  }
                >
                  + Add Member
                </button>
              </div>
            </div>

            <div className="wb-card">
              <h4>Add Member UDL Load & Combined/Strap Footing Pair</h4>
              <div className="inline-form">
                <select value={newUdl.memberId} onChange={(e) => setNewUdl({ ...newUdl, memberId: Number(e.target.value) })}>
                  {project.members.slice(0, 80).map((m) => (
                    <option key={m.id} value={m.id}>{m.label} (#{m.id})</option>
                  ))}
                </select>
                <select value={newUdl.loadCase} onChange={(e) => setNewUdl({ ...newUdl, loadCase: e.target.value as any })}>
                  <option value="DL">DL</option>
                  <option value="LL">LL</option>
                  <option value="SIDL">SIDL</option>
                </select>
                <input type="number" step={0.5} value={newUdl.wKnPerM} onChange={(e) => setNewUdl({ ...newUdl, wKnPerM: Number(e.target.value) })} style={{ width: 90 }} />
                <button
                  className="btn-primary"
                  onClick={() =>
                    onMutateProject((prev) => ({
                      ...prev,
                      udLoads: [
                        ...prev.udLoads,
                        {
                          id: Date.now(),
                          memberId: newUdl.memberId,
                          loadCase: newUdl.loadCase,
                          coordSystem: 'global',
                          direction: 'Y',
                          wKnPerM: newUdl.wKnPerM,
                          source: 'manual',
                        },
                      ],
                    }))
                  }
                >
                  + Apply UDL (kN/m)
                </button>
              </div>
              <div className="inline-form" style={{ marginTop: 8 }}>
                <select value={cfPair.type} onChange={(e) => setCfPair({ ...cfPair, type: e.target.value as any })}>
                  <option value="combined_rect">Combined Footing</option>
                  <option value="strap">Strap Cantilever Footing</option>
                </select>
                <select value={cfPair.jA} onChange={(e) => setCfPair({ ...cfPair, jA: Number(e.target.value) })}>
                  {project.joints.filter((j) => j.isSupport).map((j) => (
                    <option key={j.id} value={j.id}>Support {j.label}</option>
                  ))}
                </select>
                <select value={cfPair.jB} onChange={(e) => setCfPair({ ...cfPair, jB: Number(e.target.value) })}>
                  {project.joints.filter((j) => j.isSupport).map((j) => (
                    <option key={j.id} value={j.id}>Support {j.label}</option>
                  ))}
                </select>
                <button
                  className="btn-secondary"
                  onClick={() =>
                    onMutateProject((prev) => {
                      if (cfPair.jA === cfPair.jB) return prev;
                      const nextId = prev.combinedFootingPairs.length + 1;
                      const p: CombinedFootingPair = {
                        id: nextId,
                        label: cfPair.type === 'strap' ? `SF${nextId}` : `CF${nextId}`,
                        type: cfPair.type,
                        jointIdA: cfPair.jA,
                        jointIdB: cfPair.jB,
                      };
                      return { ...prev, combinedFootingPairs: [...prev.combinedFootingPairs, p] };
                    })
                  }
                >
                  + Pair Columns
                </button>
              </div>
            </div>

            <div className="wb-card">
              <h4>One-Click Copy Top Floor Upward (Extrude Storey)</h4>
              <p style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 8px' }}>
                Extrudes all joints, beams, columns, shear walls, and slabs of the highest storey upward by +3150 mm with automatic vertical column & wall continuity.
              </p>
              <button
                className="btn-accent"
                onClick={() =>
                  onMutateProject((prev) => {
                    const topY = Math.max(...prev.joints.map((j) => j.y));
                    const deltaY = 3150;
                    const newY = topY + deltaY;
                    const topJoints = prev.joints.filter((j) => Math.abs(j.y - topY) <= 25);
                    if (topJoints.length === 0) return prev;

                    let maxJid = Math.max(...prev.joints.map((j) => j.id));
                    let maxMid = Math.max(...prev.members.map((m) => m.id));
                    let maxSid = Math.max(0, ...prev.slabs.map((s) => s.id));

                    const oldToNewJ = new Map<number, number>();
                    const addedJoints = topJoints.map((j) => {
                      const nid = ++maxJid;
                      oldToNewJ.set(j.id, nid);
                      return { ...j, id: nid, label: `J${nid}`, y: newY, isSupport: false };
                    });

                    const oldBeamToNewBeam = new Map<number, number>();
                    const addedBeams = prev.members
                      .filter((m) => m.category === 'beam' && oldToNewJ.has(m.originJointId) && oldToNewJ.has(m.terminalJointId))
                      .map((b) => {
                        const nid = ++maxMid;
                        oldBeamToNewBeam.set(b.id, nid);
                        return {
                          ...b,
                          id: nid,
                          originJointId: oldToNewJ.get(b.originJointId)!,
                          terminalJointId: oldToNewJ.get(b.terminalJointId)!,
                        };
                      });

                    // Extrude columns/walls reaching topY up to newY
                    const addedCols = prev.members
                      .filter((m) => m.category !== 'beam' && (oldToNewJ.has(m.terminalJointId) || oldToNewJ.has(m.originJointId)))
                      .map((c) => {
                        const topNode = oldToNewJ.has(c.terminalJointId) ? c.terminalJointId : c.originJointId;
                        return {
                          ...c,
                          id: ++maxMid,
                          originJointId: topNode,
                          terminalJointId: oldToNewJ.get(topNode)!,
                        };
                      });

                    const addedSlabs = prev.slabs
                      .filter((s) => Math.abs(s.levelY - topY) <= 30)
                      .map((s) => ({
                        ...s,
                        id: ++maxSid,
                        levelY: newY,
                        cornerJointIds: s.cornerJointIds.map((id) => oldToNewJ.get(id) || id),
                        supportingBeamIds: s.supportingBeamIds.map((bid) => oldBeamToNewBeam.get(bid) || bid),
                      }));

                    const nextGridSystem = prev.gridSystem
                      ? {
                          ...prev.gridSystem,
                          storeys: [
                            ...prev.gridSystem.storeys,
                            {
                              levelY: newY,
                              name: `Copied Floor (+${newY} mm)`,
                              defaultSlabThicknessMm: 135,
                              defaultLiveLoadKpa: 2.5,
                            },
                          ],
                        }
                      : prev.gridSystem;

                    return {
                      ...prev,
                      gridSystem: nextGridSystem,
                      joints: [...prev.joints, ...addedJoints],
                      members: [...prev.members, ...addedCols, ...addedBeams],
                      slabs: [...prev.slabs, ...addedSlabs],
                    };
                  })
                }
              >
                ▲ Copy Top Floor (+3150 mm Storey)
              </button>
            </div>
          </div>
        )}

        {/* 8. IS CODES, SEISMIC, WIND, P-DELTA & NAME PLATE SETTINGS */}
        {activeTab === 'combos_settings' && (
          <div className="editor-cards-grid">
            <div className="wb-card">
              <h4>IS 1893:2016 Seismic & Dynamic RSA Configuration</h4>
              <div className="inline-form">
                <label>
                  Zone
                  <select
                    value={project.seismic.zone}
                    onChange={(e) =>
                      onMutateProject((p) => ({ ...p, seismic: { ...p.seismic, zone: e.target.value as any } }))
                    }
                  >
                    <option value="II">Zone II (0.10)</option>
                    <option value="III">Zone III (0.16)</option>
                    <option value="IV">Zone IV (0.24)</option>
                    <option value="V">Zone V (0.36)</option>
                  </select>
                </label>
                <label>
                  Method
                  <select
                    value={project.seismic.method}
                    onChange={(e) =>
                      onMutateProject((p) => ({ ...p, seismic: { ...p.seismic, method: e.target.value as any } }))
                    }
                  >
                    <option value="RSA_CQC">Dynamic RSA (CQC Modal)</option>
                    <option value="RSA_SRSS">Dynamic RSA (SRSS Modal)</option>
                    <option value="ESM">Equivalent Static (ESM)</option>
                  </select>
                </label>
                <label>
                  Soil
                  <select
                    value={project.seismic.soilType}
                    onChange={(e) =>
                      onMutateProject((p) => ({ ...p, seismic: { ...p.seismic, soilType: e.target.value as any } }))
                    }
                  >
                    <option value="I_Rocky">Type I (Hard/Rock)</option>
                    <option value="II_Medium">Type II (Medium)</option>
                    <option value="III_Soft">Type III (Soft Soil)</option>
                  </select>
                </label>
                <label>
                  R Factor
                  <input
                    type="number"
                    step={0.5}
                    value={project.seismic.responseReductionR}
                    onChange={(e) =>
                      onMutateProject((p) => ({
                        ...p,
                        seismic: { ...p.seismic, responseReductionR: Number(e.target.value) },
                      }))
                    }
                    style={{ width: 65 }}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={project.analysisConfig.pDeltaEnabled}
                    onChange={(e) =>
                      onMutateProject((p) => ({
                        ...p,
                        analysisConfig: { ...p.analysisConfig, pDeltaEnabled: e.target.checked },
                      }))
                    }
                  />
                  2nd-Order P-Delta
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={project.seismic.rigidDiaphragm}
                    onChange={(e) =>
                      onMutateProject((p) => ({
                        ...p,
                        seismic: { ...p.seismic, rigidDiaphragm: e.target.checked },
                      }))
                    }
                  />
                  Rigid Floor Diaphragm
                </label>
              </div>
            </div>

            <div className="wb-card">
              <h4>IS 875 (Part 3): 2015 Wind & Geotechnical Settings</h4>
              <div className="inline-form">
                <label>
                  Basic Wind Vb (m/s)
                  <select
                    value={project.wind.basicWindSpeedVb}
                    onChange={(e) =>
                      onMutateProject((p) => ({
                        ...p,
                        wind: { ...p.wind, basicWindSpeedVb: Number(e.target.value) },
                      }))
                    }
                  >
                    {[33, 39, 44, 47, 50, 55].map((v) => <option key={v} value={v}>{v} m/s</option>)}
                  </select>
                </label>
                <label>
                  Terrain Category
                  <select
                    value={project.wind.terrainCategory}
                    onChange={(e) =>
                      onMutateProject((p) => ({
                        ...p,
                        wind: { ...p.wind, terrainCategory: Number(e.target.value) as 1 | 2 | 3 | 4 },
                      }))
                    }
                  >
                    <option value={1}>Cat 1 (Exposed Open)</option>
                    <option value={2}>Cat 2 (Suburban Open)</option>
                    <option value={3}>Cat 3 (Built-up Urban)</option>
                    <option value={4}>Cat 4 (Dense High-Rise)</option>
                  </select>
                </label>
                <label>
                  Soil SBC (kPa)
                  <input
                    type="number"
                    step={10}
                    value={project.namePlate.soilSbcKpa}
                    onChange={(e) =>
                      onMutateProject((p) => ({
                        ...p,
                        namePlate: { ...p.namePlate, soilSbcKpa: Number(e.target.value) },
                      }))
                    }
                    style={{ width: 85 }}
                  />
                </label>
              </div>
            </div>

            <div className="wb-card">
              <h4>Drawing Name Plate & Title Block</h4>
              <div className="inline-form">
                <input
                  placeholder="Project Title"
                  value={project.namePlate.projectTitle}
                  onChange={(e) =>
                    onMutateProject((p) => ({
                      ...p,
                      namePlate: { ...p.namePlate, projectTitle: e.target.value },
                    }))
                  }
                />
                <input
                  placeholder="Client Name"
                  value={project.namePlate.clientName}
                  onChange={(e) =>
                    onMutateProject((p) => ({
                      ...p,
                      namePlate: { ...p.namePlate, clientName: e.target.value },
                    }))
                  }
                />
                <input
                  placeholder="Structural Engineer"
                  value={project.namePlate.structuralEngineer}
                  onChange={(e) =>
                    onMutateProject((p) => ({
                      ...p,
                      namePlate: { ...p.namePlate, structuralEngineer: e.target.value },
                    }))
                  }
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
