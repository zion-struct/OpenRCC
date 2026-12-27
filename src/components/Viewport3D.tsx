import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { AnalysisResults, StructuralProject } from '../types/structural';
import { BuildingDesignBundle } from '../engine/foundations';
import { computeCantileverProjectionOffsetMm } from '../engine/cadOperations';

export type ViewportColorMode = 'category' | 'utilization' | 'diagram_bmd' | 'diagram_sfd' | 'diagram_axial';

interface Viewport3DProps {
  project: StructuralProject;
  analysis: AnalysisResults | null;
  designs: BuildingDesignBundle | null;
  activeCaseId: string;
  colorMode: ViewportColorMode;
  deformedScale: number; // 0 = undeformed, >0 = exaggerated deflection
  animateMode: { active: boolean; dir: 'X' | 'Z'; modeIdx: number };
  showSlabs: boolean;
  showFootings: boolean;
  showLabels: boolean;
  selectedMemberId: number | null;
  selectedJointId: number | null;
  multiSelectedMemberIds?: number[];
  multiSelectedJointIds?: number[];
  filterLevelY: number | null; // null = All levels
  onSelectMember: (id: number) => void;
  onSelectJoint: (id: number) => void;
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  project,
  analysis,
  designs,
  activeCaseId,
  colorMode,
  deformedScale,
  animateMode,
  showSlabs,
  showFootings,
  selectedMemberId,
  selectedJointId,
  multiSelectedMemberIds = [],
  multiSelectedJointIds = [],
  filterLevelY,
  onSelectMember,
  onSelectJoint,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);

  // Camera spherical orbit state
  const orbitState = useRef({
    isDown: false,
    button: 0,
    lastX: 0,
    lastY: 0,
    dragDist: 0,
    theta: 0.68,
    phi: 1.05,
    radius: 28,
    target: new THREE.Vector3(6, 5, 4),
  });

  const updateCameraTransform = () => {
    const cam = cameraRef.current;
    if (!cam) return;
    const s = orbitState.current;
    const sinPhi = Math.sin(s.phi);
    cam.position.set(
      s.target.x + s.radius * sinPhi * Math.cos(s.theta),
      s.target.y + s.radius * Math.cos(s.phi),
      s.target.z + s.radius * sinPhi * Math.sin(s.theta)
    );
    cam.lookAt(s.target);
  };

  // Initialize WebGL Renderer & Mouse Orbit/Pan/Zoom + Raycaster
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#080d12');

    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / Math.max(el.clientHeight, 1), 0.1, 1000);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    // Lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    scene.add(ambient);
    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.85);
    dirLight1.position.set(25, 45, 30);
    scene.add(dirLight1);
    const dirLight2 = new THREE.DirectionalLight(0x93c5fd, 0.35);
    dirLight2.position.set(-25, 20, -20);
    scene.add(dirLight2);

    // Ground Grid & Global Axes (Meters: 1 unit = 1 meter = 1000 mm)
    const grid = new THREE.GridHelper(60, 60, 0x1e3a34, 0x111c24);
    grid.position.set(10, -0.02, 8);
    scene.add(grid);

    const axes = new THREE.AxesHelper(3.5);
    axes.position.set(-1.2, 0.01, -1.2);
    scene.add(axes);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    modelGroupRef.current = modelGroup;

    // Auto-center camera on project bounds initially
    if (project.joints.length > 0) {
      const xs = project.joints.map((j) => j.x / 1000);
      const ys = project.joints.map((j) => j.y / 1000);
      const zs = project.joints.map((j) => j.z / 1000);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
      const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs), 8);
      orbitState.current.target.set(cx, cy, cz);
      orbitState.current.radius = span * 1.75;
    }
    updateCameraTransform();

    const onMouseDown = (e: MouseEvent) => {
      orbitState.current.isDown = true;
      orbitState.current.button = e.button;
      orbitState.current.lastX = e.clientX;
      orbitState.current.lastY = e.clientY;
      orbitState.current.dragDist = 0;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!orbitState.current.isDown) return;
      const dx = e.clientX - orbitState.current.lastX;
      const dy = e.clientY - orbitState.current.lastY;
      orbitState.current.lastX = e.clientX;
      orbitState.current.lastY = e.clientY;
      orbitState.current.dragDist += Math.hypot(dx, dy);

      if (orbitState.current.button === 0 && !e.shiftKey) {
        orbitState.current.theta += dx * 0.007;
        orbitState.current.phi = Math.max(0.08, Math.min(Math.PI * 0.495, orbitState.current.phi - dy * 0.007));
      } else {
        // Right-drag or Shift+Left-drag = Pan
        const cam = cameraRef.current;
        if (cam) {
          const panSpeed = orbitState.current.radius * 0.0014;
          const forward = new THREE.Vector3();
          cam.getWorldDirection(forward);
          const right = new THREE.Vector3().crossVectors(forward, cam.up).normalize();
          const up = new THREE.Vector3().crossVectors(right, forward).normalize();
          orbitState.current.target.addScaledVector(right, -dx * panSpeed);
          orbitState.current.target.addScaledVector(up, dy * panSpeed);
        }
      }
      updateCameraTransform();
    };

    const onMouseUp = (e: MouseEvent) => {
      const wasClick = orbitState.current.isDown && orbitState.current.dragDist < 5 && e.button === 0;
      orbitState.current.isDown = false;
      if (!wasClick || !cameraRef.current || !modelGroupRef.current) return;

      const rect = renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(mouse, cameraRef.current);
      const hits = raycaster.intersectObjects(modelGroupRef.current.children, true);
      for (const hit of hits) {
        const ud = hit.object.userData;
        if (ud?.memberId !== undefined) {
          onSelectMember(ud.memberId);
          return;
        }
        if (ud?.jointId !== undefined) {
          onSelectJoint(ud.jointId);
          return;
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbitState.current.radius = Math.max(3, Math.min(250, orbitState.current.radius * (e.deltaY > 0 ? 1.1 : 0.9)));
      updateCameraTransform();
    };

    const onContext = (e: MouseEvent) => e.preventDefault();

    const dom = renderer.domElement;
    dom.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContext);

    const resizeObs = new ResizeObserver(() => {
      if (!containerRef.current || !rendererRef.current || !cameraRef.current) return;
      const w = containerRef.current.clientWidth;
      const h = Math.max(containerRef.current.clientHeight, 1);
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    });
    resizeObs.observe(el);

    let animId = 0;
    const renderLoop = () => {
      animId = requestAnimationFrame(renderLoop);
      if (rendererRef.current && sceneRef.current && cameraRef.current) {
        rendererRef.current.render(sceneRef.current, cameraRef.current);
      }
    };
    renderLoop();

    return () => {
      cancelAnimationFrame(animId);
      resizeObs.disconnect();
      dom.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContext);
      renderer.dispose();
    };
  }, []);

  // Rebuild 3D Structural Meshes & Force Diagrams when model/results/animation changes
  useEffect(() => {
    const group = modelGroupRef.current;
    if (!group) return;

    // Dispose previous geometries/materials cleanly
    while (group.children.length > 0) {
      const child = group.children.pop()!;
      group.remove(child);
    }

    const jointMap = new Map(project.joints.map((j) => [j.id, j]));
    const dispMap = analysis?.displacementsByCase[activeCaseId] || {};

    // Build lookup for utilization colors
    const memberSafety = new Map<number, { ur: number; safe: boolean }>();
    if (designs) {
      designs.beams.forEach((b) =>
        memberSafety.set(b.memberId, {
          ur: Math.max(b.left.utilizationRatio, b.mid.utilizationRatio, b.right.utilizationRatio),
          safe: b.isSafe,
        })
      );
      designs.columns.forEach((c) =>
        memberSafety.set(c.memberId, { ur: c.breslerUtilization, safe: c.isSafe })
      );
      designs.shearWalls.forEach((w) =>
        memberSafety.set(w.memberId, { ur: w.utilizationRatio, safe: w.isSafe })
      );
    }

    const getJointPosM = (jId: number, phaseFactor = 0): THREE.Vector3 => {
      const j = jointMap.get(jId);
      if (!j) return new THREE.Vector3();
      let dx = 0, dy = 0, dz = 0;

      if (animateMode.active && analysis) {
        const modes = animateMode.dir === 'X' ? analysis.seismicSummary.modesX : analysis.seismicSummary.modesZ;
        const mObj = modes[animateMode.modeIdx] || modes[0];
        if (mObj) {
          const lvlKey = Object.keys(mObj.modeShapeByLevel)
            .map(Number)
            .find((ly) => Math.abs(ly - j.y) <= 30);
          const phi = lvlKey !== undefined ? mObj.modeShapeByLevel[lvlKey] : 0;
          const ampM = 0.65 * phi * phaseFactor;
          if (animateMode.dir === 'X') dx = ampM;
          else dz = ampM;
        }
      } else if (deformedScale > 0) {
        const u = dispMap[jId];
        if (u) {
          dx = (u[0] * deformedScale) / 1000;
          dy = (u[1] * deformedScale) / 1000;
          dz = (u[2] * deformedScale) / 1000;
        }
      }
      return new THREE.Vector3(j.x / 1000 + dx, j.y / 1000 + dy, j.z / 1000 + dz);
    };

    const buildSceneAtPhase = (phaseSin: number) => {
      while (group.children.length > 0) {
        group.remove(group.children[0]);
      }

      const multiMemSet = new Set(multiSelectedMemberIds);
      const multiJntSet = new Set(multiSelectedJointIds);

      // 1. Joints & Supports
      for (const j of project.joints) {
        if (filterLevelY !== null && Math.abs(j.y - filterLevelY) > 35) continue;
        const p = getJointPosM(j.id, phaseSin);
        const isSel = j.id === selectedJointId || multiJntSet.has(j.id);
        const sphGeo = new THREE.SphereGeometry(isSel ? 0.14 : 0.065, 12, 12);
        const sphMat = new THREE.MeshStandardMaterial({
          color: isSel ? 0xfacc15 : j.isSupport ? 0x22c55e : 0x94a3b8,
          emissive: isSel ? 0xca8a04 : 0x000000,
        });
        const sph = new THREE.Mesh(sphGeo, sphMat);
        sph.position.copy(p);
        sph.userData = { jointId: j.id };
        group.add(sph);

        if (j.isSupport) {
          const coneGeo = new THREE.ConeGeometry(0.24, 0.32, 4);
          const coneMat = new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.5 });
          const cone = new THREE.Mesh(coneGeo, coneMat);
          cone.position.set(p.x, p.y - 0.18, p.z);
          cone.rotation.y = Math.PI / 4;
          cone.userData = { jointId: j.id };
          group.add(cone);
        }
      }

      // 2. Designed Footings (3D Sloped / Pad / Pile Cap Blocks at Base)
      if (showFootings && designs && (filterLevelY === null || filterLevelY === 0)) {
        for (const f of designs.footings) {
          const Wm = f.widthWMm / 1000;
          const Lm = f.lengthLMm / 1000;
          const Tm = f.depthMaxTMm / 1000;
          const ftgGeo = new THREE.BoxGeometry(Wm, Tm, Lm);
          const ftgMat = new THREE.MeshStandardMaterial({
            color: f.isSafe ? 0x6366f1 : 0xef4444,
            transparent: true,
            opacity: 0.72,
            roughness: 0.6,
          });
          const mesh = new THREE.Mesh(ftgGeo, ftgMat);
          mesh.position.set(f.xMm / 1000, -Tm / 2, f.zMm / 1000);
          mesh.userData = { jointId: f.supportJointId };
          group.add(mesh);

          if (f.type === 'pile_cap' && f.pileCount) {
            const pGeo = new THREE.CylinderGeometry(0.22, 0.22, 1.8, 12);
            const pMat = new THREE.MeshStandardMaterial({ color: 0x475569 });
            const offsets = [-Wm * 0.3, Wm * 0.3];
            for (const ox of offsets) {
              for (const oz of [-Lm * 0.3, Lm * 0.3]) {
                const pm = new THREE.Mesh(pGeo, pMat);
                pm.position.set(f.xMm / 1000 + ox, -Tm - 0.9, f.zMm / 1000 + oz);
                group.add(pm);
              }
            }
          }
        }
      }

      // 3. Structural Members (3D Solid Extrusions + Internal Force Diagrams)
      const isDiagramMode =
        colorMode === 'diagram_bmd' || colorMode === 'diagram_sfd' || colorMode === 'diagram_axial';

      for (const m of project.members) {
        const jO = jointMap.get(m.originJointId);
        const jT = jointMap.get(m.terminalJointId);
        if (!jO || !jT) continue;
        if (
          filterLevelY !== null &&
          Math.abs(0.5 * (jO.y + jT.y) - filterLevelY) > 100 &&
          Math.abs(Math.max(jO.y, jT.y) - filterLevelY) > 50
        ) {
          continue;
        }

        const p1 = getJointPosM(m.originJointId, phaseSin);
        const p2 = getJointPosM(m.terminalJointId, phaseSin);
        const dir = new THREE.Vector3().subVectors(p2, p1);
        const len = Math.max(dir.length(), 0.05);
        const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);

        const isSel = m.id === selectedMemberId || multiMemSet.has(m.id);
        let hexColor = 0x38bdf8;
        if (isSel) {
          hexColor = 0xfacc15;
        } else if (colorMode === 'utilization') {
          const st = memberSafety.get(m.id);
          if (!st) hexColor = 0x64748b;
          else if (!st.safe || st.ur > 1.0) hexColor = 0xef4444;
          else if (st.ur > 0.78) hexColor = 0xf59e0b;
          else hexColor = 0x22c55e;
        } else if (isDiagramMode) {
          hexColor = 0x475569;
        } else {
          hexColor =
            m.category === 'beam' ? 0x2dd4bf :
            m.category === 'shear_wall' ? 0xf43f5e :
            m.category === 'circular_column' ? 0xa78bfa : 0x10b981;
        }

        const bM = isDiagramMode ? Math.min(m.b / 1000, 0.10) : m.b / 1000;
        const DM = isDiagramMode ? Math.min(m.D / 1000, 0.10) : m.D / 1000;

        let geo: THREE.BufferGeometry;
        if (m.category === 'circular_column') {
          geo = new THREE.CylinderGeometry(bM / 2, bM / 2, len, 18);
        } else {
          // Box aligned with Y-axis length `len`, X = D, Z = b
          geo = new THREE.BoxGeometry(DM, len, bM);
        }

        const mat = new THREE.MeshStandardMaterial({
          color: hexColor,
          roughness: 0.45,
          metalness: 0.12,
          emissive: isSel ? 0x854d0e : 0x000000,
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(mid);
        const upAxis = new THREE.Vector3(0, 1, 0);
        const normDir = dir.clone().normalize();
        mesh.quaternion.setFromUnitVectors(upAxis, normDir);
        if (m.alphaDeg) {
          mesh.rotateY((m.alphaDeg * Math.PI) / 180);
        }
        mesh.userData = { memberId: m.id };
        group.add(mesh);

        // 3D Force Diagram Ribbon along member if Diagram mode active
        if (isDiagramMode && analysis) {
          const mf = analysis.memberForcesByCase[activeCaseId]?.[m.id];
          if (mf && mf.stations.length >= 2) {
            // Plotting plane normal vector (vertical Y for beams, Global X for vertical columns)
            const plotUp =
              Math.abs(normDir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
            const pts: THREE.Vector3[] = [p1.clone()];
            const scale =
              colorMode === 'diagram_bmd' ? 0.015 :
              colorMode === 'diagram_sfd' ? 0.012 : 0.0025;

            for (const st of mf.stations) {
              const val =
                colorMode === 'diagram_bmd' ? -st.Mz :
                colorMode === 'diagram_sfd' ? st.Vy : st.N;
              const basePt = p1.clone().lerp(p2, st.xRatio);
              basePt.addScaledVector(plotUp, val * scale);
              pts.push(basePt);
            }
            pts.push(p2.clone());

            const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
            const lineColor =
              colorMode === 'diagram_bmd' ? 0xf97316 :
              colorMode === 'diagram_sfd' ? 0x38bdf8 : 0xa855f7;
            const lineMat = new THREE.LineBasicMaterial({ color: lineColor });
            group.add(new THREE.Line(lineGeo, lineMat));
          }
        }
      }

      // 4. Translucent RC Floor Slabs & Cantilever Balconies
      if (showSlabs && !isDiagramMode) {
        const allXs = project.joints.map((j) => j.x);
        const allZs = project.joints.map((j) => j.z);
        const bldgCx = allXs.length ? (Math.min(...allXs) + Math.max(...allXs)) / 2 : 0;
        const bldgCz = allZs.length ? (Math.min(...allZs) + Math.max(...allZs)) / 2 : 0;

        for (const s of project.slabs) {
          if (filterLevelY !== null && Math.abs(s.levelY - filterLevelY) > 35) continue;
          if (s.type === 'cantilever' && s.cornerJointIds.length >= 2) {
            const j1Raw = jointMap.get(s.cornerJointIds[0]);
            const j2Raw = jointMap.get(s.cornerJointIds[1]);
            if (!j1Raw || !j2Raw) continue;
            const c1 = getJointPosM(s.cornerJointIds[0], phaseSin);
            const c2 = getJointPosM(s.cornerJointIds[1], phaseSin);
            const spanMm = s.cantileverSpanMm || 1200;
            const { dxMm, dzMm } = computeCantileverProjectionOffsetMm(
              j1Raw,
              j2Raw,
              spanMm,
              s.cantileverDirection || 'AUTO',
              s.cantileverSideSign,
              undefined,
              { x: bldgCx, z: bldgCz }
            );
            const off = new THREE.Vector3(dxMm / 1000, 0, dzMm / 1000);
            const c3 = c2.clone().add(off);
            const c4 = c1.clone().add(off);
            const verts = new Float32Array([
              c1.x, c1.y, c1.z, c2.x, c2.y, c2.z, c3.x, c3.y, c3.z,
              c1.x, c1.y, c1.z, c3.x, c3.y, c3.z, c4.x, c4.y, c4.z,
            ]);
            const sGeo = new THREE.BufferGeometry();
            sGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
            sGeo.computeVertexNormals();
            const sMat = new THREE.MeshStandardMaterial({
              color: 0xf59e0b,
              transparent: true,
              opacity: 0.34,
              side: THREE.DoubleSide,
            });
            group.add(new THREE.Mesh(sGeo, sMat));
          } else if (s.cornerJointIds.length >= 4) {
            const pts = s.cornerJointIds.map((id) => getJointPosM(id, phaseSin));
            // Order around centroid in X-Z plane so quad triangles never twist
            const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
            const cz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
            pts.sort((a, b) => Math.atan2(a.z - cz, a.x - cx) - Math.atan2(b.z - cz, b.x - cx));
            const verts = new Float32Array([
              pts[0].x, pts[0].y, pts[0].z, pts[1].x, pts[1].y, pts[1].z, pts[2].x, pts[2].y, pts[2].z,
              pts[0].x, pts[0].y, pts[0].z, pts[2].x, pts[2].y, pts[2].z, pts[3].x, pts[3].y, pts[3].z,
            ]);
            const sGeo = new THREE.BufferGeometry();
            sGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
            sGeo.computeVertexNormals();
            const sMat = new THREE.MeshStandardMaterial({
              color: 0x60a5fa,
              transparent: true,
              opacity: 0.24,
              side: THREE.DoubleSide,
            });
            group.add(new THREE.Mesh(sGeo, sMat));
          }
        }
      }
    };

    if (!animateMode.active) {
      buildSceneAtPhase(0);
      return;
    }

    let animTimer = 0;
    let rafId = 0;
    const tickMode = () => {
      animTimer += 0.065;
      buildSceneAtPhase(Math.sin(animTimer));
      rafId = requestAnimationFrame(tickMode);
    };
    tickMode();
    return () => cancelAnimationFrame(rafId);
  }, [
    project,
    analysis,
    designs,
    activeCaseId,
    colorMode,
    deformedScale,
    animateMode,
    showSlabs,
    showFootings,
    selectedMemberId,
    selectedJointId,
    multiSelectedMemberIds,
    multiSelectedJointIds,
    filterLevelY,
  ]);

  const resetIsoView = () => {
    if (project.joints.length > 0) {
      const xs = project.joints.map((j) => j.x / 1000);
      const ys = project.joints.map((j) => j.y / 1000);
      const zs = project.joints.map((j) => j.z / 1000);
      orbitState.current.target.set(
        (Math.min(...xs) + Math.max(...xs)) / 2,
        (Math.min(...ys) + Math.max(...ys)) / 2,
        (Math.min(...zs) + Math.max(...zs)) / 2
      );
      const span = Math.max(
        Math.max(...xs) - Math.min(...xs),
        Math.max(...ys) - Math.min(...ys),
        Math.max(...zs) - Math.min(...zs),
        8
      );
      orbitState.current.radius = span * 1.75;
    }
    orbitState.current.theta = 0.68;
    orbitState.current.phi = 1.05;
    updateCameraTransform();
  };

  const setPlanTopView = () => {
    orbitState.current.theta = Math.PI / 2;
    orbitState.current.phi = 0.08;
    updateCameraTransform();
  };

  const setFrontElevationView = () => {
    orbitState.current.theta = Math.PI / 2;
    orbitState.current.phi = Math.PI * 0.49;
    updateCameraTransform();
  };

  return (
    <div className="viewport-wrapper">
      <div ref={containerRef} className="viewport-canvas" />
      <div className="viewport-hud-top">
        <button className="hud-btn" onClick={resetIsoView} title="Reset 3D Isometric View">
          3D Iso
        </button>
        <button className="hud-btn" onClick={setPlanTopView} title="Top X-Z Plan View">
          Top Plan
        </button>
        <button className="hud-btn" onClick={setFrontElevationView} title="Front X-Y Elevation">
          Elevation
        </button>
      </div>
      <div className="viewport-hud-legend">
        {colorMode === 'utilization' ? (
          <>
            <span><i style={{ background: '#22c55e' }} /> Safe (&le;0.78)</span>
            <span><i style={{ background: '#f59e0b' }} /> High (0.78–1.0)</span>
            <span><i style={{ background: '#ef4444' }} /> Unsafe (&gt;1.0)</span>
          </>
        ) : (
          <>
            <span><i style={{ background: '#2dd4bf' }} /> Beam</span>
            <span><i style={{ background: '#10b981' }} /> Column</span>
            <span><i style={{ background: '#a78bfa' }} /> Circular Col</span>
            <span><i style={{ background: '#f43f5e' }} /> Shear Wall</span>
            <span><i style={{ background: '#6366f1' }} /> Footing</span>
          </>
        )}
        <span className="hud-hint">Left-Drag: Orbit · Right/Shift-Drag: Pan · Wheel: Zoom · Click: Select</span>
      </div>
    </div>
  );
};
