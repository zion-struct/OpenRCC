# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.0.x   | :white_check_mark: |

## Security Architecture Notes

- **Client-Side Execution**: OpenRCC executes all `.DXF` parsing, `.openrcc.json` project loading, 3D FEM matrix solving, and HTML/DXF report generation locally in memory with zero external telemetry or third-party cloud uploads.
- **Desktop Host Isolation**: The optional `.NET 8` desktop host binds strictly to loopback (`127.0.0.1`) and enforces canonical path-prefix validation on static asset serving.

## Reporting a Vulnerability

If you discover a security vulnerability (such as XSS in custom report templates, malformed `.DXF` denial-of-service, or path traversal), please report it privately via **GitHub Private Vulnerability Reporting** on the repository's **Security** tab rather than opening a public issue. We aim to triage reports within 72 hours.
