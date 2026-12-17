"""Actual browser acceptance against disposable preview. Secrets enter via stdin only."""
import json
import sys
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
step = "launch"
try:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        page.set_default_timeout(10000)
        errors = []
        page.on("pageerror", lambda error: errors.append(True))
        page.on("dialog", lambda dialog: dialog.accept())
        def connect(actor):
            page.locator("#origin").fill(cfg["origin"])
            page.locator("#token").fill(cfg["tokens"][actor])
            page.locator("#space").fill(cfg["space"])
            page.locator("#map").fill(cfg["map"])
            page.locator("#connect button[type=submit], #connect button:not([type])").first.click()
            expect(page.locator("#workspace")).to_be_visible()
            expect(page.locator("#token")).to_have_value("")
        def disconnect():
            page.locator("#disconnect").click()
            expect(page.locator("#workspace")).to_be_hidden()
            expect(page.locator("#workers-list")).to_be_empty()
            expect(page.locator("#quality-device")).to_be_empty()
            expect(page.locator("#accept")).to_be_disabled()
        def notice(text):
            expect(page.locator("#notice")).to_contain_text(text)
        page.goto(cfg["ui"])
        step = "owner assign"
        connect("owner")
        page.locator("#workers").click()
        notice("Loaded 3 eligible staff")
        page.locator("#workers-list .record").filter(has_text="worker · contributor").get_by_role("button", name="Select").click()
        expect(page.locator("#assignee")).to_have_value("worker")
        page.locator("#task").fill("browser-task")
        page.locator("#frame").fill("frame")
        page.locator("#assign").get_by_role("button", name="Assign task").click()
        notice("Task assigned: browser-task")
        page.locator("#all").click()
        expect(page.locator("#all-list")).to_contain_text("browser-task")
        disconnect()
        step = "worker access"
        connect("worker")
        page.locator("#mine").click()
        expect(page.locator("#mine-list")).to_contain_text("browser-task")
        page.locator("#workers").click()
        notice("HTTP 403")
        expect(page.locator("#workers-list")).to_be_empty()
        disconnect()
        step = "independent review"
        connect("reviewer")
        page.locator("#queue").click()
        page.locator("#queue-list .record").filter(has_text="demo-task").get_by_role("button", name="Inspect").click()
        expect(page.locator("#preview")).to_be_visible()
        expect(page.locator("#quality")).to_be_visible()
        expect(page.locator("#quality-device")).to_contain_text("Unknown")
        expect(page.locator("#stats")).to_contain_text("40 landmarks")
        expect(page.locator("#accept")).to_be_enabled()
        page.locator("#view-top").click()
        page.locator("#zoom").fill("2")
        expect(page.locator("#zoom")).to_have_value("2")
        page.locator("#view-front").click()
        expect(page.locator("#zoom")).to_have_value("1")
        page.set_viewport_size({"width": 390, "height": 844})
        expect(page.locator("#preview")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator("#accept").click()
        notice("Accepted, not published")
        expect(page.locator("#quality")).to_be_hidden()
        disconnect()
        step = "owner publish"
        connect("owner")
        page.locator("#publish-id").fill(cfg["candidate"])
        page.locator("#publish-revision").fill("")
        page.locator("#publish-generation").fill("0")
        page.locator("#publish").get_by_role("button", name="Publish explicitly").click()
        notice("Published revision")
        page.locator("#all").click()
        expect(page.locator("#all-list .record").filter(has_text="demo-task")).to_contain_text("published")
        page.locator("#all-list .record").filter(has_text="browser-task").get_by_role("button", name="Select to cancel").click()
        page.locator("#cancel").get_by_role("button", name="Cancel task").click()
        notice("Cancellation recorded")
        disconnect()
        assert not errors, "Browser page errors"
        assert page.evaluate("localStorage.length === 0 && sessionStorage.length === 0")
        browser.close()
    print("STUDIO_BROWSER_ACCEPTANCE_OK")
except Exception:
    # Never dump Playwright locators, request bodies, traces or temporary session tokens.
    print("STUDIO_BROWSER_ACCEPTANCE_FAILED: " + step, file=sys.stderr)
    sys.exit(1)
