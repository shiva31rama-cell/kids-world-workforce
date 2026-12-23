# External architecture and engineering references

This repository borrows design principles, not unreviewed source code, from established public-sector and open-source systems. The goal is a smaller, branch-scoped workforce application with clear approvals and a defensible audit trail.

## Patterns adopted

- **India eGov DIGIT:** mobile-first service delivery, open API boundaries, multi-tenant separation, reusable React UI patterns and localization. The DIGIT Frontend repository is MIT-licensed; its license applies to that project, not automatically to code copied from other repositories.
- **Frappe HR:** employee lifecycle, shift-aware attendance, leave requests, advances and payroll as connected but distinct modules. Frappe HR is GPL-3.0; no source code is copied into this project.
- **OpenCRVS:** case-style workflow states, explicit review actions, actor attribution and auditable transitions. OpenCRVS describes its code as MPL-2.0 licensed.
- **MOSIP:** modular, API-first architecture and privacy/security-by-design for identity-related processing. Its identity-platform controls are references for design discipline, not a claim that this workforce app is a certified identity system.
- **NIST SP 800-63A-4:** biometric systems should be measured using false-match and false-non-match rates across relevant demographic groups; automated 1:N identification should retain human review for possible false positive matches. These are engineering benchmarks, not a claim of legal applicability to Kids World.

## How those principles map to this application

- Branch ID is resolved on the server for employee sessions; Admin branch selection is validated against active branch records.
- Approval flows store status, reviewer, review timestamp, reason and before/after details.
- Requests cannot directly modify sensitive employee fields or attendance records until an authorized Admin reviews them.
- Face matching remains candidate identification support, not proof of identity. A human operator must confirm before attendance is saved.
- Biometric enrollment data is encrypted at rest in D1 and reference images are stored in private R2. Live camera frames are processed on the device; the app must still disclose its retained templates and reference samples to employees.
- GPS coordinates are checked server-side against each branch's own pin and radius. Browser permission, an HTTPS secure context and branch pin configuration are separate requirements.

## Licensing and compliance boundaries

No source code from these projects is copied by this change. Before importing any implementation, review its exact repository license, dependency licenses, model-weight license, attribution requirements and reciprocal-license obligations.

India's Digital Personal Data Protection Act, 2023 and the Digital Personal Data Protection Rules, 2025 are relevant to employee personal data. The Rules provide phased commencement. This document is not legal advice and does not certify compliance; before production handover, the business must approve the employee privacy notice, processing basis, consent/notice language where applicable, retention/deletion schedule, grievance contact and data-subject request procedure with qualified advice.

## Source links

- DIGIT Frontend (MIT): https://github.com/egovernments/DIGIT-Frontend
- DIGIT Urban Stack: https://github.com/egovernments/DIGIT
- Frappe HR (GPL-3.0): https://github.com/frappe/hrms
- OpenCRVS (MPL-2.0): https://www.opencrvs.org/product/faqs
- MOSIP documentation: https://github.com/mosip/documentation
- NIST SP 800-63A-4: https://pages.nist.gov/800-63-4/sp800-63a.html
- MeitY DPDP Rules, 2025 Gazette publication: https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf
