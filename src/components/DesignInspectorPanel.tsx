import React, { useEffect, useState } from 'react';
import {
  AnalysisResults,
  BeamManualOverride,
  ColumnManualOverride,
  FootingManualOverride,
  FoundationTypeChoice,
  MemberStationForce,
  StructuralProject,
} from '../types/structural';
import { BuildingDesignBundle } from '../engine/foundations';
import { designSingleBeam, designSingleColumn, PMCurvePoint } from '../engine/rccDesign';

interface DesignInspectorPanelProps {
  project: StructuralProject;
  analysis: AnalysisResults | null;
  designs: BuildingDesignBundle | null;
  activeCaseId: string;
  selectedMemberId: number | null;
  selectedJointId: number | null;
  onSaveBeamOverride: (memberId: number, ov: BeamManualOverride | null) => void;
  onSaveColumnOverride: (memberId: number, ov: ColumnManualOverride | null) => void;
  onSaveFootingConfig: (
    jointId: number,
    ftgType: FoundationTypeChoice,
    ov: FootingManualOverride | null
  ) => void;
  onUpdateMemberProps: (memberId: number, patch: { b?: number; D?: number; alphaDeg?: number; fck?: number; fy?: number }) => void;
  onCopyMemberForMatch?: (memberId: number) => void;
}

const MiniForceChartSvg: React.FC<{
  title: string;
  unit: string;
  color: string;
  stations: MemberStationForce[];
  extractor: (s: MemberStationForce) => number;
}> = ({ title, unit, color, stations, extractor }) => {
  const w = 310;
  const h = 92;
  const padX = 28;
  const padY = 18;
  const vals = stations.map(extractor);
  const maxAbs = Math.max(...vals.map((v) => Math.abs(v)), 0.01);
  const midY = h / 2;
  const scaleY = (h / 2 - padY) / maxAbs;

  const pts = stations
    .map((s, idx) => {
      const x = padX + s.xRatio * (w - 2 * padX);
      const y = midY - vals[idx] * scaleY;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const polyArea = `${padX},${midY} ${pts} ${w - padX},${midY}`;
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);

  return (
    <div className="mini-chart-box">
      <div className="mini-chart-hdr">
        <span>{title}</span>
        <span style={{ color }}>
          Max: {maxVal.toFixed(2)} / Min: {minVal.toFixed(2)} {unit}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="mini-chart-svg">
        <line x1={padX} y1={midY} x2={w - padX} y2={midY} stroke="#475569" strokeWidth="1" />
        <polygon points={polyArea} fill={color} fillOpacity={0.22} />
        <polyline points={pts} fill="none" stroke={color} strokeWidth="2" />
      </svg>
    </div>
  );
};

const PMInteractionChartSvg: React.FC<{
  title: string;
  curve: PMCurvePoint[];
  demandP: number;
  demandM: number;
}> = ({ title, curve, demandP, demandM }) => {
  const w = 165;
  const h = 155;
  const pad = 22;
  const maxP = Math.max(...curve.map((c) => c.P), demandP, 100) * 1.08;
  const minP = Math.min(...curve.map((c) => c.P), 0, demandP) * 1.08;
  const maxM = Math.max(...curve.map((c) => c.M), demandM, 10) * 1.15;

  const mapX = (m: number) => pad + (Math.max(m, 0) / maxM) * (w - 2 * pad);
  const mapY = (p: number) => h - pad - ((p - minP) / Math.max(maxP - minP, 1)) * (h - 2 * pad);

  const pts = curve.map((c) => `${mapX(c.M).toFixed(1)},${mapY(c.P).toFixed(1)}`).join(' ');
  const zeroY = mapY(0);

  return (
    <div className="pm-chart-card">
      <div className="pm-chart-title">{title}</div>
      <svg viewBox={`0 0 ${w} ${h}`} className="pm-chart-svg">
        <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#64748b" strokeWidth="1" />
        <line x1={pad} y1={zeroY} x2={w - pad} y2={zeroY} stroke="#64748b" strokeWidth="1" strokeDasharray="3 2" />
        <polyline points={pts} fill="rgba(16, 185, 129, 0.16)" stroke="#10b981" strokeWidth="2" />
        <circle cx={mapX(demandM)} cy={mapY(demandP)} r="4.5" fill="#f43f5e" stroke="#fff" strokeWidth="1.2" />
        <text x={w - pad} y={zeroY - 3} textAnchor="end" fill="#94a3b8" fontSize="8">
          M ({Math.round(maxM)})
        </text>
        <text x={pad + 3} y={pad + 7} fill="#94a3b8" fontSize="8">
          P ({Math.round(maxP)})
        </text>
      </svg>
    </div>
  );
};

export const DesignInspectorPanel: React.FC<DesignInspectorPanelProps> = ({
  project,
  analysis,
  designs,
  activeCaseId,
  selectedMemberId,
  selectedJointId,
  onSaveBeamOverride,
  onSaveColumnOverride,
  onSaveFootingConfig,
  onUpdateMemberProps,
  onCopyMemberForMatch,
}) => {
  const [unsafeToast, setUnsafeToast] = useState<string | null>(null);

  const selMember = project.members.find((m) => m.id === selectedMemberId) || null;
  const selJoint = project.joints.find((j) => j.id === selectedJointId) || null;

  const beamDesign = selMember ? designs?.beams.find((b) => b.memberId === selMember.id) : undefined;
  const colDesign = selMember ? designs?.columns.find((c) => c.memberId === selMember.id) : undefined;
  const wallDesign = selMember ? designs?.shearWalls.find((w) => w.memberId === selMember.id) : undefined;
  const ftgDesign = selJoint ? designs?.footings.find((f) => f.supportJointId === selJoint.id) : undefined;

  // Local editable trial states for live safe/unsafe checking before Save!
  const [beamTrial, setBeamTrial] = useState<BeamManualOverride | null>(null);
  const [colTrial, setColTrial] = useState<ColumnManualOverride | null>(null);

  useEffect(() => {
    setUnsafeToast(null);
    if (beamDesign) {
      setBeamTrial({
        b: beamDesign.b,
        D: beamDesign.D,
        fck: beamDesign.fck,
        fy: beamDesign.fy,
        topLeftDia: beamDesign.left.topDia,
        topLeftCount: beamDesign.left.topCount,
        botLeftDia: beamDesign.left.botDia,
        botLeftCount: beamDesign.left.botCount,
        topMidDia: beamDesign.mid.topDia,
        topMidCount: beamDesign.mid.topCount,
        botMidDia: beamDesign.mid.botDia,
        botMidCount: beamDesign.mid.botCount,
        topRightDia: beamDesign.right.topDia,
        topRightCount: beamDesign.right.topCount,
        botRightDia: beamDesign.right.botDia,
        botRightCount: beamDesign.right.botCount,
        stirrupDia: beamDesign.stirrupDia,
        stirrupLegs: beamDesign.stirrupLegs,
        stirrupSpacingZoneMm: beamDesign.stirrupSpacingZoneMm,
        stirrupSpacingMidMm: beamDesign.stirrupSpacingMidMm,
      });
    } else {
      setBeamTrial(null);
    }

    if (colDesign) {
      setColTrial({
        b: colDesign.b,
        D: colDesign.D,
        fck: colDesign.fck,
        fy: colDesign.fy,
        barDia: colDesign.barDia,
        barCount: colDesign.barCount,
        tieDia: colDesign.tieDia,
        tieSpacingMm: colDesign.confiningSpacingSoMm,
      });
    } else {
      setColTrial(null);
    }
  }, [
    selectedMemberId,
    beamDesign?.memberId,
    beamDesign?.b,
    beamDesign?.D,
    beamDesign?.fck,
    beamDesign?.fy,
    beamDesign?.left.topDia,
    beamDesign?.left.topCount,
    beamDesign?.mid.botDia,
    beamDesign?.mid.botCount,
    beamDesign?.stirrupSpacingZoneMm,
    colDesign?.memberId,
    colDesign?.b,
    colDesign?.D,
    colDesign?.fck,
    colDesign?.fy,
    colDesign?.barDia,
    colDesign?.barCount,
    colDesign?.confiningSpacingSoMm,
  ]);

  // Evaluate live trial beam or column right in the inspector!
  const liveBeamEval =
    selMember && selMember.category === 'beam' && analysis && beamTrial
      ? designSingleBeam(selMember, project, analysis, beamTrial)
      : beamDesign;

  const beamMapForCol = new Map((designs?.beams || []).map((b) => [b.memberId, b]));
  const liveColEval =
    selMember &&
    (selMember.category === 'column' || selMember.category === 'circular_column') &&
    analysis &&
    colTrial
      ? designSingleColumn(selMember, project, analysis, beamMapForCol, colTrial)
      : colDesign;

  const memberCaseForces =
    selMember && analysis ? analysis.memberForcesByCase[activeCaseId]?.[selMember.id] : undefined;

  if (!selMember && !selJoint) {
    return (
      <aside className="inspector-panel">
        <div className="inspector-empty">
          <h3>Element Design & Force Inspector</h3>
          <p>
            Click any <strong>Beam</strong>, <strong>Column</strong>, <strong>Shear Wall</strong>, or{' '}
            <strong>Footing / Support Joint</strong> in the 3D Viewport or 2D CAD Key Plan to inspect:
          </p>
          <ul>
            <li>21-Station BMD, SFD, Axial, Torsion & Deflection curves</li>
            <li>IS 456:2000 & IS 13920:2016 Ductile Cross-Sections</li>
            <li>Live Biaxial P-Mz & P-My Interaction Curves</li>
            <li>Interactive Rebar Editor with Unsafe-Design Save Guard</li>
          </ul>
        </div>
      </aside>
    );
  }

  return (
    <aside className="inspector-panel">
      {unsafeToast && <div className="unsafe-lock-banner">{unsafeToast}</div>}

      {/* ================= MEMBER INSPECTOR ================= */}
      {selMember && (
        <>
          <div className="inspector-header">
            <div>
              <span className="badge-cat">{selMember.category.replace('_', ' ').toUpperCase()}</span>
              <h3>
                {selMember.label} <small>(ID #{selMember.id})</small>
              </h3>
            </div>
            {(liveBeamEval || liveColEval || wallDesign) && (
              <span
                className={`status-pill ${
                  (liveBeamEval?.isSafe ?? liveColEval?.isSafe ?? wallDesign?.isSafe) ? 'safe' : 'unsafe'
                }`}
              >
                {(liveBeamEval?.isSafe ?? liveColEval?.isSafe ?? wallDesign?.isSafe) ? 'IS CODE SAFE' : 'UNSAFE'}
              </span>
            )}
          </div>

          {/* Quick Member Orientation / Dimension Bar */}
          {onCopyMemberForMatch && (
            <button
              className="btn-secondary"
              style={{ width: '100%', marginBottom: 6 }}
              onClick={() => onCopyMemberForMatch(selMember.id)}
            >
              🖌 Match This {selMember.label} Design & Props to Other Members
            </button>
          )}
          <div className="quick-prop-row">
            <label>
              b (mm)
              <input
                type="number"
                step={25}
                value={selMember.b}
                onChange={(e) => onUpdateMemberProps(selMember.id, { b: Math.max(150, Number(e.target.value)) })}
              />
            </label>
            <label>
              D (mm)
              <input
                type="number"
                step={25}
                value={selMember.D}
                onChange={(e) => onUpdateMemberProps(selMember.id, { D: Math.max(150, Number(e.target.value)) })}
              />
            </label>
            {selMember.category !== 'beam' && (
              <label>
                Orient α°
                <select
                  value={selMember.alphaDeg}
                  onChange={(e) => onUpdateMemberProps(selMember.id, { alphaDeg: Number(e.target.value) })}
                >
                  <option value={0}>0° (X-Major)</option>
                  <option value={90}>90° (Z-Major)</option>
                </select>
              </label>
            )}
          </div>

          {/* 21-Station Force & Deflection Diagrams */}
          {memberCaseForces && (
            <div className="diagrams-stack">
              <div className="sec-subhdr">Internal Diagrams — Case: {activeCaseId}</div>
              <MiniForceChartSvg
                title="Bending Moment Mz"
                unit="kNm"
                color="#f97316"
                stations={memberCaseForces.stations}
                extractor={(s) => s.Mz}
              />
              <MiniForceChartSvg
                title="Shear Force Vy"
                unit="kN"
                color="#38bdf8"
                stations={memberCaseForces.stations}
                extractor={(s) => s.Vy}
              />
              {selMember.category !== 'beam' ? (
                <MiniForceChartSvg
                  title="Axial Force N (+Comp)"
                  unit="kN"
                  color="#a855f7"
                  stations={memberCaseForces.stations}
                  extractor={(s) => s.N}
                />
              ) : (
                <MiniForceChartSvg
                  title="Torsion Tx & Deflection"
                  unit="mm"
                  color="#22c55e"
                  stations={memberCaseForces.stations}
                  extractor={(s) => s.dyMm}
                />
              )}
            </div>
          )}

          {/* --------- BEAM RCC DESIGN & SVG CROSS SECTIONS --------- */}
          {liveBeamEval && beamTrial && (
            <div className="design-detail-card">
              <div className="sec-subhdr">RCC Ductile Beam Design (IS 456 & IS 13920)</div>

              {/* 3 Cross-Section SVGs: Left, Mid, Right */}
              <div className="beam-sec-trio">
                {(
                  [
                    { title: 'LEFT (ORIGIN)', sec: liveBeamEval.left },
                    { title: 'MIDSPAN', sec: liveBeamEval.mid },
                    { title: 'RIGHT (TERM)', sec: liveBeamEval.right },
                  ] as const
                ).map(({ title, sec }) => (
                  <div key={title} className="beam-sec-card">
                    <div className="beam-sec-lbl">{title}</div>
                    <svg viewBox="0 0 100 130" className="beam-sec-svg">
                      <rect x="15" y="10" width="70" height="105" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
                      <rect x="23" y="18" width="54" height="89" rx="4" fill="none" stroke="#38bdf8" strokeWidth="1.6" />
                      {/* 135-deg seismic hook ticks */}
                      <line x1="23" y1="18" x2="31" y2="26" stroke="#38bdf8" strokeWidth="1.6" />
                      <line x1="25" y1="18" x2="33" y2="26" stroke="#38bdf8" strokeWidth="1.6" />
                      {/* Top bars */}
                      {Array.from({ length: Math.min(sec.topCount, 6) }).map((_, i, arr) => {
                        const cx = arr.length === 1 ? 50 : 28 + (i * 44) / (arr.length - 1);
                        return <circle key={`t_${i}`} cx={cx} cy={24} r="3.6" fill="#f97316" />;
                      })}
                      {/* Bottom bars */}
                      {Array.from({ length: Math.min(sec.botCount, 6) }).map((_, i, arr) => {
                        const cx = arr.length === 1 ? 50 : 28 + (i * 44) / (arr.length - 1);
                        return <circle key={`b_${i}`} cx={cx} cy={101} r="3.6" fill="#22c55e" />;
                      })}
                    </svg>
                    <div className="beam-sec-caption">
                      <div>Top: {sec.topCount}-T{sec.topDia}</div>
                      <div>Bot: {sec.botCount}-T{sec.botDia}</div>
                      <div style={{ color: sec.isSafe ? '#4ade80' : '#f87171' }}>UR: {sec.utilizationRatio.toFixed(2)}</div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Interactive Trial Controls */}
              <div className="trial-grid">
                <label>
                  Left Top Bars
                  <div className="pair-in">
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={beamTrial.topLeftCount}
                      onChange={(e) => setBeamTrial({ ...beamTrial, topLeftCount: Number(e.target.value) })}
                    />
                    <select
                      value={beamTrial.topLeftDia}
                      onChange={(e) => setBeamTrial({ ...beamTrial, topLeftDia: Number(e.target.value) })}
                    >
                      {[10, 12, 16, 20, 25].map((d) => <option key={d} value={d}>T{d}</option>)}
                    </select>
                  </div>
                </label>
                <label>
                  Mid Bot Bars
                  <div className="pair-in">
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={beamTrial.botMidCount}
                      onChange={(e) => setBeamTrial({ ...beamTrial, botMidCount: Number(e.target.value) })}
                    />
                    <select
                      value={beamTrial.botMidDia}
                      onChange={(e) => setBeamTrial({ ...beamTrial, botMidDia: Number(e.target.value) })}
                    >
                      {[10, 12, 16, 20, 25].map((d) => <option key={d} value={d}>T{d}</option>)}
                    </select>
                  </div>
                </label>
                <label>
                  Right Top Bars
                  <div className="pair-in">
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={beamTrial.topRightCount}
                      onChange={(e) => setBeamTrial({ ...beamTrial, topRightCount: Number(e.target.value) })}
                    />
                    <select
                      value={beamTrial.topRightDia}
                      onChange={(e) => setBeamTrial({ ...beamTrial, topRightDia: Number(e.target.value) })}
                    >
                      {[10, 12, 16, 20, 25].map((d) => <option key={d} value={d}>T{d}</option>)}
                    </select>
                  </div>
                </label>
                <label>
                  2d Hinge Hoops (mm)
                  <input
                    type="number"
                    step={5}
                    min={65}
                    max={250}
                    value={beamTrial.stirrupSpacingZoneMm}
                    onChange={(e) => setBeamTrial({ ...beamTrial, stirrupSpacingZoneMm: Number(e.target.value) })}
                  />
                </label>
              </div>

              <div className="trial-actions">
                <button
                  className="btn-primary"
                  onClick={() => {
                    if (!liveBeamEval.isSafe) {
                      const failed = liveBeamEval.checks.find((c) => !c.passed);
                      setUnsafeToast(
                        `UNSAFE DESIGN BLOCKED (${failed?.clause}): ${failed?.description}. OpenRCC Studio prevents saving code-noncompliant RC designs!`
                      );
                      return;
                    }
                    setUnsafeToast(null);
                    onSaveBeamOverride(selMember.id, beamTrial);
                  }}
                >
                  Save Beam Schedule
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    setUnsafeToast(null);
                    onSaveBeamOverride(selMember.id, null);
                  }}
                >
                  Auto-Optimize Safe
                </button>
              </div>

              <div className="clause-checklist">
                {liveBeamEval.checks.map((chk, i) => (
                  <div key={i} className={`clause-row ${chk.passed ? 'ok' : 'fail'}`}>
                    <span>{chk.passed ? '✓' : '✗'} <strong>{chk.clause}</strong>: {chk.description}</span>
                    <code>{chk.valueStr}</code>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* --------- COLUMN RCC DESIGN & P-M INTERACTION DIAGRAMS --------- */}
          {liveColEval && colTrial && (
            <div className="design-detail-card">
              <div className="sec-subhdr">Biaxial Column Design & M-P Diagrams (IS 456 / 13920)</div>

              <div className="col-visual-row">
                {/* Column Cross Section SVG */}
                <svg viewBox="0 0 120 120" className="col-sec-svg">
                  {liveColEval.isCircular ? (
                    <>
                      <circle cx="60" cy="60" r="48" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
                      <circle cx="60" cy="60" r="38" fill="none" stroke="#38bdf8" strokeWidth="1.5" />
                      {Array.from({ length: liveColEval.barCount }).map((_, idx) => {
                        const ang = (2 * Math.PI * idx) / liveColEval.barCount;
                        return (
                          <circle
                            key={idx}
                            cx={60 + 34 * Math.cos(ang)}
                            cy={60 + 34 * Math.sin(ang)}
                            r="3.8"
                            fill="#10b981"
                          />
                        );
                      })}
                    </>
                  ) : (
                    <>
                      <rect x="18" y="12" width="84" height="96" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
                      <rect x="27" y="21" width="66" height="78" rx="4" fill="none" stroke="#38bdf8" strokeWidth="1.5" />
                      {Array.from({ length: liveColEval.barCount }).map((_, idx) => {
                        // Distribute around perimeter
                        const t = idx / liveColEval.barCount;
                        let cx = 31, cy = 25;
                        if (t < 0.25) { cx = 31 + (t / 0.25) * 58; cy = 25; }
                        else if (t < 0.5) { cx = 89; cy = 25 + ((t - 0.25) / 0.25) * 70; }
                        else if (t < 0.75) { cx = 89 - ((t - 0.5) / 0.25) * 58; cy = 95; }
                        else { cx = 31; cy = 95 - ((t - 0.75) / 0.25) * 70; }
                        return <circle key={idx} cx={cx} cy={cy} r="3.8" fill="#10b981" />;
                      })}
                    </>
                  )}
                </svg>

                <div className="col-stats-mini">
                  <div><strong>Pu:</strong> {liveColEval.puDesignKn.toFixed(1)} kN</div>
                  <div><strong>Muz:</strong> {liveColEval.muzDesignKnM.toFixed(1)} kNm</div>
                  <div><strong>Muy:</strong> {liveColEval.muyDesignKnM.toFixed(1)} kNm</div>
                  <div><strong>Steel:</strong> {liveColEval.ptPercent.toFixed(2)}%</div>
                  <div><strong>Bresler:</strong> {liveColEval.breslerUtilization.toFixed(3)}</div>
                </div>
              </div>

              <div className="pm-dual-grid">
                <PMInteractionChartSvg
                  title="Major Axis (P - Mz)"
                  curve={liveColEval.curveMz}
                  demandP={liveColEval.puDesignKn}
                  demandM={liveColEval.muzDesignKnM}
                />
                <PMInteractionChartSvg
                  title="Minor Axis (P - My)"
                  curve={liveColEval.curveMy}
                  demandP={liveColEval.puDesignKn}
                  demandM={liveColEval.muyDesignKnM}
                />
              </div>

              <div className="trial-grid">
                <label>
                  Bar Count
                  <input
                    type="number"
                    step={2}
                    min={4}
                    max={24}
                    value={colTrial.barCount}
                    onChange={(e) => setColTrial({ ...colTrial, barCount: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Bar Dia
                  <select
                    value={colTrial.barDia}
                    onChange={(e) => setColTrial({ ...colTrial, barDia: Number(e.target.value) })}
                  >
                    {[12, 16, 20, 25, 28, 32].map((d) => <option key={d} value={d}>T{d}</option>)}
                  </select>
                </label>
                <label>
                  Confining Hoop so (mm)
                  <input
                    type="number"
                    step={5}
                    min={65}
                    max={300}
                    value={colTrial.tieSpacingMm}
                    onChange={(e) => setColTrial({ ...colTrial, tieSpacingMm: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Concrete fck
                  <select
                    value={colTrial.fck}
                    onChange={(e) => setColTrial({ ...colTrial, fck: Number(e.target.value) })}
                  >
                    {[20, 25, 30, 35, 40, 45].map((g) => <option key={g} value={g}>M{g}</option>)}
                  </select>
                </label>
              </div>

              <div className="trial-actions">
                <button
                  className="btn-primary"
                  onClick={() => {
                    if (!liveColEval.isSafe) {
                      const failed = liveColEval.checks.find((c) => !c.passed);
                      setUnsafeToast(
                        `UNSAFE COLUMN BLOCKED (${failed?.clause}): ${failed?.description}. Increase steel or column size!`
                      );
                      return;
                    }
                    setUnsafeToast(null);
                    onSaveColumnOverride(selMember.id, colTrial);
                  }}
                >
                  Save Column Schedule
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    setUnsafeToast(null);
                    onSaveColumnOverride(selMember.id, null);
                  }}
                >
                  Auto-Optimize Safe
                </button>
              </div>

              <div className="clause-checklist">
                {liveColEval.checks.map((chk, i) => (
                  <div key={i} className={`clause-row ${chk.passed ? 'ok' : 'fail'}`}>
                    <span>{chk.passed ? '✓' : '✗'} <strong>{chk.clause}</strong>: {chk.description}</span>
                    <code>{chk.valueStr}</code>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* --------- DUCTILE SHEAR WALL DESIGN --------- */}
          {wallDesign && (
            <div className="design-detail-card">
              <div className="sec-subhdr">Ductile Shear Wall (IS 13920:2016 Cl. 10)</div>
              <PMInteractionChartSvg
                title="Shear Wall In-Plane P-M Curve"
                curve={wallDesign.curvePM}
                demandP={wallDesign.puKn}
                demandM={wallDesign.muKnM}
              />
              <div className="clause-checklist">
                {wallDesign.checks.map((chk, i) => (
                  <div key={i} className={`clause-row ${chk.passed ? 'ok' : 'fail'}`}>
                    <span>{chk.passed ? '✓' : '✗'} <strong>{chk.clause}</strong>: {chk.description}</span>
                    <code>{chk.valueStr}</code>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* ================= SUPPORT / FOOTING INSPECTOR ================= */}
      {!selMember && selJoint && (
        <div className="design-detail-card">
          <div className="inspector-header">
            <div>
              <span className="badge-cat">{selJoint.isSupport ? 'FOUNDATION / SUPPORT' : 'SPACE FRAME JOINT'}</span>
              <h3>
                {selJoint.label} ({selJoint.x}, {selJoint.y}, {selJoint.z} mm)
              </h3>
            </div>
            {ftgDesign && (
              <span className={`status-pill ${ftgDesign.isSafe ? 'safe' : 'unsafe'}`}>
                {ftgDesign.isSafe ? 'SAFE' : 'UNSAFE'}
              </span>
            )}
          </div>

          {selJoint.isSupport && (
            <>
              <label className="full-lbl">
                Foundation System for Support {selJoint.label}:
                <select
                  value={project.foundationAssignments[selJoint.id] || 'isolated_sloped'}
                  onChange={(e) =>
                    onSaveFootingConfig(selJoint.id, e.target.value as FoundationTypeChoice, null)
                  }
                >
                  <option value="isolated_sloped">Isolated Sloped Footing (Indian Site Standard)</option>
                  <option value="isolated_pad">Isolated Flat Step/Pad Footing</option>
                  <option value="pile_cap">Deep Pile Cap Group (IS 2911)</option>
                  <option value="raft">Include in Full Building Raft / Mat Foundation</option>
                </select>
              </label>

              {ftgDesign && (
                <>
                  {/* SVG Sloped / Pad / Pile Cap Section Sketch */}
                  <svg viewBox="0 0 260 135" className="ftg-sec-svg">
                    {/* Soil hatch line */}
                    <line x1="15" y1="112" x2="245" y2="112" stroke="#a16207" strokeWidth="2" />
                    {/* Footing body */}
                    {ftgDesign.type === 'isolated_sloped' ? (
                      <polygon
                        points="35,110 225,110 225,92 152,66 108,66 35,92"
                        fill="#1e293b"
                        stroke="#818cf8"
                        strokeWidth="2"
                      />
                    ) : (
                      <rect x="35" y="72" width="190" height="38" fill="#1e293b" stroke="#818cf8" strokeWidth="2" />
                    )}
                    {/* Column starter shaft */}
                    <rect x="110" y="15" width="40" height="55" fill="#1e293b" stroke="#34d399" strokeWidth="2" />
                    {/* Bottom rebar mat */}
                    <line x1="42" y1="104" x2="218" y2="104" stroke="#22c55e" strokeWidth="2.2" />
                    <text x="130" y="127" textAnchor="middle" fill="#cbd5e1" fontSize="10">
                      {ftgDesign.label}: {ftgDesign.widthWMm} x {ftgDesign.lengthLMm} mm (T={ftgDesign.depthMaxTMm}/{ftgDesign.depthEdgeMm})
                    </text>
                  </svg>

                  <div className="col-stats-mini">
                    <div><strong>Service Load P:</strong> {ftgDesign.pServiceKn.toFixed(1)} kN</div>
                    <div><strong>Factored Pu:</strong> {ftgDesign.puFactoredKn.toFixed(1)} kN</div>
                    <div><strong>Soil p_max:</strong> {ftgDesign.pMaxSoilKpa.toFixed(1)} / {ftgDesign.sbcKpa} kPa</div>
                    <div><strong>Dowels:</strong> {ftgDesign.dowelBarsText}</div>
                  </div>

                  <div className="clause-checklist">
                    {ftgDesign.checks.map((chk, i) => (
                      <div key={i} className={`clause-row ${chk.passed ? 'ok' : 'fail'}`}>
                        <span>{chk.passed ? '✓' : '✗'} <strong>{chk.clause}</strong>: {chk.description}</span>
                        <code>{chk.valueStr}</code>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
};
