#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
probe.py — "Sonda posizione" Lepas L8.

Domanda a cui risponde (mai testata pulita finora): quando l'auto è DAVVERO
sveglia (sta pubblicando 5A02 su MQTT), il canale tspconsole-eu restituisce
posizione GPS / dati realtime, oppure ancora `A07900`?

Scoperta SESSIONE 14 (verificata sul codice di ENTRAMBE le app, EU + russa):
  - NON esiste un endpoint BFF per i comandi. Il BFF "legend" ha solo
    auth/cpm(PIN)/env/map/vac/vmc. I comandi/posizione passano TUTTI dalla SDK
    Chery → tspconsole-eu `/asc/vehicleControl/*` e `/asr/manager/realtime`,
    cioè ESATTAMENTE i path che già usiamo. Niente canale nascosto.
  - Quindi l'unica variabile che resta è lo STATO SVEGLIA dell'auto. L'app
    riesce perché comanda ad auto appena usata; noi cadiamo su A07900 (dorme)
    e non possiamo svegliarla (smsAwaken in A07312, quota per-account).

Questa sonda è di SOLA LETTURA: chiama `/asr/manager/realtime {vin}` e
`/asc/vehicleControl/queryVehicleLocation {vin}` (gli stessi del poll di
wake.py). NON invia smsAwaken, NON manda comandi, NON tocca il PIN. È benigna:
è ciò che l'app fa quando apri la pagina "posizione".

Va richiamata dal ponte (ha_bridge.py) al fronte di salita asleep→awake, con
un cooldown lungo (default 30 min) per non ripetere a ogni 5A02.

Uso strettamente personale (auto/account di Rino). NON pubblicare token/cert.
"""
import os, json, math, time, threading

HERE = os.path.dirname(os.path.abspath(__file__))

# Riusa l'infrastruttura già verificata di wake.py: login BFF + POST firmato tspconsole.
# P2-2: import relativi di pacchetto (prima: nomi nudi + `sys.path.insert(HERE)`).
from . import wake as W
from . import codes

# P2-6: il VIN arriva dal `CoreCtx` del veicolo, non più da un global di modulo.
# PRIVACY: il record grezzo contiene VIN e coordinate GPS → log OPT-IN, spento di default.
# Si attiva solo valorizzando LEPAS_PROBE_LOG col path del file da scrivere.
PROBE_LOG  = os.environ.get("LEPAS_PROBE_LOG", "")
COOLDOWN_S = int(os.environ.get("PROBE_COOLDOWN", "120"))   # [2.0] 2 min: il realtime è read-only e l'auto resta online a lungo → letture opportunistiche frequenti (era 1800=30min, troppo restrittivo). I poll usano force=True e lo bypassano comunque.


# campi "ricchi" del CVRealtimeResBean che ci interessano di più (se mai arrivano)
RICH_KEYS = ("lat", "lon", "altitude", "direction", "gpsSpeed", "vehicleSpeed",
             "odometer", "dumpEnergy", "electricRange", "pureElectricRange",
             "chargeState", "inCarTemperature", "onlineStatus")

# Sottoinsieme GEOGRAFICO di RICH_KEYS: la POSIZIONE. Escluso dal messaggio leggibile —
# non dalla telemetria. Il messaggio `probe_status` finisce nello stato di un sensore (e
# quindi nel database di HA), nel file «Scarica diagnostica» e nel log dell'integrazione;
# scriverci dentro «lat=…, lon=…» faceva uscire in chiaro dove si trova la macchina in
# tutti e tre (trovato in campo il 2026-07-20). La posizione continua ad arrivare al
# device_tracker per la sua strada (`on_data` riceve i dati GREZZI, non questo riepilogo),
# quindi non si perde nulla: sparisce solo dal TESTO. Odometro/energia/autonomia/
# temperatura restano, così il messaggio resta utile per la diagnostica e la scoperta.
_GEO_KEYS = ("lat", "lon", "altitude", "direction")
_COORD_KEYS = ("lat", "lon", "latitude", "longitude")
_MSG_KEYS = tuple(k for k in RICH_KEYS if k not in _GEO_KEYS)


def valid_coord(val, *, limit: float) -> float | None:
    """Return finite float within [-limit, limit], rejecting bools and blanks."""
    if val is None or isinstance(val, bool) or val == "":
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f) or not (-limit <= f <= limit):
        return None
    return f


def has_valid_geo(data: dict) -> bool:
    """True when either (lat, lon) or (latitude, longitude) is valid and not Null Island."""
    if not isinstance(data, dict):
        return False
    for lat_k, lon_k in (("lat", "lon"), ("latitude", "longitude")):
        lat = valid_coord(data.get(lat_k), limit=90.0)
        lon = valid_coord(data.get(lon_k), limit=180.0)
        if lat is not None and lon is not None and not (lat == 0.0 and lon == 0.0):
            return True
    return False


def _log(rec: dict):
    if not PROBE_LOG:
        return
    rec = {"ts": round(time.time(), 3),
           "iso": time.strftime("%Y-%m-%dT%H:%M:%S%z", time.localtime()), **rec}
    try:
        os.makedirs(os.path.dirname(PROBE_LOG), exist_ok=True)
        with open(PROBE_LOG, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except Exception:
        pass


def _rich(data: dict) -> dict:
    """Estrae i campi interessanti per il riepilogo leggibile — SENZA la posizione.

    Vedi `_GEO_KEYS`: le coordinate non entrano nel messaggio (che è pubblicato come
    stato di un sensore, quindi persistito e potenzialmente condiviso). Restano tutti gli
    altri campi ricchi. La posizione viaggia comunque intatta verso il device_tracker
    tramite `on_data`, che riceve il dizionario grezzo, non questo."""
    if not isinstance(data, dict):
        return {}
    return {k: data[k] for k in _MSG_KEYS if k in data}


def probe_once(ctx, publish, force=False, on_data=None):
    """Esegue UNA sonda di sola lettura e riporta l'esito via `publish(text)`.

    `ctx` = CoreCtx del veicolo: VIN, host, token e cooldown della sonda. Prima erano
    global di modulo, quindi con due auto configurate la sonda dell'una consumava il
    cooldown dell'altra — e leggeva comunque il VIN dell'ultimo entry avviato.

    Ritorna un dict {ok, online, got_data, codes, rich}. Mai solleva.
    `force=True` ignora il cooldown (per il test manuale).
    `on_data(data)` (opzionale): callback invocata col dict `data` grezzo SOLO quando
    si ricevono dati live (auto sveglia) — il ponte la usa per pubblicare GPS/batteria in HA.
    """
    if not ctx.stato.lock_sonda.acquire(blocking=False):
        return {"ok": False, "reason": "busy"}
    try:
        now = time.time()
        ultima = ctx.stato.ultima_sonda_ts
        if not force and ultima and (now - ultima) < COOLDOWN_S:
            return {"ok": False, "reason": "cooldown",
                    "wait_s": int(COOLDOWN_S - (now - ultima))}
        ctx.stato.ultima_sonda_ts = now

        publish("🛰️ Sonda posizione: l'auto è sveglia, provo a leggere GPS/realtime…")
        ut, tu = W._bff_login(ctx)
        if not ut:
            publish("🔑 Sonda: sessione scaduta (riautenticati con password). Riprovo al prossimo risveglio")
            _log({"event": "probe", "ok": False, "reason": "no_usertoken"})
            return {"ok": False, "reason": "no_usertoken"}

        sc1, j1 = W._signed_post(ctx, ut, "/asr/manager/realtime", {"vin": ctx.vin})
        sc2, j2 = W._signed_post(ctx, ut, "/asc/vehicleControl/queryVehicleLocation",
                                 {"vin": ctx.vin})
        # travelQuery: cerchiamo km/odometro (campo non ancora visto; lo riveleremo al 1° wake reale)
        sc3, j3 = W._signed_post(ctx, ut, "/asd/travelManage/travelQuery", {"vin": ctx.vin})
        c1, c2, c3 = W._code_of(j1), W._code_of(j2), W._code_of(j3)
        got1, got2, got3 = W._has_live_data(j1), W._has_live_data(j2), W._has_live_data(j3)

        # data combinato: realtime ha priorità (lat/lon/batteria), travel/location aggiungono campi extra.
        # Il payload sta sotto "data" o "body" a seconda dell'endpoint (realtime → "body"): W._payload
        # li gestisce entrambi, altrimenti i 84 campi realtime venivano persi.
        data = {}
        for src, got in ((j2, got2), (j3, got3), (j1, got1)):
            payload = W._payload(src)
            if got and isinstance(payload, dict):
                if has_valid_geo(data) and not has_valid_geo(payload):
                    data.update({k: v for k, v in payload.items() if k not in _COORD_KEYS})
                else:
                    data.update(payload)
        # /asd/travelManage/travelQuery (j3) è autorevole per il piano di partenza:
        # impedisce a uno snapshot stantio di /asr/manager/realtime (j1) di sovrascriverlo.
        if got3:
            p3 = W._payload(j3)
            if isinstance(p3, dict):
                if "mainSwitcher" in p3:
                    data["mainSwitcher"] = p3["mainSwitcher"]
                if "appointmentTravelSetVOS" in p3:
                    data["appointmentTravelSetVOS"] = p3["appointmentTravelSetVOS"]
                elif str(p3.get("mainSwitcher")).strip().lower() in ("0", "false"):
                    data.pop("appointmentTravelSetVOS", None)
        rich = _rich(data)
        has_geo = has_valid_geo(data)
        _log({"event": "probe", "ok": True, "realtime_code": c1, "location_code": c2,
              "travel_code": c3, "got_realtime": got1, "got_location": got2, "got_travel": got3,
              "rich": rich, "data": data or None,
              "travel_data": j3.get("data") if got3 else None})

        got1 = got1 or got3   # se travelQuery porta dati ad auto sveglia, vale come "live"
        if (got1 or got2) and on_data and data:
            try:
                on_data(data)
            except Exception as e:
                publish(f"⚠️ Sonda: errore pubblicazione dati ({type(e).__name__})")

        if got1 or got2:
            if rich:
                bits = ", ".join(f"{k}={v}" for k, v in rich.items())
                suffix = "" if has_geo else ", GPS=assente"
                publish(f"🟢🛰️ SVOLTA: dati realtime ricevuti ad auto sveglia! {bits}{suffix}")
            else:
                publish(
                    "🟢🛰️ Sonda: dati ricevuti ad auto sveglia"
                    + ("" if has_geo else " (GPS assente)")
                )
            return {"ok": True, "online": True, "got_data": True,
                    "has_geo": has_geo, "codes": [c1, c2, c3], "rich": rich}

        publish(f"🟡 Sonda: ancora niente posizione ad auto sveglia "
                f"(realtime={c1} [{codes.meaning(c1)}], location={c2}, travel={c3}). "
                "Confermato: serve un altro passo")
        return {"ok": True, "online": False, "got_data": False,
                "has_geo": False, "codes": [c1, c2, c3]}
    except Exception as e:
        publish(f"⚠️ Sonda errore: {type(e).__name__}: {e}")
        return {"ok": False, "reason": "exception", "error": str(e)}
    finally:
        ctx.stato.lock_sonda.release()


# ───────────────────────── self-test (NESSUNA rete) ─────────────────────────────
if __name__ == "__main__":
    from .context import CoreCtx

    def pub(t):
        print("  STATUS:", t)

    print("== TEST 1: dati realtime ricevuti (mock) -> SVOLTA ==")
    W._bff_login = lambda c, _allow_refresh=True: ("FAKE_UT", "1")
    W._signed_post = lambda c, ut, path, params: (200, {"code": "000000", "data": {
        "lat": "45.07", "lon": "7.68", "dumpEnergy": "82", "vehicleSpeed": "0",
        "onlineStatus": "1"}}) if "realtime" in path else (200, {"code": "A07900"})
    print("  ->", probe_once(CoreCtx(vin="TEST"), pub, force=True))

    print("== TEST 2: ancora A07900 ad auto sveglia (mock) ==")
    W._signed_post = lambda c, ut, path, params: (200, {"code": "A07900"})
    print("  ->", probe_once(CoreCtx(vin="TEST"), pub, force=True))

    print("== TEST 3: cooldown attivo ==")
    ctx = CoreCtx(vin="TEST")
    ctx.stato.ultima_sonda_ts = time.time()
    print("  ->", probe_once(ctx, pub))

    print("== TEST 4: token scaduto ==")
    W._bff_login = lambda c, _allow_refresh=True: (None, None)
    print("  ->", probe_once(CoreCtx(vin="TEST"), pub, force=True))
    print("\nOK self-test concluso (nessuna chiamata di rete reale).")
