"""Test the built browser application, including the same-origin Python runtime."""

from playwright.sync_api import sync_playwright
from pathlib import Path
import os

base = os.environ.get("SCRN_BROWSER_URL", "http://127.0.0.1:8821")
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.getenv("SCRN_CHROMIUM"),
        args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    )
    ctx = browser.new_context(ignore_https_errors=True)
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: print("Error", e, flush=True))
    pg.on(
        "console",
        lambda e: (
            print("console", e.text[:240], flush=True) if e.type == "error" else None
        ),
    )
    pg.goto(base + "/ingest")
    pg.get_by_text("Load fictional bank A example").click()
    try:
        pg.get_by_text("1 candidate qualifies for review.").wait_for(timeout=60000)
    except Exception:
        print(pg.locator("body").inner_text())
        raise
    pg.get_by_role("button", name="Receipts", exact=False).click()
    pg.get_by_role("heading", name="Investigator case record").wait_for()
    second = ctx.new_page()
    second.goto(base + "/ingest")
    second.get_by_text("1 candidate qualifies for review.").wait_for(timeout=60000)
    second.get_by_role("button", name="Receipts", exact=False).click()
    second.get_by_role("heading", name="Investigator case record").wait_for()
    pg.get_by_label("Actor label").fill("Analyst One")
    pg.get_by_label("Analyst rationale").fill("Escalate this observed transfer chain for a partner check.")
    pg.get_by_role("button", name="Append review event").click()
    pg.get_by_text("Review event saved as revision 1.").wait_for()
    second.get_by_label("Actor label").fill("Analyst Two")
    second.get_by_label("Analyst rationale").fill("A stale analyst decision must be rejected.")
    second.get_by_role("button", name="Append review event").click()
    second.get_by_text("Another analyst saved a newer decision.", exact=False).wait_for()
    pg.reload()
    pg.get_by_text("1 candidate qualifies for review.").wait_for(timeout=60000)
    pg.get_by_role("button", name="Receipts", exact=False).click()
    pg.get_by_text("Analyst One", exact=False).wait_for()
    pg.get_by_role("heading", name="Investigator case record").wait_for()
    for _ in range(5):
        pg.get_by_role("button", name="Next", exact=True).click()
    pg.get_by_text("No cash-out is present in the disclosed records.").wait_for()
    pg.get_by_text("Add fictional bank B response").click()
    pg.get_by_text("0 records linked").wait_for()
    for _ in range(5):
        pg.get_by_role("button", name="Next", exact=True).click()
    assert "B-ATM-1" not in pg.locator("body").inner_text()
    pg.get_by_role("button", name="Next", exact=True).click()
    pg.get_by_text("540 seconds before cash-out.", exact=False).wait_for()
    pg.get_by_role("button", name="Previous", exact=True).click()
    assert "B-ATM-1" not in pg.locator("body").inner_text()
    pg.get_by_label("Queue policy").select_option("fixed")
    pg.get_by_text("9 candidates qualify for review.").wait_for()
    print(
        "Browser replay, bank boundary, partner rollback, lead time, and policy switch passed."
    )
    mixed = os.getenv("SCRN_MIXED_DEMO")
    if mixed:
        pg.get_by_label("Home bank").fill("070")
        pg.get_by_label("Source bank").fill("070")
        pg.locator("input[type=file]").set_input_files(mixed)
        pg.get_by_role("button", name="Import " + Path(mixed).name).click()
        pg.get_by_label("Queue policy").select_option("behavioral")
        pg.get_by_role("button", name="DEMO-RECEIPTS-1", exact=False).wait_for(
            timeout=60000
        )
        pg.get_by_role("button", name="DEMO-RECEIPTS-2", exact=False).wait_for()
        print(
            "Mixed IBM import:",
            pg.get_by_role("status").inner_text(),
            pg.get_by_text("candidates qualify for review.", exact=False).inner_text(),
        )
    pg.goto(base + "/")
    for section in ("Case queue", "Open case", "Typology lab", "Replay & evaluation", "Activity record", "Scenario room", "Operations desk"):
        pg.get_by_role("button", name=section, exact=True).first.click()
        assert pg.locator("main").inner_text().strip(), section
    pg.get_by_role("button", name="Context intelligence", exact=True).click()
    pg.get_by_role("button", name="Compare V1 / V2 / V3", exact=True).click()
    pg.get_by_text("Completed shadow evaluation for target.", exact=True).wait_for(timeout=60000)
    pg.get_by_text("Routine priority", exact=True).wait_for()
    pg.get_by_label("Synthetic scenario", exact=True).select_option("onward")
    pg.get_by_role("button", name="Compare V1 / V2 / V3", exact=True).click()
    pg.get_by_text("Human review", exact=True).wait_for(timeout=60000)
    pg.get_by_label("Synthetic scenario", exact=True).select_option("cold_start")
    pg.get_by_role("button", name="Compare V1 / V2 / V3", exact=True).click()
    pg.get_by_text("Abstain · insufficient history", exact=True).wait_for(timeout=60000)
    print("Every workbench section and V3 cashback / cash-out / cold-start browser flow passed.")
    browser.close()
