# Contributing to OpenRCC

Thank you for your interest in contributing to **OpenRCC**! We welcome contributions across structural mechanics, international design codes (IS, ACI, Eurocode 2), CAD tooling, visualization, and documentation.

## Development Workflow

1. **Fork & Clone** the repository.
2. **Install Dependencies**:
   ```bash
   npm install
   ```
3. **Run Verification Checks Before Submitting a PR**:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

## Engineering & Clean-Room Standards

- **100% Clean-Room Implementations**: All structural mechanics equations, code checks, CAD geometry routines, and sample files must be authored from published engineering textbooks, academic papers, or public national design standards (e.g., IS 456:2000, IS 1893:2016, IS 13920:2016, IS 875:2015). Never copy proprietary code or assets.
- **Analytical Verification Tests**: New solver features or design clauses must include deterministic unit tests in `src/__tests__/structuralVerification.test.ts` checked against closed-form analytical benchmarks (e.g., $-wL^2/12$, $+wL^2/8$, $5wL^4/384EI$, equilibrium $\sum F = 0$).
- **Constructable Site Detailing**: Any automated sizing or reinforcement routine must output modular formwork dimensions, standard market rebar diameters, and practical site spacings.
