# CRS-RAG conference interface

The three-column research interface follows the supplied V2 prototype: assessment navigation, conversation, and Safety Decision Tracker. It uses the existing authenticated Flask endpoints; there is no scripted inference or reporting module.

The tracker displays the backend's four research statuses, task findings, reassessed and preserved findings, retired decisions and unresolved checks. A decision reassessed with an unchanged status is not preserved. Retrieved sources without verified attribution are not presented as supporting citations.

Actual, proposed and hypothetical assessments use isolated server scenarios or server-side branches. A new branch inherits facts, but does not display an inherited overall approval before its own assessment. The technical dialog retains the corpus, model, source explorer, raw response, rule diagnostics, dependency graph and version history.

The assessment directory is stored in the existing SQL database and scoped to an opaque persistent HttpOnly Secure SameSite=Strict browser-workspace cookie. Authentication is still required; the browser cookie is not an individual identity or a replacement for a real identity provider. Browser scenario reads and updates require ownership of the exact scenario/branch. Bearer-key research evaluation remains separate. History survives reloads and sign-out/sign-in in the same browser profile; clearing the workspace cookie or switching devices loses discovery. Legacy unowned scenarios remain accessible to authorized bearer-key researchers, not automatically imported into the browser workspace. Do not expose sensitive real-site reports in the shared-password research preview.

Run the existing Flask service and configure its research authentication and database. The browser uses same-origin requests and CSRF protection. Run `node --test prompt-web/app.test.js` for tracker/citation logic tests and the existing Python regression suite for backend behavior. The fixed July 2025 annual corpus and decision engine are unchanged.
