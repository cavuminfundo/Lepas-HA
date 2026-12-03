"""P2-9/E4 — guard-rail sul confine fra tooling interno e package pubblicabile.

Il repo è **pubblico**. Nella stessa cartella di lavoro convivono due mondi:

  * il **package pubblicabile** (`custom_components/lepas/`, README, LICENSE, hacs.json,
    CHANGELOG) — ciò che finisce su GitHub e da lì in HACS;
  * il **materiale privato** (dati per-account: certificati, token, `.env`, file del
    monitor diagnostico; il ponte legacy; gli handoff personali) — che deve restare su
    disco ma fuori dal set tracciato.

Il *tooling* non sta più in questo secondo gruppo: da quando vive in `tools/` è parte del
repo e si legge e si esegue in quattro. Restano vietati i suoi **vecchi nomi alla radice**,
che sono le copie rimaste sul disco di chi lo usava quando era privato.

`check_secrets.sh` è il gate bloccante prima di ogni release e scandaglia tutta la
history. Questi test sono la rete a maglie più larghe che gira però a OGNI esecuzione
della suite: costano millisecondi e intercettano l'errore banale — un `git add -A`
distratto — molto prima del gate.
"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess

import pytest

_HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(_HERE, ".."))


def _git(*args: str) -> str:
    return subprocess.run(["git", "-C", REPO, *args],
                          capture_output=True, text=True, check=True).stdout


@pytest.fixture(scope="module")
def tracciati() -> list[str]:
    """I file che git considera parte del repo (quindi pubblici)."""
    # ⚠️ `isdir` da solo salta in silenzio dentro un git worktree, dove `.git` è un FILE
    # che punta alla directory comune. Questi test sono passati in locale e falliti in CI
    # proprio per questo: si controlla l'esistenza, non il tipo.
    if not os.path.exists(os.path.join(REPO, ".git")):
        pytest.skip("non è una checkout git")
    return [r for r in _git("ls-files").splitlines() if r.strip()]


# nomi che NON devono mai comparire fra i file tracciati, a qualsiasi profondità
VIETATI_ESATTI = {
    "lepas.env", "token.json", ".mqtt_cred", ".gh_token", "ha_bridge.py",
    "hacs_refresh.py", "private-patterns.txt",
    "DEROGATIONS.log", "DEROGHE.log", "COMMENTI.log",
}
# nomi vietati SOLO alla radice: sono le vecchie copie private del tooling, che oggi vive
# in `tools/` ed è tracciato apposta. Vietarli ovunque bocciava `tools/release.sh` — cioè
# la pull request che pubblica il tooling — ed è come questo test ha scoperto la modifica.
VIETATI_ALLA_RADICE = {
    "check_secrets.sh", "deploy.sh", "release.sh", "pr.sh", "regole.sh",
    "commento.sh", "REGOLE.md",
}
VIETATI_SUFFISSI = (
    ".key", ".pem", ".cer", ".p12", ".pfx",      # materiale crittografico
    "_diag.jsonl", "_diag.jsonl.1",              # uscite del monitor diagnostico
    "_token.json", ".env",
)
VIETATE_CARTELLE = ("certs_eu/", "data/", "venv/", ".venv-test/")


def test_nessun_segreto_fra_i_file_tracciati(tracciati):
    """Il controllo che conta: nulla di per-account nel set pubblicato."""
    colpevoli = [
        r for r in tracciati
        if os.path.basename(r) in VIETATI_ESATTI
        or ("/" not in r and r in VIETATI_ALLA_RADICE)
        or r.endswith(VIETATI_SUFFISSI)
        or any(r.startswith(c) or f"/{c}" in r for c in VIETATE_CARTELLE)
    ]
    assert not colpevoli, (
        "file che NON devono stare nel repo pubblico sono tracciati: "
        f"{colpevoli}. Rimuovili con `git rm --cached` e aggiungili a "
        ".gitignore o .git/info/exclude."
    )


def test_la_suite_resta_fuori_dal_package(tracciati):
    """La suite NON deve viaggiare verso gli utenti HACS.

    NB (2026-07-20): la regola era «`tests/` non sta nel repo». È cambiata: ora la
    suite è tracciata di proposito, perché è l'unico modo di farla girare in CI
    (GitHub Actions fa il checkout del repo, e l'host di sviluppo è fermo a Python
    3.11 → non può installare un HA recente).

    Il requisito originale resta però intatto, perché «tracciato» ≠ «spedito»: lo zip
    che HACS scarica è costruito da `release.sh` a partire dalla SOLA
    `custom_components/lepas/`. Quindi l'invariante da difendere è questo — nessun
    file di test dentro il package pubblicabile — non l'assenza dal repo.
    """
    intrusi = [
        r for r in tracciati
        if r.startswith("custom_components/lepas/")
        and (os.path.basename(r).startswith("test_")
             or "/tests/" in r
             or os.path.basename(r) in {"conftest.py", "fixtures.py", "fake_cloud.py"})
    ]
    assert not intrusi, (
        "file di test dentro il package pubblicabile: finirebbero nello zip HACS "
        f"e quindi su ogni installazione utente: {intrusi}"
    )


def test_il_package_pubblicabile_e_completo(tracciati):
    """Lo specchio del test precedente: ciò che DEVE esserci, c'è.

    Un file dimenticato qui si nota solo quando un utente aggiorna e l'integrazione
    non parte — cioè troppo tardi."""
    richiesti = [
        "custom_components/lepas/__init__.py",
        "custom_components/lepas/manifest.json",
        "custom_components/lepas/const.py",
        "custom_components/lepas/coordinator.py",
        "custom_components/lepas/config_flow.py",
        "custom_components/lepas/strings.json",
        "custom_components/lepas/translations/it.json",
        "custom_components/lepas/translations/en.json",
        "custom_components/lepas/lovelace/lepas-card.js",
        "custom_components/lepas/lovelace/lepas-summary-card.js",
        "custom_components/lepas/lovelace/lepas-hero.png",
        "custom_components/lepas/brand/icon.png",
        "hacs.json", "README.md", "LICENSE", "CHANGELOG.md",
    ]
    mancanti = [r for r in richiesti if r not in tracciati]
    assert not mancanti, f"file del package non tracciati: {mancanti}"


def test_ogni_piattaforma_dichiarata_e_tracciata(tracciati):
    """Una piattaforma in `PLATFORMS` il cui file non è tracciato = integrazione che
    fallisce il setup dopo l'aggiornamento HACS, ma funziona sul PC di chi sviluppa."""
    from custom_components.lepas.const import PLATFORMS

    mancanti = [p for p in PLATFORMS
                if f"custom_components/lepas/{p}.py" not in tracciati]
    assert not mancanti, f"piattaforme non tracciate: {mancanti}"


def test_i_moduli_core_sono_tracciati(tracciati):
    """`core/` è il cuore di protocollo: se un modulo non è tracciato, i comandi
    smettono di funzionare per gli utenti ma continuano a funzionare in locale."""
    import core_loader

    attesi = [f for f in os.listdir(os.path.abspath(core_loader.CORE_DIR))
              if f.endswith(".py")]
    mancanti = [f for f in attesi
                if f"custom_components/lepas/core/{f}" not in tracciati]
    assert not mancanti, f"moduli core/ non tracciati: {mancanti}"


def test_gitignore_copre_i_segreti():
    """`.gitignore` deve nominare esplicitamente le famiglie sensibili: è la prima
    difesa, prima ancora del gate di release."""
    with open(os.path.join(REPO, ".gitignore"), encoding="utf-8") as fh:
        contenuto = fh.read()
    for regola in ("certs_eu/", "token.json", ".mqtt_cred", "*_diag.jsonl", "data/"):
        assert regola in contenuto, f"regola mancante in .gitignore: {regola}"


def test_versione_sincronizzata_e_changelog_lepas():
    """La versione del manifest (1.15.0) deve essere sincronizzata con pyproject, lovelace card e changelog."""
    import json

    with open(f"{REPO}/custom_components/lepas/manifest.json", encoding="utf-8") as fh:
        manifest = json.load(fh)
    versione = manifest["version"]
    assert tuple(int(x) for x in versione.split(".")) >= (1, 15, 0), (
        f"Versione >= 1.15.0 attesa nel manifest, trovata: {versione}"
    )

    with open(f"{REPO}/pyproject.toml", encoding="utf-8") as fh:
        pyproject = fh.read()
    assert f'version = "{versione}"' in pyproject, (
        f"Versione {versione} non sincronizzata in pyproject.toml"
    )

    with open(f"{REPO}/custom_components/lepas/lovelace/lepas-card.js", encoding="utf-8") as fh:
        card_js = fh.read()
    assert f"?v={versione}" in card_js, (
        f"Versione {versione} non sincronizzata in lepas-card.js"
    )

    with open(f"{REPO}/custom_components/lepas/lovelace/lepas-summary-card.js", encoding="utf-8") as fh:
        summary_card_js = fh.read()
    assert f"?v={versione}" in summary_card_js, (
        f"Versione {versione} non sincronizzata in lepas-summary-card.js"
    )

    with open(f"{REPO}/CHANGELOG.md", encoding="utf-8") as fh:
        changelog = fh.read()

    header_20 = "\n".join(changelog.splitlines()[:20])
    assert "Lepas" in header_20, "Intestazione CHANGELOG.md non contiene 'Lepas'"
    legacy_en = f"# What is new in {'Omo' + 'da'} 9 / {'Jae' + 'coo'}"
    legacy_it = f"# Novità di {'Omo' + 'da'} 9 / {'Jae' + 'coo'}"
    assert legacy_en not in header_20, (
        "CHANGELOG.md contiene ancora l'intestazione legacy"
    )
    assert legacy_it not in header_20, (
        "CHANGELOG.md contiene ancora l'intestazione italiana legacy"
    )

    after_unreleased = changelog.split("## [Non rilasciato]", 1)[1]
    version_headings = [
        line.strip()
        for line in after_unreleased.splitlines()
        if line.strip().startswith("## v")
    ]
    assert version_headings, "Nessuna voce di versione trovata dopo ## [Non rilasciato]"
    assert version_headings[0].startswith(f"## v{versione} — "), (
        f"La prima versione dopo [Non rilasciato] deve essere '## v{versione} — ', trovata: '{version_headings[0]}'"
    )

    with open(f"{REPO}/.agents/AGENTS.md", encoding="utf-8") as fh:
        agents_md = fh.read()
    for doc in ("CHANGELOG.md", "manifest.json", "pyproject.toml", "lepas-card.js", "lepas-summary-card.js"):
        assert doc in agents_md, (
            f"Regola di release/versionamento in .agents/AGENTS.md non menziona {doc}"
        )


def test_changelog_pronto_per_il_prossimo_rilascio():
    """`release.sh` data la sezione `## [Non rilasciato]` e la usa come corpo della
    GitHub Release — cioè il testo che HACS mostra all'utente. Se la sezione manca,
    lo script non ha da dove prendere le note e l'aggiornamento arriva senza spiegazioni."""
    with open(os.path.join(REPO, "CHANGELOG.md"), encoding="utf-8") as fh:
        changelog = fh.read()
    assert "## [Non rilasciato]" in changelog, (
        "manca la sezione '## [Non rilasciato]': release.sh non avrebbe note da pubblicare"
    )


def test_manifest_non_rivendica_logger_generici():
    """Il rovescio di P1-7, dopo P2-2.

    Quando i moduli core/ si importavano per nome nudo, i loro logger si chiamavano
    `commands`, `wake`, `session`, `probe` e andavano dichiarati in `manifest.loggers`
    per essere governabili. Ora vivono sotto `custom_components.lepas.core.*`, dove Home
    Assistant li mappa da sé. Continuare a rivendicare quei nomi generici sarebbe peggio
    che inutile: se un'ALTRA integrazione scrivesse su un logger `commands`, HA
    attribuirebbe i suoi messaggi a noi."""
    import json

    with open(os.path.join(REPO, "custom_components/lepas/manifest.json"),
              encoding="utf-8") as fh:
        manifest = json.load(fh)

    generici = {"commands", "wake", "session", "probe", "codes", "lepas"}
    rivendicati = set(manifest.get("loggers", []))
    assert not (rivendicati & generici), (
        f"il manifest rivendica logger dal nome generico: {rivendicati & generici}"
    )


def test_i_logger_di_core_sono_nel_namespace_dell_integrazione():
    """Conferma il presupposto del test precedente: i logger dei moduli core/ sono
    ottenuti da `__name__`, quindi ereditano il namespace del pacchetto."""
    from custom_components.lepas.core import commands

    assert commands._LOGGER.name.startswith("custom_components.lepas.core"), (
        f"logger fuori dal namespace dell'integrazione: {commands._LOGGER.name}"
    )


def test_hacs_e_manifest_puntano_al_repo_ufficiale_senza_zip_release():
    """HACS scarica direttamente dal repo (Opzione A) e il manifest punta a cavuminfundo/Lepas-HA."""
    import json

    with open(f"{REPO}/hacs.json", encoding="utf-8") as fh:
        hacs = json.load(fh)
    with open(f"{REPO}/custom_components/lepas/manifest.json", encoding="utf-8") as fh:
        manifest = json.load(fh)

    assert hacs.get("zip_release") is not True
    assert "filename" not in hacs
    assert manifest["documentation"] == "https://github.com/cavuminfundo/Lepas-HA"
    assert manifest["issue_tracker"] == "https://github.com/cavuminfundo/Lepas-HA/issues"
    assert manifest["codeowners"] == ["@cavuminfundo"]


def test_zero_legacy_brand_references() -> None:
    """Ensure no legacy sibling brand references exist in code, translations, or tests."""
    repo_root = Path(REPO)
    this_file = Path(__file__).resolve()
    forbidden = ("omo" + "da", "jae" + "coo")
    scan_dirs = ("custom_components/lepas", "tests", "tools", "reports", ".github")
    offenders: list[str] = []
    for rel_dir in scan_dirs:
        base = repo_root / rel_dir
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if not path.is_file() or "__pycache__" in path.parts or path.resolve() == this_file:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore").lower()
            for word in forbidden:
                if word in text:
                    offenders.append(f"{path.relative_to(repo_root)} ({word})")
    assert not offenders, f"Found forbidden legacy brand references: {offenders}"


def test_release_workflow_exists_and_extracts_changelog() -> None:
    """Verify that .github/workflows/release.yml exists and is configured properly."""
    workflow = Path(REPO) / ".github" / "workflows" / "release.yml"
    assert workflow.is_file(), f"Workflow file not found: {workflow}"

    content = workflow.read_text(encoding="utf-8")
    assert "tags:" in content
    assert "v[0-9]+.[0-9]+.[0-9]+" in content
    assert "contents: write" in content
    assert "CHANGELOG.md" in content
    assert "gh release" in content



