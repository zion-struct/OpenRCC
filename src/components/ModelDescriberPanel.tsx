import React, { useState } from 'react';
import {
  BuildingOccupancy,
  DOF6,
  ExposureCondition,
  SlabEdgeCondition,
  StructuralProject,
} from '../types/structural';
import {
  calculateMasonryWallLoadKnPerM,
  getExposureRequirements,
  MatchPropertySource,
  purgeDanglingReferences,
  renumberAllElementsSequentially,
  validateModelReadiness,
} from '../engine/cadOperations';
import {
  batchUpdateSelectedElements,
  CadMultiSelection,
  countSelectedItems,
  deleteMultiSelectedElements,
  transformSelectedElements,
} from '../engine/precisionCad';

interface ModelDescriberPanelProps {
  project: StructuralProject;
  selectedMemberId: number | null;
  selectedJointId: number | null;
  selectedSlabId: number | null;
  multiSelection: CadMultiSelection;
  onClearMultiSelection: () => void;
  onSelectMember: (id: number | null) => void;
  onSelectJoint: (id: number | null) => void;
  onSelectSlab: (id: number | null) => void;
  onCopySourceForPainting: (src: MatchPropertySource) => void;
  onMutateProject: (updater: (prev: StructuralProject) => StructuralProject, msg?: string) => void;
  onProceedToAnalysisAndDesign: () => void;
}

const DOF_LABELS = ['Ux', 'Uy', 'Uz', 'Rx', 'Ry', 'Rz'] as const;

export const ModelDescriberPanel: React.FC<ModelDescriberPanelProps> = ({
  project,
  selectedMemberId,
  selectedJointId,
  selectedSlabId,
  multiSelection,
  onClearMultiSelection,
  onSelectMember,
  onSelectJoint,
  onSelectSlab,
  onCopySourceForPainting,
  onMutateProject,
  onProceedToAnalysisAndDesign,
}) => {
  const selMember = project.members.find((m) => m.id === selectedMemberId) || null;
  const selJoint = project.joints.find((j) => j.id === selectedJointId) || null;
  const selSlab = project.slabs.find((s) => s.id === selectedSlabId) || null;

  // Local wall calculator & load adder state
  const [wallCalc, setWallCalc] = useState({
    thkMm: 230,
    heightMm: 2700,
    unitWt: 8.5, // AAC Block default
    openingPct: 15,
  });
  const [ptInput, setPtInput] = useState({ caseId: 'DL' as 'DL' | 'LL' | 'SIDL', magKn: -15, distMm: 1500, note: 'Secondary Beam / Point Load' });
  const [trapInput, setTrapInput] = useState({ caseId: 'DL' as 'DL' | 'LL' | 'SIDL', peakKnM: -12, shape: 'triangular_sym' as 'triangular_sym' | 'trapezoidal_sym' | 'linear_ramp' });
  const [nodalInput, setNodalInput] = useState({ caseId: 'DL' as 'DL' | 'LL', fx: 0, fy: -25, fz: 0, mx: 0, mz: 0, note: 'Water Tank / Equipment Load' });

  // Batch Property & Precision Move / Copy / Linear Array state
  const [batchForm, setBatchForm] = useState({
    applyB: false,
    b: 230,
    applyD: false,
    D: 450,
    applyGrades: false,
    fck: 25,
    fy: 500,
    applyWallLoad: false,
    wallBrickLoadKnPerM: 8.5,
    releasePreset: '' as '' | 'rigid' | 'pinned' | 'secondary_torsion_free',
    applySlabProps: false,
    slabThickness: 135,
    slabLiveLoad: 2.0,
  });
  const [xform, setXform] = useState({ dxMm: 3000, dyMm: 0, dzMm: 0, copies: 1 });

  const readiness = validateModelReadiness(project);
  const computedWallUdl = calculateMasonryWallLoadKnPerM(
    wallCalc.thkMm,
    wallCalc.heightMm,
    wallCalc.unitWt,
    wallCalc.openingPct
  );

  const multiTotal = countSelectedItems(multiSelection);

  // Reusable Precision Move / Copy / Linear Array Card (works for Multi-Selection AND Single Selection!)
  const renderPrecisionTransformCard = (activeSel: CadMultiSelection) => (
    <div className="wall-calc-card" style={{ marginTop: 8 }}>
      <div style={{ fontSize: 10.5, color: '#67e8f9', fontWeight: 700, marginBottom: 5 }}>
        ✥ Exact 3D Move / Copy / Linear Array (mm)
      </div>
      <div className="quick-prop-row" style={{ marginBottom: 6 }}>
        <label>
          ΔX (mm)
          <input type="number" step={100} value={xform.dxMm} onChange={(e) => setXform({ ...xform, dxMm: Number(e.target.value) })} />
        </label>
        <label>
          ΔY Elev (mm)
          <input type="number" step={100} value={xform.dyMm} onChange={(e) => setXform({ ...xform, dyMm: Number(e.target.value) })} />
        </label>
        <label>
          ΔZ (mm)
          <input type="number" step={100} value={xform.dzMm} onChange={(e) => setXform({ ...xform, dzMm: Number(e.target.value) })} />
        </label>
      </div>
      <div className="inline-form">
        <label style={{ fontSize: 10.5, color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Copies N:
          <input
            type="number"
            min={1}
            max={20}
            value={xform.copies}
            onChange={(e) => setXform({ ...xform, copies: Math.max(1, Math.min(20, Number(e.target.value))) })}
            style={{ width: 52 }}
          />
        </label>
        <button
          className="btn-secondary"
          style={{ flex: 1 }}
          onClick={() => {
            let msg = '';
            onMutateProject((prev) => {
              const res = transformSelectedElements(prev, activeSel, 'move', xform.dxMm, xform.dyMm, xform.dzMm, 1);
              msg = res.message;
              return res.project;
            }, msg || `Moved selection by (${xform.dxMm}, ${xform.dyMm}, ${xform.dzMm}) mm`);
          }}
        >
          ✥ Move
        </button>
        <button
          className="btn-accent"
          style={{ flex: 1.2 }}
          onClick={() => {
            let msg = '';
            onMutateProject((prev) => {
              const res = transformSelectedElements(prev, activeSel, 'copy', xform.dxMm, xform.dyMm, xform.dzMm, xform.copies);
              msg = res.message;
              return res.project;
            }, msg || `Copied ×${xform.copies} at (${xform.dxMm}, ${xform.dyMm}, ${xform.dzMm}) mm`);
          }}
        >
          ⧉ Copy Array (×{xform.copies})
        </button>
      </div>
    </div>
  );

  // ==========================================================================
  // 0. MULTI-SELECTION BATCH PROPERTY & PRECISION TRANSFORM EDITOR
  // ==========================================================================
  if (multiTotal > 1) {
    return (
      <div className="describer-container">
        <div className="inspector-header">
          <div>
            <span className="badge-cat">MULTI-SELECTION BATCH EDITOR</span>
            <h3>
              {multiTotal} Items Selected{' '}
              <small>
                ({multiSelection.memberIds.length} Mems · {multiSelection.slabIds.length} Slabs · {multiSelection.jointIds.length} Jnts)
              </small>
            </h3>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="hud-btn" onClick={onClearMultiSelection}>
              Clear
            </button>
            <button
              className="hud-btn"
              style={{ color: '#f87171', borderColor: '#7f1d1d' }}
              onClick={() => {
                onMutateProject(
                  (prev) => deleteMultiSelectedElements(prev, multiSelection),
                  `Batch deleted ${multiTotal} selected elements`
                );
                onClearMultiSelection();
              }}
            >
              Delete All
            </button>
          </div>
        </div>

        <div className="sec-subhdr">1. Batch Assign Section, Grades & Loads</div>
        <p style={{ fontSize: 11, color: '#94a3b8', margin: '0 0 8px' }}>
          Check only the properties you want to overwrite across all selected elements:
        </p>

        {multiSelection.memberIds.length > 0 && (
          <div className="wall-calc-card" style={{ marginBottom: 8 }}>
            <div className="trial-grid">
              <label>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={batchForm.applyB} onChange={(e) => setBatchForm({ ...batchForm, applyB: e.target.checked })} />
                  Width / Dia b (mm)
                </span>
                <input type="number" step={25} value={batchForm.b} onChange={(e) => setBatchForm({ ...batchForm, b: Number(e.target.value), applyB: true })} />
              </label>
              <label>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={batchForm.applyD} onChange={(e) => setBatchForm({ ...batchForm, applyD: e.target.checked })} />
                  Depth D (mm)
                </span>
                <input type="number" step={25} value={batchForm.D} onChange={(e) => setBatchForm({ ...batchForm, D: Number(e.target.value), applyD: true })} />
              </label>
              <label>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={batchForm.applyWallLoad} onChange={(e) => setBatchForm({ ...batchForm, applyWallLoad: e.target.checked })} />
                  Beam Wall UDL (kN/m)
                </span>
                <input
                  type="number"
                  step={0.5}
                  value={batchForm.wallBrickLoadKnPerM}
                  onChange={(e) => setBatchForm({ ...batchForm, wallBrickLoadKnPerM: Number(e.target.value), applyWallLoad: true })}
                />
              </label>
              <label>
                End Fixity Preset
                <select
                  value={batchForm.releasePreset}
                  onChange={(e) => setBatchForm({ ...batchForm, releasePreset: e.target.value as any })}
                >
                  <option value="">(Keep Current)</option>
                  <option value="rigid">Continuous Rigid</option>
                  <option value="pinned">Simply Supported (Pin)</option>
                  <option value="secondary_torsion_free">Secondary (No Torsion)</option>
                </select>
              </label>
            </div>
          </div>
        )}

        {multiSelection.slabIds.length > 0 && (
          <div className="wall-calc-card" style={{ marginBottom: 8 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#93c5fd', marginBottom: 5 }}>
              <input
                type="checkbox"
                checked={batchForm.applySlabProps}
                onChange={(e) => setBatchForm({ ...batchForm, applySlabProps: e.target.checked })}
              />
              Overwrite Selected Slabs ({multiSelection.slabIds.length})
            </label>
            <div className="trial-grid" style={{ marginBottom: 0 }}>
              <label>
                Slab Thickness (mm)
                <input
                  type="number"
                  step={5}
                  value={batchForm.slabThickness}
                  onChange={(e) => setBatchForm({ ...batchForm, slabThickness: Number(e.target.value), applySlabProps: true })}
                />
              </label>
              <label>
                Imposed Live Load (kPa)
                <input
                  type="number"
                  step={0.25}
                  value={batchForm.slabLiveLoad}
                  onChange={(e) => setBatchForm({ ...batchForm, slabLiveLoad: Number(e.target.value), applySlabProps: true })}
                />
              </label>
            </div>
          </div>
        )}

        <div className="wall-calc-card" style={{ marginBottom: 8 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#cbd5e1', marginBottom: 5 }}>
            <input
              type="checkbox"
              checked={batchForm.applyGrades}
              onChange={(e) => setBatchForm({ ...batchForm, applyGrades: e.target.checked })}
            />
            Overwrite Material Grades (fck & fy)
          </label>
          <div className="trial-grid" style={{ marginBottom: 0 }}>
            <label>
              Concrete fck
              <select value={batchForm.fck} onChange={(e) => setBatchForm({ ...batchForm, fck: Number(e.target.value), applyGrades: true })}>
                {[20, 25, 30, 35, 40, 45, 50].map((g) => <option key={g} value={g}>M{g}</option>)}
              </select>
            </label>
            <label>
              Rebar fy
              <select value={batchForm.fy} onChange={(e) => setBatchForm({ ...batchForm, fy: Number(e.target.value), applyGrades: true })}>
                {[415, 500, 550].map((g) => <option key={g} value={g}>Fe{g}</option>)}
              </select>
            </label>
          </div>
        </div>

        <button
          className="btn-primary"
          style={{ width: '100%', marginBottom: 6 }}
          onClick={() =>
            onMutateProject(
              (prev) =>
                batchUpdateSelectedElements(prev, multiSelection, {
                  b: batchForm.applyB ? batchForm.b : undefined,
                  D: batchForm.applyD ? batchForm.D : undefined,
                  fck: batchForm.applyGrades ? batchForm.fck : undefined,
                  fy: batchForm.applyGrades ? batchForm.fy : undefined,
                  wallBrickLoadKnPerM: batchForm.applyWallLoad ? batchForm.wallBrickLoadKnPerM : undefined,
                  releasePreset: batchForm.releasePreset || undefined,
                  slabThickness: batchForm.applySlabProps ? batchForm.slabThickness : undefined,
                  slabLiveLoad: batchForm.applySlabProps ? batchForm.slabLiveLoad : undefined,
                }),
              `Batch updated properties on ${multiTotal} selected elements`
            )
          }
        >
          ✓ Apply Checked Properties to {multiTotal} Selected Items
        </button>

        {renderPrecisionTransformCard(multiSelection)}
      </div>
    );
  }

  // ==========================================================================
  // 1. MEMBER DESCRIBER (BEAM / COLUMN / CIRCULAR COL / SHEAR WALL)
  // ==========================================================================
  if (selMember) {
    const j1 = project.joints.find((j) => j.id === selMember.originJointId);
    const j2 = project.joints.find((j) => j.id === selMember.terminalJointId);
    const lenMm = j1 && j2 ? Math.round(Math.hypot(j2.x - j1.x, j2.y - j1.y, j2.z - j1.z)) : 0;
    const memberPtLoads = project.pointLoads.filter((p) => p.memberId === selMember.id);
    const memberUdLoads = project.udLoads.filter((u) => u.memberId === selMember.id && u.source === 'manual');
    const memberTrapLoads = project.trapLoads.filter((t) => t.memberId === selMember.id && t.source !== 'slab_yield_line');

    const updateThisMember = (patch: Partial<typeof selMember>, msg?: string) => {
      onMutateProject(
        (prev) => ({
          ...prev,
          members: prev.members.map((m) => (m.id === selMember.id ? { ...m, ...patch } : m)),
        }),
        msg
      );
    };

    const setReleasePreset = (preset: 'rigid' | 'pinned_ends' | 'secondary_torsion_free' | 'cantilever_tip') => {
      const rigid: DOF6 = [false, false, false, false, false, false];
      if (preset === 'rigid') {
        updateThisMember({ releasesOrigin: [...rigid], releasesTerminal: [...rigid] }, 'Set member ends Rigid/Continuous');
      } else if (preset === 'pinned_ends') {
        updateThisMember(
          {
            releasesOrigin: [false, false, false, false, true, true],
            releasesTerminal: [false, false, false, false, true, true],
          },
          'Set Simply Supported Pinned ends (Ry, Rz released)'
        );
      } else if (preset === 'secondary_torsion_free') {
        updateThisMember(
          {
            releasesOrigin: [false, false, false, true, false, true],
            releasesTerminal: [false, false, false, true, false, true],
          },
          'Set Secondary Beam (Torsion Rx & Bending Rz released — no twist on main beam)'
        );
      } else if (preset === 'cantilever_tip') {
        updateThisMember(
          {
            releasesOrigin: [...rigid],
            releasesTerminal: [false, false, false, false, false, false],
          },
          'Set Fixed Origin for Cantilever'
        );
      }
    };

    return (
      <div className="describer-container">
        <div className="inspector-header">
          <div>
            <span className="badge-cat">MODEL DESCRIBER · {selMember.category.toUpperCase()}</span>
            <h3>
              {selMember.label} <small>({lenMm} mm, J{selMember.originJointId}→J{selMember.terminalJointId})</small>
            </h3>
          </div>
          <button
            className="hud-btn"
            style={{ color: '#f87171', borderColor: '#7f1d1d' }}
            onClick={() => {
              onMutateProject((prev) =>
                purgeDanglingReferences({
                  ...prev,
                  members: prev.members.filter((m) => m.id !== selMember.id),
                }), `Deleted ${selMember.label}`);
              onSelectMember(null);
            }}
          >
            Delete
          </button>
        </div>

        {/* Identity, Group Tag & Describing Engineering Notes */}
        <div className="sec-subhdr">1. Identity, Role & Engineering Description</div>
        <div className="trial-grid">
          <label>
            Member Mark / Label
            <input value={selMember.label} onChange={(e) => updateThisMember({ label: e.target.value })} />
          </label>
          <label>
            Structural Role / Group
            <select
              value={selMember.groupTag || 'Primary Frame'}
              onChange={(e) => updateThisMember({ groupTag: e.target.value })}
            >
              <option value="Primary Frame">Primary SMRF Frame</option>
              <option value="Secondary Beam">Secondary Supported Beam</option>
              <option value="Plinth Tie Beam">Plinth Tie Beam</option>
              <option value="Cantilever Beam">Cantilever Beam</option>
              <option value="Transfer Girder">Transfer Girder / Floating Col Support</option>
              <option value="Staircase Landing">Staircase Landing Support</option>
              <option value="Gravity Column">Gravity / Corner Column</option>
            </select>
          </label>
        </div>
        <label className="full-lbl" style={{ marginBottom: 8 }}>
          Describing Note (Appears in Model Audit & Documentation)
          <input
            placeholder="e.g., Rests on B4 without inducing torsion; supports 230mm external facade wall"
            value={selMember.descriptionNote || ''}
            onChange={(e) => updateThisMember({ descriptionNote: e.target.value })}
          />
        </label>

        {/* Cross-Section, Material Grades, Clear Cover & Orientation */}
        <div className="sec-subhdr">2. Section Size, Grades & Orientation</div>
        <div className="trial-grid">
          <label>
            {selMember.category === 'circular_column' ? 'Diameter (mm)' : selMember.category === 'shear_wall' ? 'Wall Thickness tw (mm)' : 'Width b (mm)'}
            <input
              type="number"
              step={25}
              value={selMember.b}
              onChange={(e) => {
                const val = Math.max(120, Number(e.target.value));
                updateThisMember(
                  selMember.category === 'circular_column' ? { b: val, D: val } : { b: val }
                );
              }}
            />
          </label>
          {selMember.category !== 'circular_column' && (
            <label>
              {selMember.category === 'shear_wall' ? 'Wall Length lw (mm)' : 'Overall Depth D (mm)'}
              <input
                type="number"
                step={25}
                value={selMember.D}
                onChange={(e) => updateThisMember({ D: Math.max(150, Number(e.target.value)) })}
              />
            </label>
          )}
          <label>
            Concrete Grade (fck)
            <select value={selMember.fck} onChange={(e) => updateThisMember({ fck: Number(e.target.value) })}>
              {[20, 25, 30, 35, 40, 45, 50].map((g) => <option key={g} value={g}>M{g} ({g} MPa)</option>)}
            </select>
          </label>
          <label>
            Main Rebar Grade (fy)
            <select value={selMember.fy} onChange={(e) => updateThisMember({ fy: Number(e.target.value) })}>
              {[415, 500, 550].map((g) => <option key={g} value={g}>Fe{g}</option>)}
            </select>
          </label>
          <label>
            Clear Cover (mm)
            <input
              type="number"
              step={5}
              value={selMember.cover}
              onChange={(e) => updateThisMember({ cover: Math.max(15, Number(e.target.value)) })}
            />
          </label>
          <label>
            Orientation Angle α°
            <select value={selMember.alphaDeg} onChange={(e) => updateThisMember({ alphaDeg: Number(e.target.value) })}>
              <option value={0}>0° (Standard / X-Major)</option>
              <option value={90}>90° (Rotated π/2 / Z-Major)</option>
              <option value={45}>45° (Inclined Skew)</option>
            </select>
          </label>
        </div>

        <div className="trial-actions">
          <button
            className="btn-secondary"
            onClick={() => onCopySourceForPainting({ kind: 'member', id: selMember.id })}
            title="Copy properties and switch to Match Properties brush on 2D canvas"
          >
            🖌 Match Props to Others
          </button>
          <button
            className="btn-secondary"
            onClick={() =>
              onMutateProject((prev) => ({
                ...prev,
                members: prev.members.map((m) =>
                  m.label === selMember.label && m.category === selMember.category
                    ? { ...m, b: selMember.b, D: selMember.D, fck: selMember.fck, fy: selMember.fy, alphaDeg: selMember.alphaDeg, cover: selMember.cover }
                    : m
                ),
              }), `Applied ${selMember.b}x${selMember.D} M${selMember.fck} to all '${selMember.label}' members`)
            }
          >
            Apply to All `{selMember.label}` Stack
          </button>
        </div>

        {/* 6-DOF Member End Releases (Exact Space Frame Structural Behavior!) */}
        <div className="sec-subhdr">3. End Fixity / 6-DOF Releases (Origin & Terminal)</div>
        <div className="preset-chips-row">
          <button className="hud-btn" onClick={() => setReleasePreset('rigid')}>Continuous Rigid [R]</button>
          <button className="hud-btn" onClick={() => setReleasePreset('pinned_ends')}>Simply Supported [Pin]</button>
          <button className="hud-btn" onClick={() => setReleasePreset('secondary_torsion_free')}>Secondary (No Torsion)</button>
        </div>
        <div className="dof-release-box">
          <div className="dof-row">
            <span>Origin (J{selMember.originJointId}) Free:</span>
            {DOF_LABELS.map((lbl, idx) => (
              <label key={`o_${lbl}`}>
                <input
                  type="checkbox"
                  checked={selMember.releasesOrigin[idx]}
                  onChange={(e) => {
                    const next = [...selMember.releasesOrigin] as DOF6;
                    next[idx] = e.target.checked;
                    updateThisMember({ releasesOrigin: next });
                  }}
                />
                {lbl}
              </label>
            ))}
          </div>
          <div className="dof-row">
            <span>Term (J{selMember.terminalJointId}) Free:</span>
            {DOF_LABELS.map((lbl, idx) => (
              <label key={`t_${lbl}`}>
                <input
                  type="checkbox"
                  checked={selMember.releasesTerminal[idx]}
                  onChange={(e) => {
                    const next = [...selMember.releasesTerminal] as DOF6;
                    next[idx] = e.target.checked;
                    updateThisMember({ releasesTerminal: next });
                  }}
                />
                {lbl}
              </label>
            ))}
          </div>
        </div>

        {/* Masonry Wall Load Calculator & Custom Beam Loads */}
        {selMember.category === 'beam' && (
          <>
            <div className="sec-subhdr">4. Masonry Wall & Superimposed Loads on Beam</div>
            <label className="full-lbl" style={{ marginBottom: 6 }}>
              Direct Wall / Partition UDL on {selMember.label} (kN/m)
              <input
                type="number"
                step={0.25}
                value={selMember.wallBrickLoadKnPerM}
                onChange={(e) => updateThisMember({ wallBrickLoadKnPerM: Math.max(0, Number(e.target.value)) })}
              />
            </label>

            <div className="wall-calc-card">
              <div style={{ fontSize: 10.5, color: '#93c5fd', fontWeight: 600, marginBottom: 4 }}>
                Smart Wall Load Calculator (Brick / AAC + Plaster - Openings)
              </div>
              <div className="trial-grid" style={{ marginBottom: 6 }}>
                <label>
                  Block Density
                  <select value={wallCalc.unitWt} onChange={(e) => setWallCalc({ ...wallCalc, unitWt: Number(e.target.value) })}>
                    <option value={8.5}>AAC Block (8.5 kN/m³)</option>
                    <option value={20}>Red Clay Brick (20 kN/m³)</option>
                    <option value={18}>Fly-Ash Brick (18 kN/m³)</option>
                  </select>
                </label>
                <label>
                  Wall Thk (mm)
                  <select value={wallCalc.thkMm} onChange={(e) => setWallCalc({ ...wallCalc, thkMm: Number(e.target.value) })}>
                    <option value={230}>230 mm (9" Full Wall)</option>
                    <option value={150}>150 mm (6" Wall)</option>
                    <option value={115}>115 mm (4.5" Partition)</option>
                    <option value={100}>100 mm Wall</option>
                  </select>
                </label>
                <label>
                  Clear Height (mm)
                  <input type="number" step={100} value={wallCalc.heightMm} onChange={(e) => setWallCalc({ ...wallCalc, heightMm: Number(e.target.value) })} />
                </label>
                <label>
                  Window/Door Opening %
                  <input type="number" min={0} max={75} value={wallCalc.openingPct} onChange={(e) => setWallCalc({ ...wallCalc, openingPct: Number(e.target.value) })} />
                </label>
              </div>
              <button
                className="btn-accent"
                style={{ width: '100%' }}
                onClick={() =>
                  updateThisMember(
                    {
                      wallBrickLoadKnPerM: computedWallUdl,
                      wallThicknessMm: wallCalc.thkMm,
                      wallHeightMm: wallCalc.heightMm,
                      wallOpeningPercent: wallCalc.openingPct,
                      masonryUnitWeightKnM3: wallCalc.unitWt,
                    },
                    `Applied calculated wall load ${computedWallUdl} kN/m to ${selMember.label}`
                  )
                }
              >
                Apply Calculated Wall UDL = {computedWallUdl} kN/m
              </button>
            </div>

            {/* Add Point Load or Triangular/Trapezoidal UIL */}
            <div className="wall-calc-card" style={{ marginTop: 6 }}>
              <div style={{ fontSize: 10.5, color: '#cbd5e1', fontWeight: 600, marginBottom: 4 }}>
                Add Point Load / Triangular-Trapezoidal Load
              </div>
              <div className="inline-form" style={{ marginBottom: 5 }}>
                <select value={ptInput.caseId} onChange={(e) => setPtInput({ ...ptInput, caseId: e.target.value as any })}>
                  <option value="DL">DL</option>
                  <option value="LL">LL</option>
                  <option value="SIDL">SIDL</option>
                </select>
                <input type="number" placeholder="kN (-down)" value={ptInput.magKn} onChange={(e) => setPtInput({ ...ptInput, magKn: Number(e.target.value) })} style={{ width: 72 }} />
                <input type="number" placeholder="Dist mm" value={ptInput.distMm} onChange={(e) => setPtInput({ ...ptInput, distMm: Number(e.target.value) })} style={{ width: 78 }} />
                <button
                  className="hud-btn"
                  onClick={() =>
                    onMutateProject((prev) => ({
                      ...prev,
                      pointLoads: [
                        ...prev.pointLoads,
                        {
                          id: Date.now(),
                          memberId: selMember.id,
                          loadCase: ptInput.caseId,
                          coordSystem: 'global',
                          direction: 'Y',
                          magnitudeKn: ptInput.magKn,
                          distanceFromOriginMm: ptInput.distMm,
                          note: ptInput.note,
                        },
                      ],
                    }), `Added ${ptInput.magKn} kN point load on ${selMember.label}`)
                  }
                >
                  + Point Load
                </button>
              </div>

              <div className="inline-form">
                <select value={trapInput.shape} onChange={(e) => setTrapInput({ ...trapInput, shape: e.target.value as any })}>
                  <option value="linear_ramp">UIL Ramp (0 → w)</option>
                  <option value="triangular_sym">Symmetric Triangle</option>
                  <option value="trapezoidal_sym">Trapezoidal</option>
                </select>
                <input type="number" value={trapInput.peakKnM} onChange={(e) => setTrapInput({ ...trapInput, peakKnM: Number(e.target.value) })} style={{ width: 70 }} />
                <button
                  className="hud-btn"
                  onClick={() =>
                    onMutateProject((prev) => ({
                      ...prev,
                      trapLoads: [
                        ...prev.trapLoads,
                        {
                          id: Date.now(),
                          memberId: selMember.id,
                          loadCase: trapInput.caseId,
                          coordSystem: 'global',
                          direction: 'Y',
                          w1KnPerM: 0,
                          wMaxKnPerM: trapInput.peakKnM,
                          shape: trapInput.shape,
                          source: 'manual',
                        },
                      ],
                    }), `Added ${trapInput.shape} load on ${selMember.label}`)
                  }
                >
                  + UIL (kN/m)
                </button>
              </div>

              {(memberPtLoads.length > 0 || memberUdLoads.length > 0 || memberTrapLoads.length > 0) && (
                <div className="attached-loads-list">
                  {memberUdLoads.map((ul) => (
                    <div key={ul.id} className="load-chip">
                      <span>UDL [{ul.loadCase}]: {ul.wKnPerM} kN/m</span>
                      <button onClick={() => onMutateProject((p) => ({ ...p, udLoads: p.udLoads.filter((x) => x.id !== ul.id) }))}>✕</button>
                    </div>
                  ))}
                  {memberPtLoads.map((pl) => (
                    <div key={pl.id} className="load-chip">
                      <span>Pt [{pl.loadCase}]: {pl.magnitudeKn} kN @ {pl.distanceFromOriginMm}mm</span>
                      <button onClick={() => onMutateProject((p) => ({ ...p, pointLoads: p.pointLoads.filter((x) => x.id !== pl.id) }))}>✕</button>
                    </div>
                  ))}
                  {memberTrapLoads.map((tl) => (
                    <div key={tl.id} className="load-chip">
                      <span>{tl.shape} [{tl.loadCase}]: {tl.wMaxKnPerM} kN/m</span>
                      <button onClick={() => onMutateProject((p) => ({ ...p, trapLoads: p.trapLoads.filter((x) => x.id !== tl.id) }))}>✕</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {renderPrecisionTransformCard({ memberIds: [selMember.id], slabIds: [], jointIds: [] })}
      </div>
    );
  }

  // ==========================================================================
  // 2. SLAB PANEL & ROOM DESCRIBER
  // ==========================================================================
  if (selSlab) {
    const updateSlab = (patch: Partial<typeof selSlab>) => {
      onMutateProject((prev) => ({
        ...prev,
        slabs: prev.slabs.map((s) => (s.id === selSlab.id ? { ...s, ...patch } : s)),
      }));
    };

    return (
      <div className="describer-container">
        <div className="inspector-header">
          <div>
            <span className="badge-cat">SLAB & ROOM DESCRIBER</span>
            <h3>
              {selSlab.label} <small>({selSlab.lx} × {selSlab.ly} mm @ +{selSlab.levelY} mm)</small>
            </h3>
          </div>
          <button
            className="hud-btn"
            style={{ color: '#f87171' }}
            onClick={() => {
              onMutateProject((prev) => ({ ...prev, slabs: prev.slabs.filter((s) => s.id !== selSlab.id) }));
              onSelectSlab(null);
            }}
          >
            Delete
          </button>
        </div>

        <div className="trial-grid">
          <label>
            Slab Mark
            <input value={selSlab.label} onChange={(e) => updateSlab({ label: e.target.value })} />
          </label>
          <label>
            Room / Architectural Usage
            <select
              value={selSlab.roomUsage || 'Living / Bedroom'}
              onChange={(e) => {
                const u = e.target.value;
                const autoLl =
                  u === 'Corridor / Stair Lobby' ? 4.0 :
                  u === 'Balcony' ? 3.0 :
                  u === 'Kitchen' ? 3.0 :
                  u === 'Terrace' ? 1.5 : 2.0;
                updateSlab({
                  roomUsage: u,
                  liveLoad: autoLl,
                  sunkenDepthMm: u === 'Sunken Toilet' ? 250 : 0,
                });
              }}
            >
              <option value="Living / Bedroom">Living / Bedroom (IS 875: 2.0 kPa)</option>
              <option value="Kitchen">Kitchen / Dining (3.0 kPa)</option>
              <option value="Sunken Toilet">Sunken Toilet / Bath (2.0 kPa + Sunk)</option>
              <option value="Balcony">Balcony / Sitout (3.0 kPa)</option>
              <option value="Corridor / Stair Lobby">Corridor / Public Lobby (4.0 kPa)</option>
              <option value="Office / Commercial">Office / Commercial Floor (4.0 kPa)</option>
              <option value="Terrace">Accessible Roof Terrace (1.5 kPa)</option>
            </select>
          </label>
          <label>
            Slab Thickness D (mm)
            <input type="number" step={5} value={selSlab.thickness} onChange={(e) => updateSlab({ thickness: Math.max(90, Number(e.target.value)) })} />
          </label>
          <label>
            Sunken Fill Depth (mm)
            <input type="number" step={25} value={selSlab.sunkenDepthMm || 0} onChange={(e) => updateSlab({ sunkenDepthMm: Math.max(0, Number(e.target.value)) })} />
          </label>
          <label>
            Imposed Live Load (kN/m²)
            <input type="number" step={0.25} value={selSlab.liveLoad} onChange={(e) => updateSlab({ liveLoad: Math.max(0, Number(e.target.value)) })} />
          </label>
          <label>
            Floor Finish / Waterproofing (kN/m²)
            <input type="number" step={0.25} value={selSlab.floorFinish} onChange={(e) => updateSlab({ floorFinish: Math.max(0, Number(e.target.value)) })} />
          </label>
          <label>
            Concrete Grade fck
            <select value={selSlab.fck} onChange={(e) => updateSlab({ fck: Number(e.target.value) })}>
              {[20, 25, 30, 35, 40].map((g) => <option key={g} value={g}>M{g}</option>)}
            </select>
          </label>
          <label>
            Rebar Grade fy
            <select value={selSlab.fy} onChange={(e) => updateSlab({ fy: Number(e.target.value) })}>
              {[415, 500, 550].map((g) => <option key={g} value={g}>Fe{g}</option>)}
            </select>
          </label>
        </div>

        <label className="full-lbl" style={{ marginBottom: 8 }}>
          IS 456 Table 26 Boundary Continuity Condition
          <select
            value={selSlab.edgeCondition}
            onChange={(e) => updateSlab({ edgeCondition: e.target.value as SlabEdgeCondition })}
          >
            <option value="interior_panel">Case 1: Interior Panel (All 4 Edges Continuous)</option>
            <option value="one_short_discontinuous">Case 2: One Short Edge Discontinuous</option>
            <option value="one_long_discontinuous">Case 3: One Long Edge Discontinuous</option>
            <option value="two_adjacent_discontinuous">Case 4: Two Adjacent Edges Discontinuous (Corner)</option>
            <option value="two_short_discontinuous">Case 5: Two Short Edges Discontinuous</option>
            <option value="two_long_discontinuous">Case 6: Two Long Edges Discontinuous</option>
            <option value="three_discontinuous_one_long_cont">Case 7: Three Edges Discontinuous (1 Long Cont.)</option>
            <option value="three_discontinuous_one_short_cont">Case 8: Three Edges Discontinuous (1 Short Cont.)</option>
            <option value="four_edges_discontinuous">Case 9: Four Edges Discontinuous (Simply Supported)</option>
          </select>
        </label>

        <label className="full-lbl">
          Slab Note / Special Instruction
          <input
            placeholder="e.g., Provide waterproof brick-bat coba in sunken portion"
            value={selSlab.descriptionNote || ''}
            onChange={(e) => updateSlab({ descriptionNote: e.target.value })}
          />
        </label>

        {selSlab.type === 'cantilever' && (
          <div className="trial-grid" style={{ marginTop: 8 }}>
            <label>
              Cantilever Span (mm)
              <input
                type="number"
                step={50}
                min={400}
                value={selSlab.cantileverSpanMm || selSlab.lx}
                onChange={(e) => {
                  const sp = Math.max(400, Number(e.target.value));
                  updateSlab({ cantileverSpanMm: sp, lx: sp });
                }}
              />
            </label>
            <label>
              Projection Side
              <button
                className="btn-secondary"
                onClick={() =>
                  updateSlab({
                    cantileverDirection: 'AUTO',
                    cantileverSideSign: selSlab.cantileverSideSign === -1 ? 1 : -1,
                  })
                }
              >
                ⇄ Flip Projection Side
              </button>
            </label>
          </div>
        )}

        <button
          className="btn-secondary"
          style={{ width: '100%', marginTop: 8 }}
          onClick={() => onCopySourceForPainting({ kind: 'slab', id: selSlab.id })}
        >
          🖌 Match This Slab's Properties to Other Slabs
        </button>
      </div>
    );
  }

  // ==========================================================================
  // 3. JOINT / SUPPORT / NODAL LOAD DESCRIBER
  // ==========================================================================
  if (selJoint) {
    const updateJoint = (patch: Partial<typeof selJoint>) => {
      onMutateProject((prev) => ({
        ...prev,
        joints: prev.joints.map((j) => (j.id === selJoint.id ? { ...j, ...patch } : j)),
      }));
    };
    const jLoads = project.jointLoads.filter((jl) => jl.jointId === selJoint.id);

    return (
      <div className="describer-container">
        <div className="inspector-header">
          <div>
            <span className="badge-cat">JOINT & BOUNDARY DESCRIBER</span>
            <h3>{selJoint.label} <small>(ID #{selJoint.id})</small></h3>
          </div>
          <button
            className="hud-btn"
            style={{ color: '#f87171' }}
            onClick={() => {
              onMutateProject((prev) => ({
                ...prev,
                joints: prev.joints.filter((j) => j.id !== selJoint.id),
                members: prev.members.filter((m) => m.originJointId !== selJoint.id && m.terminalJointId !== selJoint.id),
              }));
              onSelectJoint(null);
            }}
          >
            Delete
          </button>
        </div>

        <div className="sec-subhdr">Exact 3D Coordinates (Move / Offset Joint)</div>
        <div className="quick-prop-row">
          <label>
            X (mm)
            <input type="number" step={50} value={selJoint.x} onChange={(e) => updateJoint({ x: Number(e.target.value) })} />
          </label>
          <label>
            Y Elev (mm)
            <input type="number" step={100} value={selJoint.y} onChange={(e) => updateJoint({ y: Number(e.target.value) })} />
          </label>
          <label>
            Z (mm)
            <input type="number" step={50} value={selJoint.z} onChange={(e) => updateJoint({ z: Number(e.target.value) })} />
          </label>
        </div>

        <div className="sec-subhdr">Support Boundary Condition (6-DOF Restraints)</div>
        <div className="preset-chips-row">
          <button
            className="hud-btn"
            onClick={() => updateJoint({ isSupport: true, restraints: [true, true, true, true, true, true] })}
          >
            Fixed Support [RRRRRR]
          </button>
          <button
            className="hud-btn"
            onClick={() => updateJoint({ isSupport: true, restraints: [true, true, true, false, false, false] })}
          >
            Pinned Support [RRRFFF]
          </button>
          <button
            className="hud-btn"
            onClick={() => updateJoint({ isSupport: false, restraints: [false, false, false, false, false, false] })}
          >
            Free Frame Node
          </button>
        </div>

        <div className="dof-release-box" style={{ marginTop: 6 }}>
          <div className="dof-row">
            <span>Restrained [R]:</span>
            {DOF_LABELS.map((lbl, idx) => (
              <label key={lbl}>
                <input
                  type="checkbox"
                  checked={selJoint.isSupport && selJoint.restraints[idx]}
                  onChange={(e) => {
                    const next = [...selJoint.restraints] as DOF6;
                    next[idx] = e.target.checked;
                    updateJoint({ isSupport: next.some(Boolean), restraints: next });
                  }}
                />
                {lbl}
              </label>
            ))}
          </div>
        </div>

        <div className="sec-subhdr">Direct Nodal Point Forces (OHWT / Lift Machine Load)</div>
        <div className="trial-grid">
          <label>
            Load Case
            <select value={nodalInput.caseId} onChange={(e) => setNodalInput({ ...nodalInput, caseId: e.target.value as any })}>
              <option value="DL">Dead Load (DL)</option>
              <option value="LL">Live Load (LL)</option>
            </select>
          </label>
          <label>
            Vertical Fy (kN, -Down)
            <input type="number" value={nodalInput.fy} onChange={(e) => setNodalInput({ ...nodalInput, fy: Number(e.target.value) })} />
          </label>
          <label>
            Lateral Fx (kN)
            <input type="number" value={nodalInput.fx} onChange={(e) => setNodalInput({ ...nodalInput, fx: Number(e.target.value) })} />
          </label>
          <label>
            Lateral Fz (kN)
            <input type="number" value={nodalInput.fz} onChange={(e) => setNodalInput({ ...nodalInput, fz: Number(e.target.value) })} />
          </label>
        </div>
        <button
          className="btn-secondary"
          style={{ width: '100%' }}
          onClick={() =>
            onMutateProject((prev) => ({
              ...prev,
              jointLoads: [
                ...prev.jointLoads,
                {
                  id: Date.now(),
                  jointId: selJoint.id,
                  loadCase: nodalInput.caseId,
                  fx: nodalInput.fx,
                  fy: nodalInput.fy,
                  fz: nodalInput.fz,
                  mx: 0,
                  my: 0,
                  mz: 0,
                  note: nodalInput.note,
                },
              ],
            }), `Added nodal load Fy=${nodalInput.fy} kN at ${selJoint.label}`)
          }
        >
          + Add Nodal Load at {selJoint.label}
        </button>

        {jLoads.length > 0 && (
          <div className="attached-loads-list">
            {jLoads.map((jl) => (
              <div key={jl.id} className="load-chip">
                <span>[{jl.loadCase}] Fx={jl.fx}, Fy={jl.fy}, Fz={jl.fz} kN</span>
                <button onClick={() => onMutateProject((p) => ({ ...p, jointLoads: p.jointLoads.filter((x) => x.id !== jl.id) }))}>✕</button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ==========================================================================
  // 4. DEFAULT PROJECT & BUILDING DESCRIPTION + PRE-DESIGN MODEL READINESS CARD
  // ==========================================================================
  const np = project.namePlate;
  const expReq = getExposureRequirements(np.exposureCondition || 'Moderate');

  return (
    <div className="describer-container">
      <div className="sec-subhdr">Building Description & Site Parameters</div>
      <div className="trial-grid">
        <label style={{ gridColumn: 'span 2' }}>
          Project Name
          <input
            value={np.projectTitle}
            onChange={(e) =>
              onMutateProject((p) => ({ ...p, namePlate: { ...p.namePlate, projectTitle: e.target.value } }))
            }
          />
        </label>
        <label>
          Building Occupancy
          <select
            value={np.occupancyType || 'Residential'}
            onChange={(e) => {
              const occ = e.target.value as BuildingOccupancy;
              const imp = occ === 'Hospital_Institutional' || occ === 'Assembly_Mall' ? 1.5 : occ === 'Commercial_Office' ? 1.2 : 1.0;
              onMutateProject((p) => ({
                ...p,
                namePlate: { ...p.namePlate, occupancyType: occ },
                seismic: { ...p.seismic, importanceFactor: imp },
              }), `Set Occupancy ${occ} (IS 1893 Importance Factor I = ${imp})`);
            }}
          >
            <option value="Residential">Residential Building (I = 1.0)</option>
            <option value="Commercial_Office">Commercial / IT Office (I = 1.2)</option>
            <option value="Assembly_Mall">Public Assembly / School (I = 1.5)</option>
            <option value="Hospital_Institutional">Hospital / Critical Lifeline (I = 1.5)</option>
            <option value="Industrial">Industrial Framing (I = 1.0)</option>
          </select>
        </label>
        <label>
          IS 456 Exposure Condition
          <select
            value={np.exposureCondition || 'Moderate'}
            onChange={(e) =>
              onMutateProject((p) => ({
                ...p,
                namePlate: { ...p.namePlate, exposureCondition: e.target.value as ExposureCondition },
              }))
            }
          >
            <option value="Mild">Mild (Min M20)</option>
            <option value="Moderate">Moderate (Min M25)</option>
            <option value="Severe">Severe / Coastal (Min M30)</option>
            <option value="Very_Severe">Very Severe (Min M35)</option>
            <option value="Extreme">Extreme Tidal (Min M40)</option>
          </select>
        </label>
        <label>
          Soil SBC (kN/m²)
          <input
            type="number"
            step={10}
            value={np.soilSbcKpa}
            onChange={(e) =>
              onMutateProject((p) => ({ ...p, namePlate: { ...p.namePlate, soilSbcKpa: Number(e.target.value) } }))
            }
          />
        </label>
        <label>
          Footing Depth (mm)
          <input
            type="number"
            step={150}
            value={np.foundationDepthMm}
            onChange={(e) =>
              onMutateProject((p) => ({ ...p, namePlate: { ...p.namePlate, foundationDepthMm: Number(e.target.value) } }))
            }
          />
        </label>
      </div>

      <button
        className="btn-secondary"
        style={{ width: '100%', marginBottom: 8 }}
        onClick={() =>
          onMutateProject((prev) => ({
            ...prev,
            members: prev.members.map((m) => ({
              ...m,
              fck: Math.max(m.fck, expReq.minFck),
              cover: m.category === 'beam' ? expReq.beamCoverMm : expReq.colCoverMm,
            })),
            slabs: prev.slabs.map((s) => ({
              ...s,
              fck: Math.max(s.fck, expReq.minFck),
              cover: expReq.slabCoverMm,
            })),
          }), `Enforced IS 456 '${np.exposureCondition || 'Moderate'}' covers & min M${expReq.minFck} on all elements`)
        }
      >
        Enforce IS 456 `{np.exposureCondition || 'Moderate'}` Grade (M{expReq.minFck}) & Covers
      </button>

      {/* PRE-DESIGN MODEL READINESS AUDIT */}
      <div className="sec-subhdr">Pre-Design Model Readiness Checklist ({readiness.readyScorePercent}%)</div>
      <div className="clause-checklist" style={{ marginBottom: 10 }}>
        {readiness.items.map((item, idx) => (
          <div
            key={idx}
            className={`clause-row ${item.severity === 'pass' ? 'ok' : item.severity === 'error' ? 'fail' : 'warn'}`}
          >
            <span>
              {item.severity === 'pass' ? '✓' : item.severity === 'error' ? '✗' : '⚠'}{' '}
              <strong>{item.category}:</strong> {item.message}
            </span>
          </div>
        ))}
      </div>

      <div className="trial-actions">
        <button
          className="btn-secondary"
          onClick={() =>
            onMutateProject((prev) => {
              const usedJ = new Set<number>();
              prev.members.forEach((m) => { usedJ.add(m.originJointId); usedJ.add(m.terminalJointId); });
              const cleaned = {
                ...prev,
                joints: prev.joints.filter((j) => usedJ.has(j.id) || j.isSupport),
              };
              return renumberAllElementsSequentially(cleaned);
            }, 'Purged orphan joints & sequentially renumbered B1..Bn, C1..Cn, S1..Sn')
          }
        >
          Clean & Renumber All
        </button>
      </div>

      <button
        className="btn-accent"
        style={{ width: '100%', padding: '9px 12px', fontSize: 12.5 }}
        disabled={!readiness.isReadyForAnalysis}
        onClick={onProceedToAnalysisAndDesign}
      >
        ▶ Model Ready — Run 3D FEM & Proceed to RCC Design
      </button>
    </div>
  );
};
