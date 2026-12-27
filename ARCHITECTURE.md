# OpenRCC Clean-Room Numerical & CAD Architecture

This document details the clean-room mathematical formulations, topological CAD algorithms, and discrete optimization pipelines implemented in **OpenRCC**.

---

## 1. Coordinate System & Units

OpenRCC uses a right-handed 3D Cartesian coordinate system stored internally in **millimeters (`mm`)** and **Newtons (`N`) / MegaPascals (`MPa = N/mm²`)** inside the FEM stiffness assembly, converting display moments and shears cleanly to **`kN`** and **`kN·m`**:
- **`X` and `Z`**: Horizontal building plan axes (`mm`).
- **`Y`**: Vertical building elevation axis (`+Y` upward, `0 mm` foundation base).
- Each node $j$ carries 6 Degrees of Freedom:
  $$\mathbf{u}_j = [u_x, u_y, u_z, \theta_x, \theta_y, \theta_z]^T$$

---

## 2. 3D Space-Frame Finite Element Kernel (`src/engine/femSolver.ts`)

1. **Local $12 \times 12$ Member Stiffness & End-Release Condensation**:
   - Formulates axial ($EA/L$), torsional ($GJ/L$), and biaxial Euler-Bernoulli flexural ($12EI_z/L^3$, $12EI_y/L^3$) stiffness matrices with cracked-section modifiers per IS 1893:2016 Cl. 6.4.3.1 ($0.70 I_{\text{gross}}$ for columns/walls, $0.35 I_{\text{gross}}$ for beams).
   - Member end-releases (`releasesOrigin`, `releasesTerminal`) are condensed out analytically at the element level via Schur-complement static condensation ($\mathbf{K}_{cc} = \mathbf{K}_{aa} - \mathbf{K}_{ab}\mathbf{K}_{bb}^{-1}\mathbf{K}_{ba}$), preserving exact fixed-end force release redistribution ($\mathbf{f}_c = \mathbf{f}_a - \mathbf{K}_{ab}\mathbf{K}_{bb}^{-1}\mathbf{f}_b$).
2. **Banded Global Solver & 2nd-Order P-Delta Loop**:
   - Assembles global equations into a compact symmetric half-bandwidth `Float64Array` storage buffer and solves via banded Cholesky / LDL factorization.
   - When P-Delta is active, axial member forces $N$ from pass $k$ update geometric lateral stiffness terms ($\pm N/L$) across vertical members until displacement norm convergence ($< 0.2\%$).
3. **Dynamic Modal Response Spectrum Analysis (Jacobi + CQC)**:
   - Builds the condensed multi-storey horizontal shear/flexural mass-stiffness eigenproblem $\mathbf{K}\boldsymbol{\phi} = \omega^2 \mathbf{M}\boldsymbol{\phi}$, extracts natural periods $T_m$ and mode shapes via cyclic Jacobi rotations, evaluates IS 1893 design spectrum $S_a/g$, and combines modal responses using Der Kiureghian's **Complete Quadratic Combination (CQC)** cross-modal correlation coefficients $\rho_{ij}$ at $5\%$ damping.

---

## 3. Planar Half-Edge CAD Topology (`src/engine/cadOperations.ts` & `precisionCad.ts`)

- **Auto-Splitting Beam Insertion**: New beam segments compute parametric intersections against all co-elevation segments, splitting existing members and remapping tributary slab references and point-load distances proportionally.
- **Minimal Closed-Bay Face Detection**: Directed planar half-edges at elevation $Y$ are sorted radially around each joint; walking the next clockwise exterior turn extracts minimal bounded polygons and tests click containment via winding/ray-casting to instantiate floor slabs in 1 click.

---

## 4. Reinforced Concrete Strain-Compatibility & Discrete Optimization (`rccDesign.ts`, `structureOptimizer.ts`)

- **Biaxial Column $P\text{–}M_z\text{–}M_y$ Fiber Integration**: Integrates IS 456 Cl. 39.1 parabolic-rectangular concrete compressive stress blocks ($0 \le \varepsilon_c \le 0.0035$, pivot at $3D/7$ for $x_u > D$) and piece-wise Fe415/Fe500/Fe550 elasto-plastic rebar fibers across 40 depth strips to construct exact uniaxial interaction envelopes $(P_n, M_{nz1})$ and $(P_n, M_{ny1})$, checked via Bresler's load-contour equation:
  $$\left(\frac{M_{uz}}{M_{uz1}}\right)^{\alpha_n} + \left(\frac{M_{uy}}{M_{uy1}}\right)^{\alpha_n} \le 1.0$$
- **Coupled Multi-Pass Whole-Structure Optimizer**: Iteratively couples 3D Space-Frame FEM re-analysis (capturing stiffness redistribution as member dimensions change) with discrete modular catalog stepping, floor-wise shuttering span-bracket grouping, vertical column telescoping, and group-uniform IS 1786 TMT bar standardization.
