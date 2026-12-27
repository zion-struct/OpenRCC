# OpenRCC Studio

**Open-Source 3D Finite Element Space-Frame Analysis, Precision 2D CAD Modeler, Dynamic Seismic RSA, and Reinforced Concrete Design Suite**

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178c6.svg)](./tsconfig.json)
[![FEM Kernel](https://img.shields.io/badge/3D_FEM-6--DOF_Space_Frame-8b5cf6.svg)](./ARCHITECTURE.md)
[![Design Codes](https://img.shields.io/badge/Codes-IS_456_%7C_IS_1893_%7C_IS_13920_%7C_IS_875-0d9488.svg)](./ARCHITECTURE.md)

**OpenRCC** is a clean-room, open-source computational structural engineering suite built from first principles of matrix structural mechanics. Unlike commercial black-box structural packages, OpenRCC implements its entire numerical solver, CAD topology kernel, reinforced concrete design engine, discrete section optimizer, and `.DXF` drafting engine in readable, zero-lock-in TypeScript with deterministic verification tests.

---

## Why OpenRCC Exists

Structural engineering students, researchers, and small civil consultancy practices frequently lack transparent, inspectable, open-source tools that connect **interactive 2D/3D building CAD modeling** directly to **3D Finite Element Analysis**, **Dynamic Response Spectrum Seismic Design**, and **constructable site-standard Reinforced Concrete detailing**. OpenRCC bridges this gap in a single browser-native and desktop-hostable application.

---

## Core Capabilities

### 1. Precision 2D Structural CAD Modeler & `.DXF` Studio
- **Custom Grid & Storey System**: Arbitrary orthogonal/non-uniform `X-Z` gridlines and multi-storey elevation schedules.
- **Auto-Splitting Topological Beam Modeler**: Drawing intersecting primary/secondary beams automatically splits crossing segments and maintains topological joint connectivity.
- **Planar Half-Edge Closed-Bay Slab Detector**: 1-click interior face detection creates two-way/one-way floor slabs with automated yield-line tributary load transfer; perpendicular normal projection creates cantilever balconies on any arbitrary beam axis.
- **Precision Positioning & AutoCAD-Style Selection**:
  - Dynamic coordinate/distance entry (`X,Z` absolute, `@dX,dZ` relative, `@L<Angle` polar, and direct distance along cursor vector).
  - Parallel offset beam generator (`⇉ Offset`), live 2-point ruler (`📏 Measure`), and 3D Move / Copy / Linear Array (`×N`).
  - Left-to-right **Blue Window** vs. Right-to-left **Green Crossing** drag-box selection, smart filters, and batch property assignment.
- **Dual-Mode `.DXF` Engine**: Import architectural `.DXF` plans either as a snappable multi-layer ghost underlay or via 1-click multi-storey centerline conversion; export multi-layer Good-For-Construction (GFC) structural `.DXF` drawings.

### 2. 3D Space-Frame Finite Element & Dynamic Seismic Solver
- **6-DOF 3D Frame Elements**: Exact $12 \times 12$ local Euler-Bernoulli / torsional stiffness formulation with arbitrary roll angle $\alpha$, static condensation for partial/pinned member end-releases, and banded `Float64Array` symmetric linear solver.
- **2nd-Order P-Delta Geometric Stiffness**: Iterative axial-force geometric stiffness matrix correction ($K_g$) quantifying lateral sway amplification.
- **IS 1893 (Part 1): 2016 Seismic & IS 875 (Part 3): 2015 Wind**:
  - Floor diaphragm Center of Mass (CM), Center of Stiffness (CS), static + accidental eccentricity ($\pm 0.05 b_i$), torsional irregularity, soft-storey, and inter-storey drift checks ($\le 0.004 h_s$).
  - Jacobi modal eigenvalue solver with Complete Quadratic Combination (**CQC**) and **SRSS**, automatically scaled to design base shear.

### 3. Constructable Reinforced Concrete Design & Whole-Structure Optimizer
- **Code-Compliant Member & Foundation Design**:
  - **Ductile Beams** (IS 456 Cl. 38/41 Torsion + IS 13920:2016 Cl. 6 capacity-design sway shear, crack width, $L/d$ deflection, and uniform continuous bar diameters per beam face).
  - **Rectangular & Circular Columns** (IS 456 Cl. 39.6 Biaxial $P\text{–}M_z\text{–}M_y$ parabolic-rectangular strain-fiber integration, slenderness moments, IS 13920 Cl. 7.2.1 Strong-Column Weak-Beam $\sum M_c \ge 1.4 \sum M_b$, and confining hoops).
  - **Ductile Shear Walls** (IS 13920 Cl. 10 boundary elements), **Slabs** (IS 456 Annex D Table 26 all 9 boundary conditions + cantilever $k_t$ deflection control), **Staircases**, and **5 Foundation Systems** (Isolated Sloped, Isolated Pad, IS 2911 Pile Cap, Combined Rectangular/Strap, and Raft Mat).
- **100% Site-Standard Modular Dimensions & IS 1786 TMT Bars**:
  - Enforces modular formwork sizes (`230, 300, 375, 450, 525, 600, 750, 900 mm`; slabs `125, 150, 175, 200 mm`), standard market TMT bar diameters (`T8, T10, T12, T16, T20, T25, T32`), and tape-friendly spacings (`75, 100, 125, 150, 175, 200, 225, 250, 300 mm c/c`).
- **1-Click Whole-Structure Coupled Optimizer**: Multi-pass coupled 3D FEM + RCC discrete sizing & group-rebar standardization with vertical column telescoping ($b_{\text{lower}} \ge b_{\text{upper}}, D_{\text{lower}} \ge D_{\text{upper}}$), IS 2502 Bar Bending Schedule (BBS), BOQ cost estimation, and in-app printable calculation report.

---

## Quickstart

### Prerequisites
- **Node.js** `>= 18.x` and **npm** `>= 9.x`
- *(Optional, for Windows single-file `.exe` host)* **.NET 8 SDK**

### Run Locally (Web Studio)
```bash
npm install
npm run dev
```
Open `http://127.0.0.1:5175` in your browser.

### Run Verification & Classical Mechanics Test Suite
```bash
npm run typecheck
npm test
npm run build
```

### Build Optional Native Windows Desktop Host (`OpenRCC.exe`)
```bash
npm run build
dotnet publish launcher/OpenRCC.csproj -c Release -o . /p:PublishSingleFile=true --self-contained false
```

---

## Repository Architecture

```text
OpenRCC/
├── src/
│   ├── types/
│   │   └── structural.ts          # Core 3D structural, CAD, load, and solver types
│   ├── engine/
│   │   ├── femSolver.ts           # Banded 6-DOF 3D Space-Frame FEM, P-Delta, RSA (Jacobi + CQC) & Wind
│   │   ├── rccDesign.ts           # IS 456 + IS 13920 Beams, Biaxial P-M Columns, Shear Walls, Slabs & Stairs
│   │   ├── foundations.ts         # Isolated, Pile Cap (IS 2911), Combined, Strap & Raft Foundations
│   │   ├── structureOptimizer.ts  # Coupled Multi-Pass Discrete Section & Group-Rebar Optimizer
│   │   ├── cadOperations.ts       # Auto-splitting beams, Half-Edge slab bay detector, readiness audit
│   │   ├── precisionCad.ts        # Dynamic coordinates, Window/Crossing box selection, Offset & Arrays
│   │   ├── dxfCad.ts              # Clean-room ASCII .DXF importer & multi-layer GFC .DXF exporter
│   │   ├── bbsBoqReport.ts        # IS 2502 Bar Bending Schedule, BOQ cost estimator & HTML/PDF report
│   │   └── presets.ts             # Parametric multi-storey benchmark building generators
│   ├── components/                # React + Three.js 3D viewport, SVG 2D CAD canvas, inspectors & modals
│   └── __tests__/
│       └── structuralVerification.test.ts  # Analytical & end-to-end engineering verification suite
├── public/
│   ├── favicon.svg
│   └── samples/
│       └── openrcc_commercial_hub.dxf      # Clean-room sample structural centerline DXF plan
├── launcher/                      # Lightweight .NET 8 loopback desktop host
├── ARCHITECTURE.md                # Mathematical & algorithmic documentation
├── CONTRIBUTING.md                # Contribution guidelines
└── LICENSE                        # MIT License
```

---

## Contributing & Community

Contributions from structural engineers, computational mechanics researchers, and TypeScript/WebGL developers are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and [ARCHITECTURE.md](./ARCHITECTURE.md) before submitting pull requests.

## License

Released under the [MIT License](./LICENSE).
