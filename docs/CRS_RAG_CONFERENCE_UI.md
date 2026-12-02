# CRS-RAG conference interface

The three-column research interface follows the supplied V2 prototype: assessment navigation, conversation, and Safety Decision Tracker. It uses the existing authenticated Flask endpoints; there is no scripted inference or reporting module.

The tracker displays the backend's four research statuses, task findings, reassessed and preserved findings, retired decisions and unresolved checks. A decision reassessed with an unchanged status is not preserved. Retrieved sources without verified attribution are not presented as supporting citations.

Actual, proposed and hypothetical assessments use isolated server scenarios or server-side branches. A new branch inherits facts, but does not display an inherited overall approval before its own assessment. The technical dialog retains the corpus, model, source explorer, raw response, rule diagnostics, dependency graph and version history.

The assessment sidebar remembers opaque server scenario/branch identifiers and scope in sessionStorage for reloads in the same browser tab. It does not store site report text or decisions in browser storage; those are loaded from the authenticated PostgreSQL/SQLite endpoints. Signing out clears the tab-local index. A server-side, user-isolated cross-session assessment directory is a future enhancement; this shared-password research preview does not have per-user identity.

Run the existing Flask service and configure its research authentication and database. The browser uses same-origin requests and CSRF protection. Run `node --test prompt-web/app.test.js` for tracker/citation logic tests and the existing Python regression suite for backend behavior. The fixed July 2025 annual corpus and decision engine are unchanged.
