"""Regression tests for downloaded OSHA RAG, review-only model edges and web auth."""
import json
from pathlib import Path
import pytest

from crs.document_rag import OSHAIndex, parse_official_html, ingest
from crs.assistant import CRSAssistant
from crs_engine import CRSEngine


def _index(tmp_path):
    docs = [
        {"id": "shield", "citation": "1926.652(a)(1)", "chunk": 0,
         "parent": "1926.652", "source_url": "https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.652",
         "text": "Each employee in an excavation shall be protected from cave-ins by an adequate protective system."},
        {"id": "ladder", "citation": "1926.651(c)(2)", "chunk": 0,
         "parent": "1926.651", "source_url": "https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.651",
         "text": "A stairway, ladder, ramp or other safe means of egress shall be located in trench excavations four feet deep or more."},
    ]
    file = tmp_path / "osha_corpus.json"
    file.write_text(json.dumps({"source_pages": [{"citation": "1926.652"}, {"citation": "1926.651"}],
                                "retrieved_at": "2026-11-20T00:00:00+00:00",
                                "chunks": docs}), encoding="utf-8")
    return OSHAIndex(file)


def test_official_html_paragraphs_are_split_and_cited():
    html = "<html><main><div class='field--name-body'>" + "".join(
        f"<p>1926.652(a)({i})</p><p>Each excavation paragraph contains important cave-in protection obligations and facts {i}.</p>"
        for i in range(1, 6)) + "</div></main></html>"
    records = parse_official_html(
        html, "1926.652",
        "https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.652")
    assert len(records) == 5
    assert records[0]["citation"] == "1926.652(a)(1)"
    assert records[0]["sha256"]
    assert records[0]["source_url"].startswith("https://www.osha.gov/")


def test_official_ingestion_includes_content_hash_and_snapshot(tmp_path, monkeypatch):
    from crs import document_rag
    monkeypatch.setattr(document_rag, "SOURCES", {
        "1926.652": "https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.652"})
    html = "<html><main>" + "".join(
        f"<div>1926.652(a)({i})</div><div>Protective systems must cover workers and prevent cave-in exposure at sites {i}.</div>"
        for i in range(1, 6)) + "</main></html>"
    snapshot = ingest(tmp_path / "saved.json", fetch=lambda _: html)
    assert len(snapshot["source_pages"]) == 1
    index = OSHAIndex(tmp_path / "saved.json")
    assert index.status()["ready"] is True
    assert index.search("cave-in protective systems")["chunks"]


def test_retrieval_prefers_matching_egress_text(tmp_path):
    index = _index(tmp_path)
    hits = index.search("ladder egress trench")
    assert hits["mode"] == "osha_source_text"
    assert hits["chunks"][0]["citation"] == "1926.651(c)(2)"


def test_missing_documents_are_explicit(tmp_path):
    index = OSHAIndex(tmp_path / "missing.json")
    assert index.status()["ready"] is False
    result = index.search("trench egress ladder")
    assert result["mode"] == "curated_catalog_only"
    assert not result["chunks"]


def test_proposed_edges_are_persisted_and_flagged_on_revisions(tmp_path):
    index = _index(tmp_path)
    engine = CRSEngine(tmp_path / "test.sqlite3")

    def fake_llm(messages):
        content = json.loads(messages[-1]["content"])
        if "now 4 feet" in content["new_message"]:
            return {
                "conditions": {"depth_ft": 4},
                "conflicts": [], "answer": "Depth changed; reassess protections.",
                "status": "Pending Verification", "citations": ["1926.652(a)(1)"],
                "dependencies": [{"decision_id": "shield_coverage", "condition_key": "depth_ft",
                                  "citation": "1926.652(a)(1)"}],
                "decisions": [{"decision_id": "shield_coverage", "status": "requires_review",
                              "rationale": "Unverified worker coverage", "citations": ["1926.652(a)(1)"],
                              "condition_keys": ["depth_ft"]}],
            }
        return {
            "conditions": {"is_trench": True, "depth_ft": 6, "employees_exposed": True},
            "conflicts": [], "answer": "Protection and inspection need verification.",
            "status": "Insufficient Information", "citations": ["1926.652(a)(1)"],
            "dependencies": [{"decision_id": "shield_coverage", "condition_key": "depth_ft",
                              "citation": "1926.652(a)(1)"}],
            "decisions": [{"decision_id": "shield_coverage", "status": "requires_review",
                          "rationale": "Check shield coverage", "citations": ["1926.652(a)(1)"],
                          "condition_keys": ["depth_ft"]}],
        }

    assistant = CRSAssistant(engine, index=index, infer=fake_llm)
    first = assistant.analyze("Workers in a 6-foot trench need cave-in protection.")
    assert first["mode"] == "azure_openai"
    assert first["dependency_proposals"][0]["decision_id"] == "shield_coverage"
    sid = first["scenario"]["scenario_id"]
    assert assistant.graph(sid)["proposed_edges"][0]["review_status"] == "proposed"
    assert assistant.graph(sid)["candidate_decisions"][0]["evaluation_count"] == 1
    second = assistant.analyze("The trench is now 4 feet deep.", scenario_id=sid, expected_version=1)
    assert second["scenario"]["version"] == 2
    assert second["candidate_decisions_flagged"] == ["shield_coverage"]
    assert assistant.graph(sid)["candidate_decisions"][0]["evaluation_count"] == 2
    assert len(assistant.history(sid)) == 2
    assert engine.get(sid)["conditions"]["depth_ft"] == 4


def test_bad_model_fields_and_fake_citations_do_not_get_persisted(tmp_path):
    index = _index(tmp_path)
    engine = CRSEngine(tmp_path / "case.sqlite3")

    def malicious_llm(_):
        return {"conditions": {"depth_ft": 6, "confirmed_safe": True},
                "answer": "Approved for work", "status": "Approved",
                "citations": ["1926.999(fake)"],
                "dependencies": [{"decision_id": "fake", "condition_key": "confirmed_safe",
                                  "citation": "1926.999(fake)"}]}

    assistant = CRSAssistant(engine, index=index, infer=malicious_llm)
    response = assistant.analyze("6 foot trench")
    assert response["status"] == "Insufficient Information"
    assert "Requires Expert Review" in response["warnings"]
    assert "confirmed_safe" not in response["scenario"]["conditions"]
    assert not response["model_citations"]
    assert response["citation_attribution"] == "retrieval_only"
    assert not response["dependency_proposals"]
    assert any("Rejected" in w for w in response["warnings"])


def test_web_password_uses_cookie_and_csrf_not_browser_api_key(tmp_path, monkeypatch):
    from app import app
    monkeypatch.setenv("CRS_WEB_PASSWORD", "example-test-password")
    monkeypatch.setenv("CRS_DB_PATH", str(tmp_path / "web.sqlite3"))
    monkeypatch.delenv("CRS_DATABASE_URL", raising=False)
    monkeypatch.delenv("CRS_REQUIRE_DURABLE_DB", raising=False)
    monkeypatch.delenv("CRS_API_KEY", raising=False)
    old_secret = app.secret_key
    app.secret_key = "test-flask-signature-key"
    try:
        client = app.test_client()
        assert client.post("/api/crs/web/login", json={"password": "wrong"}).status_code == 403
        login = client.post("/api/crs/web/login", json={"password": "example-test-password"},
                            base_url="https://localhost")
        assert login.status_code == 200
        assert login.json["authenticated"] is True
        csrf = login.json["csrf_token"]
        assert client.get("/api/crs/web/session", base_url="https://localhost").json["authenticated"] is True
        endpoint = "/api/crs/scenarios"
        assert client.post(endpoint, json={"conditions": {"is_trench": True}},
                           base_url="https://localhost").status_code == 403
        got = client.post(endpoint, json={"conditions": {"is_trench": True}},
                          headers={"X-CSRF-Token": csrf}, base_url="https://localhost")
        assert got.status_code == 201
        assert got.json["version"] == 1
    finally:
        app.secret_key = old_secret


def test_cfr_2025_pdf_reference_is_versioned_and_page_linked():
    file = Path(__file__).parent / "crs/data/reference_2025/subpart_p_excerpt.json"
    saved = json.loads(file.read_text(encoding="utf-8"))
    assert saved["edition"] == "2025-07-01"
    assert saved["original_pdf_sha256"] == (
        "de3ec7f556ce02c7fe3089806b62773b84a3e2cf1ed9ecedc6e064da4f14a89c")
    assert len(saved["chunks"]) >= 60
    assert {c["citation"] for c in saved["chunks"]} >= {"1926.650", "1926.651", "1926.652"}
    assert all(c["pdf_page"] >= 337 and c["pdf_page"] <= 373 for c in saved["chunks"])
    assert all(c["edition"] == "2025-07-01" and c["source_type"] == "2025_pdf_reference"
               for c in saved["chunks"])
    assert 371 in saved["unindexed_graphics_pages"]


def test_model_omits_citations_but_shows_retrieved_passages_separately(tmp_path):
    index = _index(tmp_path)
    engine = CRSEngine(tmp_path / "citation.sqlite3")
    def without_cites(_):
        return {"conditions": {"depth_ft": 6, "is_trench": True},
                "answer": "Protection needs evaluation.",
                "status": "Requires Expert Review", "citations": []}
    response = CRSAssistant(engine, index=index, infer=without_cites).analyze(
        "Workers are inside a 6 foot trench without a protective system")
    assert response["mode"] == "azure_openai"
    assert response["retrieval_mode"] == "osha_source_text"
    assert response["citation_attribution"] == "retrieval_only"
    assert response["model_citations"] == []
    assert response["citations"]
    assert response["retrieved_osha"]
    assert response["cited_osha"]
    assert any("no verified citations" in warning for warning in response["warnings"])


def test_model_normalized_citation_and_unknown_citation_rejected(tmp_path):
    index = _index(tmp_path)
    engine = CRSEngine(tmp_path / "citation2.sqlite3")
    def cites(_):
        return {"conditions": {"depth_ft": 6},
                "answer": "Review required.", "status": "Pending Verification",
                "citations": ["29 CFR § 1926.652(a)(1)", "29 CFR 1926.999(z)"]}
    result = CRSAssistant(engine, index=index, infer=cites).analyze(
        "Trench cave-in protective system depth six feet")
    assert result["citation_attribution"] == "model_attributed"
    assert result["model_citations"] == ["1926.652(a)(1)"]
    assert "1926.999(z)" not in result["citations"]


def test_conflicted_model_depth_does_not_overwrite_factual_base(tmp_path):
    index = _index(tmp_path)
    engine = CRSEngine(tmp_path / "conflict.sqlite3")
    def fake(messages):
        text = json.loads(messages[-1]["content"])["new_message"]
        if "second report" in text.lower():
            return {"conditions": {"depth_ft": 4},
                    "conflicts": ["depth_ft conflicting witness reports"],
                    "answer": "Measurements conflict.", "status": "Pending Verification",
                    "citations": []}
        return {"conditions": {"depth_ft": 6}, "conflicts": [],
                "answer": "Depth reported at six feet.", "status": "Insufficient Information",
                "citations": []}
    assistant = CRSAssistant(engine, index=index, infer=fake)
    initial = assistant.analyze("First report: six feet of excavation depth")
    sid = initial["scenario"]["scenario_id"]
    changed = assistant.analyze(
        "Second report: depth was four feet", scenario_id=sid, expected_version=1)
    assert changed["scenario"]["version"] == 1
    assert changed["scenario"]["conditions"]["depth_ft"] == 6
    assert changed["conflicts"]

def test_workspace_directory_persists_and_isolates_branches(tmp_path, monkeypatch):
    from app import app
    monkeypatch.setenv("CRS_WEB_PASSWORD", "example-test-password")
    monkeypatch.setenv("CRS_DB_PATH", str(tmp_path / "workspaces.sqlite3"))
    monkeypatch.delenv("CRS_DATABASE_URL", raising=False)
    monkeypatch.delenv("CRS_REQUIRE_DURABLE_DB", raising=False)
    monkeypatch.setenv("CRS_API_KEY", "test-admin")
    monkeypatch.setattr(app, "secret_key", "test-secret")
    url = "https://localhost"
    path = "/api/crs/web/assessments"
    first, second = app.test_client(), app.test_client()

    def login(client):
        r = client.post("/api/crs/web/login", json={"password": "example-test-password"}, base_url=url)
        assert r.status_code == 200
        return {"X-CSRF-Token": r.json["csrf_token"]}

    h1, h2 = login(first), login(second)
    assert first.post(path, json={"scope": "actual", "name": "Case A"}, base_url=url).status_code == 403
    created = first.post(path, json={"scope": "actual", "name": "Case A"}, headers=h1, base_url=url)
    assert created.status_code == 201
    sid = created.json["scenario_id"]
    assert created.json["conditions"] == {}
    assert first.get(path, base_url=url).json[0]["scenario_id"] == sid
    assert second.get(path, base_url=url).json == []
    assert second.get("/api/crs/scenarios/"+sid, base_url=url).status_code == 404
    assert second.post("/api/crs/assistant", json={"scenario_id": sid, "text": "test", "expected_version": 1}, headers=h2, base_url=url).status_code == 404
    assert second.post("/api/crs/scenarios/"+sid+"/branches", json={"name": "stolen"}, headers=h2, base_url=url).status_code == 404
    branch = first.post("/api/crs/scenarios/"+sid+"/branches", json={"name": "what-if", "scope": "hypothetical"}, headers=h1, base_url=url)
    assert branch.status_code == 201
    assert first.get(path, base_url=url).json[0]["scope"] == "hypothetical"
    assert first.post("/api/crs/web/logout", json={}, headers=h1, base_url=url).status_code == 200
    assert first.get(path, base_url=url).status_code == 403
    login(first)
    assert len(first.get(path, base_url=url).json) == 2
    proposed = second.post(path, json={"scope": "proposed", "name": "Plan"}, headers=h2, base_url=url)
    assert proposed.status_code == 201
    assert proposed.json["branch"].startswith("proposed-")
    proposed_sid = proposed.json["scenario_id"]
    assert second.get("/api/crs/scenarios/"+proposed_sid, base_url=url).status_code == 404
    assert second.get("/api/crs/scenarios/"+proposed_sid+"?branch="+proposed.json["branch"], base_url=url).status_code == 200
    assert second.get("/api/crs/scenarios/"+proposed_sid+"?branch=base", json={"branch": proposed.json["branch"]}, base_url=url).status_code == 404
    assert first.get("/api/crs/scenarios/"+proposed_sid+"?branch="+proposed.json["branch"], base_url=url).status_code == 404
    assert first.get("/api/crs/scenarios/"+sid, headers={"Authorization": "Bearer test-admin"}, base_url=url).status_code == 200
