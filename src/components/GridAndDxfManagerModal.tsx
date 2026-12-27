import React, { useState } from 'react';
import {
  CustomGridSystem,
  DxfUnderlayData,
  StructuralProject,
} from '../types/structural';
import {
  createBlankScratchProject,
  ensureGridSystem,
  extractDxfLayersAndUnderlay,
} from '../engine/cadOperations';
import { DxfImportOptions, parseDxfCenterlineToProject } from '../engine/dxfCad';

// ============================================================================
// 1. CUSTOM GRIDLINE & STOREY LEVEL MANAGER MODAL (BUILD FROM SCRATCH!)
// ============================================================================

export const GridAndStoreyManagerModal: React.FC<{
  project: StructuralProject;
  onClose: () => void;
  onApplyGrids: (nextGrid: CustomGridSystem, wipeToBlank: boolean) => void;
}> = ({ project, onClose, onApplyGrids }) => {
  const current = ensureGridSystem(project);
  const [xCoordsStr, setXCoordsStr] = useState(current.xGrids.map((g) => g.coordMm).join(', '));
  const [zCoordsStr, setZCoordsStr] = useState(current.zGrids.map((g) => g.coordMm).join(', '));
  const [storeysList, setStoreysList] = useState(current.storeys);
  const [newFloorH, setNewFloorH] = useState(3150);

  const buildGridSystem = (): CustomGridSystem => {
    const xs = Array.from(
      new Set(
        xCoordsStr
          .split(',')
          .map((s) => parseInt(s.trim(), 10))
          .filter((n) => !Number.isNaN(n))
      )
    ).sort((a, b) => a - b);

    const zs = Array.from(
      new Set(
        zCoordsStr
          .split(',')
          .map((s) => parseInt(s.trim(), 10))
          .filter((n) => !Number.isNaN(n))
      )
    ).sort((a, b) => a - b);

    const sortedStoreys = [...storeysList].sort((a, b) => a.levelY - b.levelY);

    return {
      xGrids: (xs.length ? xs : [0, 4000]).map((c, i) => ({
        id: `gx_${i}`,
        label: String(i + 1),
        coordMm: c,
      })),
      zGrids: (zs.length ? zs : [0, 4000]).map((c, i) => ({
        id: `gz_${i}`,
        label: String.fromCharCode(65 + (i % 26)),
        coordMm: c,
      })),
      storeys: sortedStoreys,
    };
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box">
        <div className="modal-hdr">
          <h2>Custom Structural Gridlines & Storey Schedule Manager</h2>
          <button className="btn-close" onClick={onClose}>✕</button>
        </div>
        <p className="modal-desc">
          Define your exact architectural centerline X-grids (<code>1, 2, 3...</code>), Z-grids (<code>A, B, C...</code>), and Storey Elevations. Your mouse snaps magnetically to every grid intersection on the 2D CAD Canvas so you can draw any irregular plan from scratch!
        </p>

        <div className="modal-grid">
          <label className="span-2">
            X-Grid Coordinates in mm (comma-separated cumulative coordinates, e.g., 0, 3650, 7900, 11500)
            <input value={xCoordsStr} onChange={(e) => setXCoordsStr(e.target.value)} />
          </label>
          <label className="span-2">
            Z-Grid Coordinates in mm (comma-separated cumulative coordinates, e.g., 0, 4100, 8300)
            <input value={zCoordsStr} onChange={(e) => setZCoordsStr(e.target.value)} />
          </label>
        </div>

        <div className="sec-subhdr" style={{ marginTop: 14 }}>Building Floor / Storey Schedule</div>
        <table className="eng-table" style={{ marginBottom: 10 }}>
          <thead>
            <tr>
              <th>Storey / Floor Name</th>
              <th>Elevation Y (mm)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {storeysList.map((st, idx) => (
              <tr key={idx}>
                <td>
                  <input
                    value={st.name}
                    onChange={(e) => {
                      const next = [...storeysList];
                      next[idx] = { ...st, name: e.target.value };
                      setStoreysList(next);
                    }}
                    style={{ background: '#1e293b', color: '#fff', border: '1px solid #334155', padding: '3px 6px', width: '100%' }}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    step={150}
                    value={st.levelY}
                    disabled={st.levelY === 0}
                    onChange={(e) => {
                      const next = [...storeysList];
                      next[idx] = { ...st, levelY: Number(e.target.value) };
                      setStoreysList(next);
                    }}
                    style={{ background: '#1e293b', color: '#fff', border: '1px solid #334155', padding: '3px 6px', width: 120 }}
                  />
                </td>
                <td>
                  {st.levelY !== 0 && (
                    <button
                      className="hud-btn"
                      onClick={() => setStoreysList(storeysList.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="inline-form">
          <span>Add Storey Above Top (+mm):</span>
          <input type="number" step={150} value={newFloorH} onChange={(e) => setNewFloorH(Number(e.target.value))} style={{ width: 95 }} />
          <button
            className="hud-btn"
            onClick={() => {
              const topY = Math.max(0, ...storeysList.map((s) => s.levelY));
              const ny = topY + Math.max(1200, newFloorH);
              setStoreysList([
                ...storeysList,
                { levelY: ny, name: `Floor +${ny} mm`, defaultSlabThicknessMm: 135, defaultLiveLoadKpa: 2.5 },
              ]);
            }}
          >
            + Add Upper Floor Level
          </button>
        </div>

        <div className="modal-ftr">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button
            className="btn-secondary"
            style={{ borderColor: '#f59e0b', color: '#fde68a' }}
            onClick={() => {
              onApplyGrids(buildGridSystem(), true);
              onClose();
            }}
          >
            Start Fresh Blank Model with These Grids
          </button>
          <button
            className="btn-primary"
            style={{ flex: 'none' }}
            onClick={() => {
              onApplyGrids(buildGridSystem(), false);
              onClose();
            }}
          >
            Update Grids & Keep Existing Members
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. SMART MULTI-LAYER .DXF INSPECTOR + GHOST UNDERLAY TRACER MODAL
// ============================================================================

export const SmartDxfStudioModal: React.FC<{
  existingUnderlay: DxfUnderlayData | null | undefined;
  onClose: () => void;
  onSetGhostUnderlay: (underlay: DxfUnderlayData | null, startBlankForTracing: boolean) => void;
  onAutoConvertProject: (proj: StructuralProject) => void;
}> = ({ existingUnderlay, onClose, onSetGhostUnderlay, onAutoConvertProject }) => {
  const [rawText, setRawText] = useState<string>('');
  const [parsedUnderlay, setParsedUnderlay] = useState<DxfUnderlayData | null>(existingUnderlay || null);
  const [selectedLayerForAuto, setSelectedLayerForAuto] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [convOpts, setConvOpts] = useState<DxfImportOptions>({
    projectName: 'DXF Structural Building',
    numberOfStoreys: 3,
    plinthHeightMm: 1500,
    storeyHeightMm: 3000,
    beamB: 230,
    beamD: 450,
    colB: 300,
    colD: 450,
    slabThicknessMm: 130,
    fck: 25,
    fy: 500,
    wallBrickLoadKnPerM: 9.0,
    targetLayerFilter: '',
  });

  const inspectDxfContent = (txt: string, fname: string) => {
    try {
      setErrorMsg(null);
      setRawText(txt);
      const u = extractDxfLayersAndUnderlay(txt, fname);
      setParsedUnderlay(u);
      const structLayer = u.layers.find((l) =>
        /^(s_centerline|s_beams|struct|centerline|framing)$/i.test(l.name)
      );
      setSelectedLayerForAuto(structLayer ? structLayer.name : '');
      setConvOpts((prev) => ({ ...prev, projectName: fname.replace(/\.dxf$/i, '') }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const loadBundledSampleDxf = async () => {
    try {
      const res = await fetch('./samples/openrcc_commercial_hub.dxf');
      if (!res.ok) throw new Error('Could not load bundled openrcc_commercial_hub.dxf');
      const txt = await res.text();
      inspectDxfContent(txt, 'openrcc_commercial_hub.dxf');
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box" style={{ width: 'min(820px, 95vw)' }}>
        <div className="modal-hdr">
          <h2>Smart Architectural .DXF Studio — Ghost Underlay Trace OR Auto-Convert</h2>
          <button className="btn-close" onClick={onClose}>✕</button>
        </div>

        <p className="modal-desc">
          Upload any AutoCAD <code>.DXF</code> floor plan to inspect its layers. You can either place it as a <strong>Snappable Ghost Underlay</strong> on the 2D CAD Canvas (so you can manually place columns, draw beams & describe every bay over the architect's plan), OR <strong>Auto-Convert</strong> centerline layers into a 3D multi-storey building!
        </p>

        {errorMsg && <div className="unsafe-lock-banner">{errorMsg}</div>}

        <div className="inline-form" style={{ marginBottom: 12 }}>
          <label className="btn-primary file-lbl" style={{ flex: 'none' }}>
            📂 Browse Architectural / Centerline .DXF...
            <input
              type="file"
              accept=".dxf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const r = new FileReader();
                r.onload = () => inspectDxfContent(String(r.result || ''), f.name);
                r.readAsText(f);
              }}
            />
          </label>
          <button className="btn-secondary" onClick={loadBundledSampleDxf}>
            ★ Load Sample `openrcc_commercial_hub.dxf`
          </button>
          {parsedUnderlay && (
            <button
              className="hud-btn"
              onClick={() => {
                setParsedUnderlay(null);
                onSetGhostUnderlay(null, false);
                onClose();
              }}
            >
              Clear Active Underlay
            </button>
          )}
        </div>

        {parsedUnderlay && (
          <>
            <div className="sec-subhdr">
              Detected CAD Layers in `{parsedUnderlay.fileName}` ({parsedUnderlay.lines.length} Lines, {parsedUnderlay.points.length + parsedUnderlay.circles.length} Points/Circles)
            </div>
            <table className="eng-table" style={{ marginBottom: 12 }}>
              <thead>
                <tr>
                  <th>Visible in Trace</th>
                  <th>Layer Name</th>
                  <th>Lines / Polylines</th>
                  <th>Points / Circles</th>
                  <th>Texts</th>
                </tr>
              </thead>
              <tbody>
                {parsedUnderlay.layers.map((ly, idx) => (
                  <tr key={ly.name}>
                    <td>
                      <input
                        type="checkbox"
                        checked={ly.visible}
                        onChange={(e) => {
                          const nextLayers = [...parsedUnderlay.layers];
                          nextLayers[idx] = { ...ly, visible: e.target.checked };
                          setParsedUnderlay({ ...parsedUnderlay, layers: nextLayers });
                        }}
                      />
                    </td>
                    <td>
                      <span style={{ color: ly.colorHex, fontWeight: 700 }}>■</span> <strong>{ly.name}</strong>
                    </td>
                    <td>{ly.lineCount}</td>
                    <td>{ly.pointOrCircleCount}</td>
                    <td>{ly.textCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="wb-split" style={{ gap: 14 }}>
              {/* WORKFLOW A: GHOST UNDERLAY MANUAL TRACING */}
              <div className="wall-calc-card">
                <h4 style={{ margin: '0 0 6px', color: '#fde68a' }}>Option A: Ghost Underlay + Manual CAD Modeling</h4>
                <p style={{ fontSize: 11, color: '#94a3b8', margin: '0 0 8px' }}>
                  Best for messy architectural drawings! Places the visible DXF layers on the 2D Canvas with magnetic OSNAP to every corner/point so you can build & describe the exact structural model yourself.
                </p>
                <div className="trial-grid">
                  <label>
                    Scale Multiplier
                    <input
                      type="number"
                      step={0.1}
                      value={parsedUnderlay.scaleFactor}
                      onChange={(e) => setParsedUnderlay({ ...parsedUnderlay, scaleFactor: Number(e.target.value) || 1 })}
                    />
                  </label>
                  <label>
                    Ghost Opacity
                    <input
                      type="number"
                      step={0.1}
                      min={0.1}
                      max={1}
                      value={parsedUnderlay.opacity}
                      onChange={(e) => setParsedUnderlay({ ...parsedUnderlay, opacity: Number(e.target.value) || 0.45 })}
                    />
                  </label>
                </div>
                <div className="trial-actions">
                  <button
                    className="btn-accent"
                    style={{ flex: 1 }}
                    onClick={() => {
                      onSetGhostUnderlay(parsedUnderlay, true);
                      onClose();
                    }}
                  >
                    👻 Start Fresh Blank Model with DXF Underlay
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      onSetGhostUnderlay(parsedUnderlay, false);
                      onClose();
                    }}
                  >
                    Overlay on Current
                  </button>
                </div>
              </div>

              {/* WORKFLOW B: AUTO-CONVERT CENTERLINE LAYER TO 3D MODEL */}
              <div className="wall-calc-card">
                <h4 style={{ margin: '0 0 6px', color: '#7dd3fc' }}>Option B: Auto-Convert Centerlines to 3D Frame</h4>
                <div className="trial-grid">
                  <label>
                    Centerline Layer
                    <select value={selectedLayerForAuto} onChange={(e) => setSelectedLayerForAuto(e.target.value)}>
                      <option value="">All Layers Combined</option>
                      {parsedUnderlay.layers.map((l) => (
                        <option key={l.name} value={l.name}>{l.name} ({l.lineCount} lines)</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Storeys (G+N)
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={convOpts.numberOfStoreys}
                      onChange={(e) => setConvOpts({ ...convOpts, numberOfStoreys: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Beam b×D (mm)
                    <div className="pair-in">
                      <input type="number" value={convOpts.beamB} onChange={(e) => setConvOpts({ ...convOpts, beamB: Number(e.target.value) })} />
                      <input type="number" value={convOpts.beamD} onChange={(e) => setConvOpts({ ...convOpts, beamD: Number(e.target.value) })} />
                    </div>
                  </label>
                  <label>
                    Col b×D (mm)
                    <div className="pair-in">
                      <input type="number" value={convOpts.colB} onChange={(e) => setConvOpts({ ...convOpts, colB: Number(e.target.value) })} />
                      <input type="number" value={convOpts.colD} onChange={(e) => setConvOpts({ ...convOpts, colD: Number(e.target.value) })} />
                    </div>
                  </label>
                </div>
                <button
                  className="btn-primary"
                  style={{ width: '100%' }}
                  disabled={!rawText}
                  onClick={() => {
                    try {
                      const proj = parseDxfCenterlineToProject(rawText, {
                        ...convOpts,
                        targetLayerFilter: selectedLayerForAuto,
                      });
                      proj.dxfUnderlay = parsedUnderlay;
                      onAutoConvertProject(proj);
                      onClose();
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  🏗 Auto-Generate 3D Frame + Keep DXF Underlay
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export { createBlankScratchProject };
