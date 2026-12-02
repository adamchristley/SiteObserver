"""Chromium smoke test against the real Flask API with synthetic reports only."""
import os
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server


def main():
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["CRS_DB_PATH"] = str(Path(tmp) / "browser.sqlite3")
        os.environ["CRS_WEB_PASSWORD"] = "local-test-password"
        os.environ["CRS_WEB_SESSION_KEY"] = "local-only-browser-test-session-signature"
        for key in ("CRS_DATABASE_URL", "CRS_REQUIRE_DURABLE_DB", "CRS_API_KEY",
                    "AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_DEPLOYMENT"):
            os.environ.pop(key, None)
        from app import app
        # Loopback only; the deployed application retains Secure cookies.
        app.config["SESSION_COOKIE_SECURE"] = False
        server = make_server("127.0.0.1", 0, app)
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch()
                context = browser.new_context(viewport={"width": 1200, "height": 900})
                page = context.new_page()
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                base = f"http://localhost:{server.server_port}"
                page.goto(base)
                expect(page.locator("#login-form")).to_be_visible()
                page.locator("#password").fill("local-test-password")
                page.locator("#login-form button").click()
                expect(page.locator("#workspace")).to_be_visible()
                expect(page.locator("#send")).to_be_enabled()
                expect(page.locator("#current-status")).to_have_text("Not assessed")
                page.locator("#message").fill("Workers are inside a six-foot trench without a protective system. Soil is not stable rock.")
                page.locator("#send").click()
                expect(page.locator(".chat-bubble.assistant")).to_have_count(1, timeout=20000)
                expect(page.locator("#current-status")).to_contain_text("Not Approved")
                expect(page.locator("#send")).to_be_enabled()
                page.locator("#message").fill("Correction: the trench is now 4 feet deep.")
                page.locator("#send").click()
                expect(page.locator(".chat-bubble.assistant")).to_have_count(2, timeout=20000)
                expect(page.locator("#send")).to_be_enabled()
                expect(page.locator("#change-summary")).to_contain_text("Reassessed")
                assert not errors, errors
                out = Path("browser-artifacts")
                out.mkdir(exist_ok=True)
                page.screenshot(path=str(out / "desktop.png"), full_page=True)
                page.set_viewport_size({"width": 390, "height": 844})
                page.screenshot(path=str(out / "mobile.png"), full_page=True)
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                page.set_viewport_size({"width": 1200, "height": 900})
                page.reload()
                expect(page.locator(".chat-bubble.assistant")).to_have_count(2, timeout=20000)
                expect(page.locator("#send")).to_be_enabled()
                page.locator("#scope").select_option("hypothetical")
                expect(page.locator("#current-status")).to_have_text("Not assessed")
                expect(page.locator("#send")).to_be_enabled()
                expect(page.locator("#assessment-history button")).to_have_count(1)
                page.locator("#scope").select_option("actual")
                expect(page.locator(".chat-bubble.assistant")).to_have_count(2)
                expect(page.locator("#logout")).to_be_enabled()
                page.locator("#logout").click()
                expect(page.locator("#login-form")).to_be_visible()
                page.locator("#password").fill("local-test-password")
                page.locator("#login-form button").click()
                expect(page.locator("#assessment-history button")).to_have_count(1, timeout=20000)
                expect(page.locator("#send")).to_be_enabled()
                page.locator("#settings").click()
                expect(page.locator("#research")).to_be_visible()
                page.locator("#research .close").click()
                assert not errors, errors
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
