"""Contract, WebView compatibility, asset integrity, and JS test suite for LepasCard v2."""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

REPO = Path(__file__).resolve().parent.parent
LOVELACE_DIR = REPO / "custom_components" / "lepas" / "lovelace"
CARD_JS = LOVELACE_DIR / "lepas-card.js"
SUMMARY_CARD_JS = LOVELACE_DIR / "lepas-summary-card.js"
CARD_TEST_MJS = REPO / "tests" / "lepas_card.test.mjs"
SUMMARY_CARD_TEST_MJS = REPO / "tests" / "lepas_summary_card.test.mjs"

HERO_PNGS = (
    "lepas-hero.png",
    "lepas-hero-grey.png",
    "lepas-hero-teal.png",
    "lepas-hero-violet.png",
    "lepas-hero-black.png",
    "lepas-hero-white.png",
)
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def _require_node_20() -> str:
    node = shutil.which("node")
    if not node:
        pytest.fail("Node.js >= 20 is required to verify lepas-card.js, but `node` was not found in PATH.")
    res = subprocess.run([node, "-v"], capture_output=True, text=True, check=False)
    if res.returncode != 0:
        pytest.fail(f"Failed to query Node.js version: {res.stderr.strip()}")
    raw = res.stdout.strip().lstrip("v")
    major = int(raw.split(".", 1)[0]) if raw else 0
    if major < 20:
        pytest.fail(f"Node.js >= 20 is required to run Lovelace card tests, found v{raw}.")
    return node


def test_node_syntax_and_no_top_level_esm_in_card_js() -> None:
    """Verify node --check passes (CJS parse) and no top-level import/export exists for all cards."""
    node = _require_node_20()
    for card_path in (CARD_JS, SUMMARY_CARD_JS):
        assert card_path.is_file(), f"Missing card file: {card_path}"

        res = subprocess.run([node, "--check", str(card_path)], capture_output=True, text=True, check=False)
        assert res.returncode == 0, f"node --check failed for {card_path.name}:\n{res.stderr}\n{res.stdout}"

        source = card_path.read_text(encoding="utf-8")
        no_comments = re.sub(r"/\*[\s\S]*?\*/", "", source)
        no_comments = re.sub(r"^\s*//.*$", "", no_comments, flags=re.MULTILINE)
        assert not re.search(r"^\s*(?:import|export)\b", no_comments, flags=re.MULTILINE), (
            f"{card_path.name} must have zero top-level import/export statements so node --check passes."
        )


def test_no_optional_chaining_or_nullish_coalescing_ci_guard() -> None:
    """Enforce exact .github/workflows/card.yml rule and zero occurrences anywhere in both cards."""
    node = _require_node_20()
    ci_script = """
      const fs = require("fs");
      const f = process.argv[1];
      const code = fs.readFileSync(f, "utf8")
        .replace(/\\/\\*[\\s\\S]*?\\*\\//g, "")
        .replace(/^\\s*\\/\\/.*$/gm, "");
      const m = code.match(/\\?\\.[A-Za-z0-9_$([]|\\?\\?/);
      if (m) { console.error(m[0]); process.exit(1); }
    """
    for card_path in (CARD_JS, SUMMARY_CARD_JS):
        source = card_path.read_text(encoding="utf-8")
        res = subprocess.run([node, "-e", ci_script, str(card_path)], capture_output=True, text=True, check=False)
        assert res.returncode == 0, (
            f"Optional chaining / nullish coalescing found by card.yml CI guard in {card_path.name}: {res.stderr.strip()}"
        )

        # Strict check anywhere in file (including comments, strings, regexes)
        assert "?." not in source, f"Token '?.' must not appear anywhere in {card_path.name}"
        assert "??" not in source, f"Token '??' must not appear anywhere in {card_path.name}"


def test_lepas_card_node_unit_suite() -> None:
    """Execute the full Node 20+ DOM unit & behavior test suite for LepasCard and LepasCardEditor."""
    node = _require_node_20()
    assert CARD_TEST_MJS.is_file(), f"Missing JS test file: {CARD_TEST_MJS}"

    res = subprocess.run(
        [node, "--test", str(CARD_TEST_MJS)],
        cwd=str(REPO),
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, (
        f"node --test {CARD_TEST_MJS.name} failed (exit {res.returncode}):\n"
        f"STDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
    )


def test_lepas_summary_card_node_unit_suite() -> None:
    """Execute the Node 20+ DOM unit & behavior test suite for LepasSummaryCard and its editor."""
    node = _require_node_20()
    assert SUMMARY_CARD_TEST_MJS.is_file(), f"Missing JS test file: {SUMMARY_CARD_TEST_MJS}"

    res = subprocess.run(
        [node, "--test", str(SUMMARY_CARD_TEST_MJS)],
        cwd=str(REPO),
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, (
        f"node --test {SUMMARY_CARD_TEST_MJS.name} failed (exit {res.returncode}):\n"
        f"STDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
    )


def test_async_register_card_registers_both_lovelace_cards(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify _async_register_card registers static paths and both Lovelace card URLs."""
    import homeassistant.components.frontend as ha_frontend
    import homeassistant.loader as ha_loader

    from custom_components.lepas import _async_register_card

    manifest = json.loads((REPO / "custom_components" / "lepas" / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]

    added_urls: list[tuple[object, str]] = []
    monkeypatch.setattr(ha_frontend, "add_extra_js_url", lambda hass, url: added_urls.append((hass, url)))
    monkeypatch.setattr(
        ha_loader,
        "async_get_integration",
        AsyncMock(return_value=SimpleNamespace(version=version)),
    )

    static_mock = AsyncMock()
    fake_hass = SimpleNamespace(data={}, http=SimpleNamespace(async_register_static_paths=static_mock))

    asyncio.run(_async_register_card(fake_hass))

    assert static_mock.await_count == 1
    assert fake_hass.data["lepas_card"] is True
    assert added_urls == [
        (fake_hass, f"/lepas_card/lepas-card.js?v={version}"),
        (fake_hass, f"/lepas_card/lepas-summary-card.js?v={version}"),
    ]

    asyncio.run(_async_register_card(fake_hass))
    assert len(added_urls) == 2


def test_summary_card_version_design_tokens_and_antibodies() -> None:
    """Verify cache-busting query, AB-LEP-008, CSS containment, and Matte Titanium tokens on summary card."""
    source = SUMMARY_CARD_JS.read_text(encoding="utf-8")
    manifest = json.loads((REPO / "custom_components" / "lepas" / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]

    assert re.search(rf"\?v={re.escape(version)}\b", source), (
        f"Expected ?v={version} cache-busting query in lepas-summary-card.js"
    )
    assert re.search(r"\?v=\d+\.\d+\.\d+\b", source), "Expected semver ?v=X.Y.Z query in lepas-summary-card.js"
    assert not re.search(r"customCards\.push\(\{[^}]*type:\s*[\"']custom:", source), (
        "AB-LEP-008 violation: window.customCards entry must not use 'custom:' prefix"
    )
    assert 'type: "lepas-summary-card"' in source, (
        "window.customCards must register type: 'lepas-summary-card' (no custom: prefix)"
    )
    assert ":host-context" not in source, "lepas-summary-card.js must NOT use :host-context()"
    assert "container-type: inline-size" in source, (
        "lepas-summary-card.js must declare container-type: inline-size"
    )

    source_upper = source.upper()
    assert "#00D2FF" not in source_upper, "lepas-summary-card.js must NOT contain neon cyan #00D2FF"
    for token in (
        "#111317",
        "#181B20",
        "#21252C",
        "#F3F4F6",
        "#9CA3AF",
        "#34D399",
        "#60A5FA",
        "#F59E0B",
        "#EF4444",
    ):
        assert token.upper() in source_upper, f"Missing Matte Titanium token {token} in lepas-summary-card.js"

    assert 'closedby="any"' in source
    assert "showModal()" in source
    assert 'role="dialog"' not in source
    assert "aria-modal" not in source


def test_hero_png_assets_exist_valid_and_tracked() -> None:
    """Verify all 6 Lepas L8 hero PNGs exist, have valid PNG magic bytes, and are git-tracked."""
    tracked: set[str] | None = None
    if os.path.exists(REPO / ".git"):
        ls_res = subprocess.run(
            ["git", "-C", str(REPO), "ls-files", "custom_components/lepas/lovelace/"],
            capture_output=True,
            text=True,
            check=True,
        )
        tracked = {line.strip() for line in ls_res.stdout.splitlines() if line.strip()}

    for filename in HERO_PNGS:
        path = LOVELACE_DIR / filename
        assert path.is_file(), f"Missing hero PNG asset: {path}"
        with path.open("rb") as fh:
            header = fh.read(len(PNG_MAGIC))
        assert header == PNG_MAGIC, f"Invalid PNG magic bytes in {path}: {header!r}"
        if tracked is not None:
            rel = f"custom_components/lepas/lovelace/{filename}"
            assert rel in tracked, f"Hero PNG asset is not tracked by git: {rel}"


def test_card_version_and_matte_titanium_design_tokens() -> None:
    """Verify cache-busting query matches manifest.json, customCards tag, and Matte Titanium OEM tokens."""
    source = CARD_JS.read_text(encoding="utf-8")
    manifest = json.loads((REPO / "custom_components" / "lepas" / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]

    assert re.search(rf"\?v={re.escape(version)}\b", source), (
        f"Expected ?v={version} cache-busting query in lepas-card.js"
    )
    assert re.search(r"\?v=\d+\.\d+\.\d+\b", source), "Expected semver ?v=X.Y.Z query in lepas-card.js"
    assert 'type: "lepas-card"' in source, "window.customCards must register type: 'lepas-card' (no custom: prefix)"
    assert "lepas-stats-card" not in source, "lepas-stats-card must be completely removed from lepas-card.js"
    assert ":host-context" not in source, "lepas-card.js must NOT use :host-context()"
    assert "container-type: inline-size" in source, "lepas-card.js must declare container-type: inline-size"

    source_upper = source.upper()
    assert "#00D2FF" not in source_upper, "lepas-card.js must NOT contain neon cyan #00D2FF"

    required_tokens = [
        "#111317",
        "#181B20",
        "#21252C",
        "#F3F4F6",
        "#34D399",
        "#60A5FA",
        "#F59E0B",
        "#EF4444",
    ]
    for token in required_tokens:
        assert token.upper() in source_upper, f"Missing Matte Titanium token {token} in lepas-card.js"


def test_independent_duration_labels_and_bindings() -> None:
    """Verify separate climate/comfort vs departure pre-heating duration selectors and I18N labels."""
    source = CARD_JS.read_text(encoding="utf-8")
    for expected in (
        '"climate_duration"',
        '"departure_preclimate_duration"',
        '"cliDurText"',
        '"depCliDurText"',
        'data-bind="depCliDurBox"',
        '"Durata clima e comfort"',
        '"Climate & comfort duration"',
        '"Klimaat- en comfortduur"',
        '"Durata preriscaldamento"',
        '"Pre-heating duration"',
        '"Voorverwarmingsduur"',
    ):
        assert expected in source, f"Missing {expected} in lepas-card.js"


def test_smart_charging_window_controls_labels_and_antibodies() -> None:
    """Verify Smart Charging Window entities, I18N labels, AB-LEP-008, and AB-LEP-016 invariants."""
    source = CARD_JS.read_text(encoding="utf-8")

    # AB-LEP-008: window.customCards must NEVER push type: "custom:..."
    assert not re.search(r"customCards\.push\(\{[^}]*type:\s*[\"']custom:", source), (
        "AB-LEP-008 violation: window.customCards entry must not use 'custom:' prefix"
    )
    assert 'type: "lepas-card"' in source

    for expected in (
        '"charge_window_mode"',
        '"home_charge_power_auto"',
        '"home_charge_power"',
        "away_bypass_active",
        "quick_override_active",
        "no_departure_24h",
        "late_plug_in",
        "learned_ac",
        "learned_dc",
        '"Spenta"',
        '"Orario fisso"',
        '"Partenza Smart"',
        '"Fixed schedule"',
        '"Smart departure"',
        '"Bypass fuori casa"',
        '"Override Partenza rapida"',
        '"Ricarica immediata"',
        '"Auto AC"',
        '"Auto DC"',
        '"Auto (base)"',
        '"Auto (fallback)"',
        '"Auto (basis)"',
        '"Nessuna partenza attiva: abilita un giorno in Partenze."',
        '"No active departure: enable a day in Departures."',
        '"Geen actief vertrek: schakel een dag in bij Vertrek."',
        "OPTIMISTIC_TTL_MS = 10000",
    ):
        assert expected in source, f"Missing {expected} in lepas-card.js"

    # AB-LEP-016: applyCarInUseState must never disable smart charging window or home power controls
    apply_block_match = re.search(
        r"var applyCarInUseState\s*=\s*function[\s\S]{0,600}?\};",
        source,
    )
    assert apply_block_match is not None, (
        "applyCarInUseState helper missing in lepas-card.js"
    )
    for forbidden in (
        "charge_window_mode",
        "home_charge_power_auto",
        "home_charge_power",
        "homePower",
        "chargeWindowMode",
        "applySchedBtn",
        "apply_charging_schedule",
    ):
        assert forbidden not in apply_block_match.group(0), (
            f"AB-LEP-016 violation: applyCarInUseState must not reference {forbidden}"
        )


def test_quick_departure_panel_and_three_schedule_tabs() -> None:
    """Verify dedicated Quick Departure panel bindings, duration, scoped extras, and 3-tab switcher."""
    source = CARD_JS.read_text(encoding="utf-8")
    for expected in (
        '"quick_departure_preclimate_duration"',
        '"quickDepCliDurText"',
        'data-bind="quickDepCliDurBox"',
        'data-bind="quickDepSurface"',
        'data-bind="quickTabDot"',
        'data-bind="quickApplyDepBtn"',
        "quick_apply_departure_schedule",
        "quick_disable_departure_schedule",
        "quick_climate_extras",
        "_optimisticQuickClimateExtras",
        ".schedule-switcher.has-3-tabs",
        '"Scheduled departures"',
        '"Gepland vertrek"',
        '"Partenze programmate"',
    ):
        assert expected in source, f"Missing {expected} in lepas-card.js"


def test_scheduled_charging_redesign_draft_and_antibodies() -> None:
    """Verify read-only car status bar, draft model, plan-only timeline, and AB-LEP-016/020."""
    source = CARD_JS.read_text(encoding="utf-8")

    for removed in ("schedToggleBtn", "scheduled_charging_toggle", "makeLive"):
        assert removed not in source, f"Obsolete token {removed} must be removed from lepas-card.js"

    for expected in (
        'data-bind="schedCarStatusBar"',
        'data-bind="schedOffBox"',
        "_chargeDraft",
        "_chargeDraftDirty",
        "smart_preview_start_time",
        "smart_preview_end_time",
        "smart_preview_action",
        "smart_preview_target_time",
        '"Disattiva programmazione"',
        '"Disable schedule"',
        '"Schema uitschakelen"',
        '"Da applicare"',
        '"To apply"',
        '"Toepassen"',
    ):
        assert expected in source, f"Missing {expected} in lepas-card.js"

    # AB-LEP-016: applyCarInUseState must never be called on applySchedBtn
    assert not re.search(r"applyCarInUseState\([^)]*applySchedBtn", source), (
        "AB-LEP-016 violation: applyCarInUseState must not gate applySchedBtn"
    )

    # AB-LEP-020: Forbidden depChargeStartEl fallback regex and disconnectedCallback draft cleanup
    assert not re.search(
        r"if\s*\(\s*pStartChg\s*\)\s*\{[^}]*\}\s*else\s*\{\s*depChargeStartEl\.textContent\s*=\s*t\.noDeparturePlanned",
        source,
    ), "AB-LEP-020 violation: depChargeStartEl must not short-circuit to t.noDeparturePlanned"

    dc_match = re.search(r"disconnectedCallback\(\)\s*\{[\s\S]{0,1800}?\n\s{4}\}", source)
    assert dc_match is not None, "disconnectedCallback missing in lepas-card.js"
    assert "this._chargeDraft = null;" in dc_match.group(0)
    assert "this._chargeDraftDirty = false;" in dc_match.group(0)

