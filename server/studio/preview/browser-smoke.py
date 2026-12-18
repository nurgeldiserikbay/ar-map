"""Actual browser acceptance against disposable preview. Secrets enter via stdin only."""
import hashlib
import json
import struct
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
            expect(page.locator("#rollback-submit")).to_be_disabled()
            expect(page.locator("#revision-options")).to_be_disabled()
            expect(page.locator("#rollback-target")).to_have_value("")
        def notice(text):
            expect(page.locator("#notice")).to_contain_text(text)
        def api(actor, path, method="GET", data=None, content_type="application/json"):
            url = cfg["origin"] + "/v1/spaces/" + cfg["space"] + "/maps/" + cfg["map"] + path
            return context.request.fetch(url, method=method, data=data,
                headers={"authorization": "Bearer " + cfg["tokens"][actor], "content-type": content_type})
        page.goto(cfg["ui"])
        step = "owner assign"
        connect("owner")
        expect(page.locator("#rollback-submit")).to_be_disabled()
        page.locator("#load-history").click()
        notice("No map published yet")
        expect(page.locator("#revision-options")).to_be_disabled()
        page.locator("#refresh-head").click()
        notice("HTTP 404")
        expect(page.locator("#rollback-submit")).to_be_disabled()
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
        step = "current head and replacement capture"
        first = api("owner", "/head")
        assert first.status == 200
        first_revision = first.headers["x-map-revision"]
        assert first.headers["x-map-generation"] == "1"
        page.locator("#refresh-head").click()
        notice("Current head loaded")
        expect(page.locator("#rollback-head")).to_contain_text(first_revision + " · generation 1")
        page.locator("#rollback-target").fill(first_revision)
        page.locator("#rollback-submit").click()
        notice("Enter a different")
        # Create a second fabricated capture against the published revision using real API.
        task = {"taskId": "replacement-task", "assigneeId": "worker", "frameId": "frame",
                "baseRevision": first_revision, "generation": 1}
        assert api("owner", "/studio/tasks", "POST", task).status == 201
        draft = first.json()
        draft["baseRevision"] = first_revision
        draft["landmarks"][0]["position"][0] += 0.1
        raw = json.dumps(draft, separators=(",", ":")).encode()
        manifest = {"schema": 1, "captureId": "replacement-capture", "taskId": task["taskId"],
                    "spaceId": cfg["space"], "mapId": cfg["map"], "frameId": "frame",
                    "baseRevision": first_revision, "generation": 1,
                    "mapSha256": hashlib.sha256(raw).hexdigest(), "platform": "web", "provider": "marker",
                    "buildId": "fabricated-preview-fixture", "durationMs": 1000,
                    "quality": {"frames": 1, "trackingFrames": 0, "landmarks": 40,
                                "coverage": None, "positionSigmaM": None, "calibrated": False}}
        encoded = json.dumps(manifest, separators=(",", ":")).encode()
        receipt = api("worker", "/studio/tasks/replacement-task/capture", "POST",
                      struct.pack(">I", len(encoded)) + encoded + raw, "application/octet-stream")
        assert receipt.status == 202
        replacement = receipt.json()["candidateId"]
        disconnect()
        step = "review and publish replacement"
        connect("reviewer")
        page.locator("#queue").click()
        page.locator("#queue-list .record").filter(has_text="replacement-task").get_by_role("button", name="Inspect").click()
        expect(page.locator("#accept")).to_be_enabled()
        page.locator("#accept").click()
        notice("Accepted, not published")
        disconnect()
        connect("owner")
        page.locator("#refresh-head").click()
        notice("Current head loaded")
        page.locator("#publish-id").fill(replacement)
        page.locator("#publish-revision").fill(first_revision)
        page.locator("#publish-generation").fill("1")
        page.locator("#publish").get_by_role("button", name="Publish explicitly").click()
        notice("Published revision")
        expect(page.locator("#rollback-submit")).to_be_disabled()
        second = api("owner", "/head")
        assert second.status == 200 and second.headers["x-map-generation"] == "2"
        second_revision = second.headers["x-map-revision"]
        assert second_revision != first_revision
        disconnect()
        step = "reviewer cannot read history or roll back"
        connect("reviewer")
        page.locator("#load-history").click()
        notice("HTTP 403")
        expect(page.locator("#revision-options")).to_be_disabled()
        page.locator("#refresh-head").click()
        notice("Current head loaded")
        page.locator("#rollback-target").fill(first_revision)
        page.locator("#rollback-submit").click()
        notice("HTTP 403")
        expect(page.locator("#rollback-submit")).to_be_disabled()
        disconnect()
        step = "owner selects historical revision and rolls back"
        connect("owner")
        page.locator("#load-history").click()
        notice("Revision history loaded")
        expect(page.locator("#rollback-head")).to_contain_text(second_revision + " · generation 2")
        expect(page.locator("#revision-options option")).to_have_count(2)
        page.locator("#revision-options").select_option(first_revision)
        expect(page.locator("#rollback-target")).to_have_value(first_revision)
        page.locator("#rollback-submit").click()
        notice("Rolled back to revision " + first_revision + " · generation 3")
        expect(page.locator("#rollback-submit")).to_be_disabled()
        expect(page.locator("#rollback-target")).to_have_value("")
        page.locator("#load-history").click()
        notice("Revision history loaded")
        expect(page.locator("#rollback-head")).to_contain_text(first_revision + " · generation 3")
        expect(page.locator("#revision-options option")).to_have_count(1)
        expect(page.locator("#rollback-submit")).to_be_disabled()
        disconnect()
        assert not errors, "Browser page errors"
        assert page.evaluate("localStorage.length === 0 && sessionStorage.length === 0")
        browser.close()
    print("STUDIO_BROWSER_ACCEPTANCE_OK")
except Exception:
    # Never dump Playwright locators, request bodies, traces or temporary session tokens.
    print("STUDIO_BROWSER_ACCEPTANCE_FAILED: " + step, file=sys.stderr)
    sys.exit(1)
