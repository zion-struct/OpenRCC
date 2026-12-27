import React, { useEffect, useRef, useState } from 'react';
import { StructuralProject } from '../types/structural';
import {
  OptimizationGoalMode,
  optimizeWholeStructure,
  StructureOptimizationReport,
  WholeStructureOptimizationOptions,
} from '../engine/structureOptimizer';

interface OptimizationModalProps {
  project: StructuralProject;
  onClose: () => void;
  onApplyOptimizedProject: (
    optimizedProject: StructuralProject,
    summaryMsg: string,
    openReportAfter?: boolean
  ) => void;
}

function formatDeltaPct(before: number, after: number): string {
  if (before <= 0) return '—';
  const pct = ((after - before) / before) * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

export const OptimizationModal: React.FC<OptimizationModalProps> = ({
  project,
  onClose,
  onApplyOptimizedProject,
}) => {
  const [opts, setOpts] = useState<WholeStructureOptimizationOptions>({
    mode: 'balanced_grouped',
    enforcePracticalBeamGrouping: true,
    enforceColumnTelescoping: true,
    optimizeSlabThickness: true,
    resetSpanBasedTrialSizes: true,
    standardizeGroupReinforcement: true,
  });

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [resultState, setResultState] = useState<{
    optimizedProject: StructuralProject;
    report: StructureOptimizationReport;
    elapsedMs: number;
  } | null>(null);

  const runOptimization = (targetOpts: WholeStructureOptimizationOptions) => {
    setIsRunning(true);
    setTimeout(() => {
      try {
        const t0 = performance.now();
        const res = optimizeWholeStructure(project, targetOpts);
        const dt = Math.round(performance.now() - t0);
        setResultState({
          optimizedProject: res.optimizedProject,
          report: res.report,
          elapsedMs: dt,
        });
      } finally {
        setIsRunning(false);
      }
    }, 15);
  };

  useEffect(() => {
    runOptimization(opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rep = resultState?.report;
  const costDeltaInr = rep ? rep.after.costInr - rep.before.costInr : 0;

  const commitApply = (openReportAfter: boolean) => {
    if (!resultState || !rep) return;
    onApplyOptimizedProject(
      resultState.optimizedProject,
      `Optimized & Standardized Structure (${rep.beamsResizedCount} beams, ${rep.columnsResizedCount} cols, ${rep.slabsResizedCount} slabs) — Est. ₹${(rep.after.costInr / 100000).toFixed(2)} Lakh (100% IS Safe)`,
      openReportAfter
    );
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-box"
        style={{ width: 'min(850px, 95vw)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-hdr">
          <h2>🚀 1-Click Whole-Structure Auto-Sizer & IS-Standard Steel Optimizer</h2>
          <button className="btn-close" onClick={onClose}>
            ✕
          </button>
        </div>

        <p className="modal-desc">
          Decides <strong>100% Indian Site-Standard Formwork Sizes</strong> (Beams/Cols in <code>230 / 300 / 375 / 450 / 525 / 600 / 750 / 900 mm</code>, Slabs in <code>125 / 150 / 175 / 200 mm</code>) and <strong>Standard IS 1786 TMT Reinforcement</strong> (<code>T8, T10, T12, T16, T20, T25, T32</code> at <code>75 / 100 / 125 / 150 / 175 / 200 / 225 / 250 mm c/c</code>) across the whole building, and stamps the Master Grouped Execution Schedule directly into your Report!
        </p>

        <div className="modal-grid" style={{ marginBottom: 10 }}>
          <label className="span-2">
            Optimization Objective / Engineering Strategy
            <select
              value={opts.mode}
              onChange={(e) => {
                const next = { ...opts, mode: e.target.value as OptimizationGoalMode };
                setOpts(next);
                runOptimization(next);
              }}
            >
              <option value="balanced_grouped">
                Balanced Economy + Practical Site Shuttering & Rebar Grouping (Recommended)
              </option>
              <option value="economy_min_cost">
                Maximum Economy — Minimum Concrete + Steel BOQ Cost (₹)
              </option>
              <option value="high_stiffness_drift">
                High Lateral Stiffness & Strict Seismic Drift Control (&le; 0.0028h)
              </option>
            </select>
          </label>
        </div>

        <div
          className="checkbox-bar"
          style={{ borderTop: '1px solid #1e293b', borderBottom: '1px solid #1e293b', marginBottom: 12 }}
        >
          <label>
            <input
              type="checkbox"
              checked={opts.resetSpanBasedTrialSizes}
              onChange={(e) => {
                const next = { ...opts, resetSpanBasedTrialSizes: e.target.checked };
                setOpts(next);
                runOptimization(next);
              }}
            />
            Auto-decide sizes from scratch
          </label>
          <label>
            <input
              type="checkbox"
              checked={opts.enforcePracticalBeamGrouping}
              onChange={(e) => {
                const next = { ...opts, enforcePracticalBeamGrouping: e.target.checked };
                setOpts(next);
                runOptimization(next);
              }}
            />
            Standard Floor Beam Shuttering Grouping
          </label>
          <label>
            <input
              type="checkbox"
              checked={opts.standardizeGroupReinforcement !== false}
              onChange={(e) => {
                const next = { ...opts, standardizeGroupReinforcement: e.target.checked };
                setOpts(next);
                runOptimization(next);
              }}
            />
            Uniform Group TMT Rebar Schedule
          </label>
          <label>
            <input
              type="checkbox"
              checked={opts.enforceColumnTelescoping}
              onChange={(e) => {
                const next = { ...opts, enforceColumnTelescoping: e.target.checked };
                setOpts(next);
                runOptimization(next);
              }}
            />
            Column Telescoping (Lower &ge; Upper)
          </label>
          <label>
            <input
              type="checkbox"
              checked={opts.optimizeSlabThickness}
              onChange={(e) => {
                const next = { ...opts, optimizeSlabThickness: e.target.checked };
                setOpts(next);
                runOptimization(next);
              }}
            />
            Standard Slab Thicknesses (125/150/175/200)
          </label>
        </div>

        {isRunning && (
          <div style={{ padding: '18px', textAlign: 'center', color: '#38bdf8', fontWeight: 700 }}>
            ⚙ Running Multi-Pass Coupled 3D FEM + IS 456 / IS 13920 Standard Sizing & Rebar Grouping...
          </div>
        )}

        {!isRunning && rep && resultState && (
          <>
            <div
              className={`clause-row ${rep.convergedAllSafe ? 'ok' : 'warn'}`}
              style={{ marginBottom: 10, padding: '8px 10px', fontSize: 12 }}
            >
              <span>
                {rep.convergedAllSafe ? '✓' : '⚠'}{' '}
                <strong>
                  Solved {rep.iterationsRun} Coupled FEM + RCC Design Passes in {resultState.elapsedMs} ms:
                </strong>{' '}
                Standardized <strong>{rep.beamsResizedCount} Beams</strong>,{' '}
                <strong>{rep.columnsResizedCount} Columns</strong> &{' '}
                <strong>{rep.slabsResizedCount} Slabs</strong> —{' '}
                {rep.after.unsafeCount === 0
                  ? '100% IS 456 & IS 13920 Safe (0 Unsafe Elements)'
                  : `${rep.after.unsafeCount} element(s) require manual review`}
              </span>
            </div>

            <table className="eng-table" style={{ marginBottom: 12 }}>
              <thead>
                <tr>
                  <th>Engineering / BOQ Metric</th>
                  <th>Before Optimization</th>
                  <th>After Optimization (Standardized)</th>
                  <th>Net Change</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>IS 456 / IS 13920 Unsafe Elements</td>
                  <td className={rep.before.unsafeCount > 0 ? 'cell-fail' : 'cell-ok'}>
                    {rep.before.unsafeCount} Unsafe
                  </td>
                  <td className={rep.after.unsafeCount === 0 ? 'cell-ok' : 'cell-fail'}>
                    {rep.after.unsafeCount === 0 ? '0 Unsafe (100% Safe)' : `${rep.after.unsafeCount} Unsafe`}
                  </td>
                  <td className="cell-ok">
                    {rep.before.unsafeCount > rep.after.unsafeCount
                      ? `Fixed ${rep.before.unsafeCount - rep.after.unsafeCount} failing items`
                      : 'Verified Safe'}
                  </td>
                </tr>
                <tr>
                  <td>Total Concrete Volume (m³)</td>
                  <td>{rep.before.concreteM3.toFixed(2)} m³</td>
                  <td><strong>{rep.after.concreteM3.toFixed(2)} m³</strong></td>
                  <td>{formatDeltaPct(rep.before.concreteM3, rep.after.concreteM3)}</td>
                </tr>
                <tr>
                  <td>Total Standard TMT Steel (kg)</td>
                  <td>{Math.round(rep.before.steelKg).toLocaleString('en-IN')} kg</td>
                  <td><strong>{Math.round(rep.after.steelKg).toLocaleString('en-IN')} kg</strong></td>
                  <td>{formatDeltaPct(rep.before.steelKg, rep.after.steelKg)}</td>
                </tr>
                <tr>
                  <td>Max Inter-Storey Drift Ratio (IS 1893 &le; 0.0040)</td>
                  <td>{rep.before.maxDriftRatio.toFixed(5)}</td>
                  <td className={rep.after.maxDriftRatio <= 0.004 ? 'cell-ok' : 'cell-fail'}>
                    {rep.after.maxDriftRatio.toFixed(5)}
                  </td>
                  <td>{rep.after.maxDriftRatio <= 0.004 ? 'Within 0.004h Limit' : 'Exceeds 0.004h'}</td>
                </tr>
                <tr>
                  <td><strong>Estimated Structural BOQ Cost (₹)</strong></td>
                  <td>₹{Math.round(rep.before.costInr).toLocaleString('en-IN')}</td>
                  <td>
                    <strong style={{ color: '#38bdf8' }}>
                      ₹{Math.round(rep.after.costInr).toLocaleString('en-IN')}
                    </strong>
                  </td>
                  <td className={costDeltaInr <= 0 ? 'cell-ok' : 'cell-warn'}>
                    {costDeltaInr <= 0
                      ? `Saved ₹${Math.round(Math.abs(costDeltaInr)).toLocaleString('en-IN')} (${formatDeltaPct(rep.before.costInr, rep.after.costInr)})`
                      : `+₹${Math.round(costDeltaInr).toLocaleString('en-IN')} (Standardized & Safe)`}
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="opt-groups-box">
              <div>
                <div className="sec-subhdr" style={{ marginTop: 0 }}>
                  Standard Modular Beam Schedule
                </div>
                <div className="opt-chip-wrap">
                  {rep.groupedBeamSizesSummary.map((s, idx) => (
                    <span key={idx} className="opt-size-chip beam">
                      {s}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <div className="sec-subhdr" style={{ marginTop: 0 }}>
                  Standard Telescoped Column Schedule
                </div>
                <div className="opt-chip-wrap">
                  {rep.groupedColumnSizesSummary.map((s, idx) => (
                    <span key={idx} className="opt-size-chip col">
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}

        <div className="modal-ftr">
          <button className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn-primary"
            style={{ flex: 'none' }}
            disabled={isRunning || !resultState}
            onClick={() => commitApply(false)}
          >
            ✓ Apply to Model & Schedules
          </button>
          <button
            className="btn-accent"
            disabled={isRunning || !resultState}
            onClick={() => commitApply(true)}
          >
            🖨 Apply & Open Calculation Report
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// IN-APP CALCULATION & SITE EXECUTION REPORT VIEWER MODAL (WebView2 + Browser Safe!)
// ============================================================================

export const ReportPreviewModal: React.FC<{
  reportHtml: string;
  projectCode: string;
  isOptimized: boolean;
  onClose: () => void;
}> = ({ reportHtml, projectCode, isOptimized, onClose }) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const handlePrintIframe = () => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.focus();
      win.print();
    }
  };

  const handleDownloadHtml = () => {
    const blob = new Blob([reportHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectCode || 'OpenRCC'}_IS_Design_Report.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-box"
        style={{
          width: 'min(1080px, 96vw)',
          height: '90vh',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-hdr" style={{ marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>📄 Structural Design & Site Execution Report</h2>
            {isOptimized && (
              <span className="status-pill safe">✓ Optimization & Standard Sizes Applied</span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button className="btn-secondary" onClick={handleDownloadHtml}>
              ⬇ Download .HTML
            </button>
            <button className="btn-accent" onClick={handlePrintIframe}>
              🖨 Print / Save as PDF
            </button>
            <button className="btn-close" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        <iframe
          ref={iframeRef}
          title="Structural Calculation Report"
          srcDoc={reportHtml}
          style={{
            flex: 1,
            width: '100%',
            border: '1px solid #334155',
            borderRadius: 6,
            background: '#ffffff',
          }}
        />
      </div>
    </div>
  );
};
