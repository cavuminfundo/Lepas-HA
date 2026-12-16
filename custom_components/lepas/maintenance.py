"""Pure Python scheduled maintenance tracker and VIN recall cache (no HA runtime deps)."""

from __future__ import annotations

import calendar
import math
import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from urllib.parse import urlparse

from .core.recalls import RECALL_PROVIDERS, RecallCheckResult, RecallUpgrade

MAINTENANCE_SCHEMA_VERSION = 1

DEFAULT_INTERVAL_KM = 15000
DEFAULT_INTERVAL_MONTHS = 12
DEFAULT_WARN_KM = 1000
DEFAULT_WARN_DAYS = 30

MIN_INTERVAL_KM = 1000
MAX_INTERVAL_KM = 100000
MIN_INTERVAL_MONTHS = 1
MAX_INTERVAL_MONTHS = 60
MAX_WARN_KM = 10000
MAX_WARN_DAYS = 180
MAX_LAST_SERVICE_KM = 2_000_000

UNSET = object()

_STRICT_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CTRL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")
_VALID_CHECK_STATUSES = frozenset({"ok", "invalid_vin", "rate_limited", "error"})


def add_months(d: date, months: int) -> date:
    """Add calendar months to ``d``, clamping day to the target month's last day."""
    total_months = d.year * 12 + (d.month - 1) + months
    year, zero_month = divmod(total_months, 12)
    month = zero_month + 1
    day = min(d.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def _finite_number(value: object) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _strict_int(value: object, min_val: int, max_val: int) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            return None
        parsed = int(value)
    elif isinstance(value, str):
        stripped = value.strip()
        if not re.fullmatch(r"[+-]?\d+", stripped):
            return None
        parsed = int(stripped)
    else:
        return None
    return parsed if min_val <= parsed <= max_val else None


def _parse_strict_iso_date(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    if not _STRICT_DATE_RE.fullmatch(cleaned):
        return None
    try:
        date.fromisoformat(cleaned)
    except ValueError:
        return None
    return cleaned


def _parse_iso_datetime_str(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = _CTRL_CHARS_RE.sub("", value).strip()
    if not cleaned:
        return None
    try:
        datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    return cleaned


def _sanitize_str(value: object, max_len: int) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = _CTRL_CHARS_RE.sub("", value).strip()[:max_len].strip()
    return cleaned or None


def _valid_https_url(url: object, country: str) -> str:
    fallback = RECALL_PROVIDERS.get(country, RECALL_PROVIDERS["IT"]).portal_url
    if not isinstance(url, str):
        return fallback
    cleaned = _CTRL_CHARS_RE.sub("", url).strip()
    if not cleaned:
        return fallback
    parsed = urlparse(cleaned)
    if parsed.scheme != "https" or not parsed.netloc:
        return fallback
    return cleaned


@dataclass(frozen=True)
class MaintenanceSnapshot:
    """Immutable evaluation of scheduled service status."""

    last_service_km: float
    last_service_date: str | None
    interval_km: int
    interval_months: int
    warn_km: int
    warn_days: int
    odometer_km: float | None
    next_service_km: int
    km_remaining: int | None
    km_progress_pct: float | None
    next_service_date: str | None
    days_remaining: int | None
    days_progress_pct: float | None
    km_due_state: str | None
    date_due_state: str | None
    status: str
    is_due: bool
    due_reason: str | None


@dataclass(frozen=True)
class RecallSnapshot:
    """Immutable snapshot of cached VIN recall lookup state."""

    count: int | None
    duration: str | None
    upgrades: tuple[RecallUpgrade, ...]
    last_ok_at: str | None
    last_attempt_at: str | None
    check_status: str | None
    error_code: str | None
    provider_country: str
    portal_url: str
    recall_enabled: bool | None


class MaintenanceTracker:
    """Tracks scheduled maintenance intervals and persisted recall cache."""

    def __init__(self) -> None:
        self._reset_defaults()

    def _reset_defaults(self) -> None:
        self._last_service_km: float = 0.0
        self._last_service_date: str | None = None
        self._interval_km: int = DEFAULT_INTERVAL_KM
        self._interval_months: int = DEFAULT_INTERVAL_MONTHS
        self._warn_km: int = DEFAULT_WARN_KM
        self._warn_days: int = DEFAULT_WARN_DAYS
        self._recall_enabled: bool | None = None

        self._count: int | None = None
        self._duration: str | None = None
        self._upgrades: tuple[RecallUpgrade, ...] = ()
        self._last_ok_at: str | None = None
        self._last_attempt_at: str | None = None
        self._check_status: str | None = None
        self._error_code: str | None = None
        self._provider_country: str = "IT"
        self._portal_url: str = RECALL_PROVIDERS["IT"].portal_url

    @property
    def recall_enabled(self) -> bool | None:
        return self._recall_enabled

    @property
    def last_ok_at(self) -> str | None:
        return self._last_ok_at

    @property
    def last_attempt_at(self) -> str | None:
        return self._last_attempt_at

    @property
    def provider_country(self) -> str:
        return self._provider_country

    def load_dict(self, raw: object) -> None:
        """Load persisted JSON state field-by-field, ignoring corrupt entries safely."""
        self._reset_defaults()
        if not isinstance(raw, dict):
            return

        lsk = _finite_number(raw.get("last_service_km"))
        if lsk is not None and 0.0 <= lsk <= MAX_LAST_SERVICE_KM:
            self._last_service_km = round(lsk, 1)

        self._last_service_date = _parse_strict_iso_date(raw.get("last_service_date"))

        ikm = _strict_int(raw.get("interval_km"), MIN_INTERVAL_KM, MAX_INTERVAL_KM)
        if ikm is not None:
            self._interval_km = ikm

        imon = _strict_int(
            raw.get("interval_months"), MIN_INTERVAL_MONTHS, MAX_INTERVAL_MONTHS
        )
        if imon is not None:
            self._interval_months = imon

        wkm = _strict_int(raw.get("warn_km"), 0, MAX_WARN_KM)
        if wkm is not None and wkm < self._interval_km:
            self._warn_km = wkm
        elif self._warn_km >= self._interval_km:
            self._warn_km = min(DEFAULT_WARN_KM, self._interval_km - 1)

        wdays = _strict_int(raw.get("warn_days"), 0, MAX_WARN_DAYS)
        if wdays is not None and wdays < self._interval_months * 31:
            self._warn_days = wdays
        elif self._warn_days >= self._interval_months * 31:
            self._warn_days = min(DEFAULT_WARN_DAYS, self._interval_months * 31 - 1)

        re_val = raw.get("recall_enabled")
        if isinstance(re_val, bool):
            self._recall_enabled = re_val

        rc = raw.get("recall_cache")
        if isinstance(rc, dict):
            raw_country = rc.get("provider_country")
            if isinstance(raw_country, str):
                norm_country = raw_country.strip().upper()
                if norm_country in RECALL_PROVIDERS:
                    self._provider_country = norm_country
            self._portal_url = _valid_https_url(
                rc.get("portal_url"), self._provider_country
            )

            cnt = _strict_int(rc.get("count"), 0, 10_000)
            if cnt is not None:
                self._count = cnt
            self._duration = _sanitize_str(rc.get("duration"), 80)

            raw_upgrades = rc.get("upgrades")
            if isinstance(raw_upgrades, list):
                parsed_upgrades: list[RecallUpgrade] = []
                for item in raw_upgrades:
                    if not isinstance(item, dict):
                        continue
                    title = _sanitize_str(item.get("title"), 160)
                    if not title:
                        continue
                    type_label = _sanitize_str(item.get("type_label"), 40)
                    parsed_upgrades.append(
                        RecallUpgrade(title=title, type_label=type_label)
                    )
                    if len(parsed_upgrades) >= 20:
                        break
                self._upgrades = tuple(parsed_upgrades)

            self._last_ok_at = _parse_iso_datetime_str(rc.get("last_ok_at"))
            self._last_attempt_at = _parse_iso_datetime_str(rc.get("last_attempt_at"))
            cs = rc.get("check_status")
            if isinstance(cs, str) and cs in _VALID_CHECK_STATUSES:
                self._check_status = cs
            self._error_code = _sanitize_str(rc.get("error_code"), 64)

    @classmethod
    def from_dict(cls, raw: object) -> MaintenanceTracker:
        """Create a tracker restored from persisted dict."""
        tracker = cls()
        tracker.load_dict(raw)
        return tracker

    def to_dict(self) -> dict[str, Any]:
        """Serialize tracker state to a PII-free JSON-compatible v1 dict."""
        return {
            "version": MAINTENANCE_SCHEMA_VERSION,
            "last_service_km": self._last_service_km,
            "last_service_date": self._last_service_date,
            "interval_km": self._interval_km,
            "interval_months": self._interval_months,
            "warn_km": self._warn_km,
            "warn_days": self._warn_days,
            "recall_enabled": self._recall_enabled,
            "recall_cache": {
                "count": self._count,
                "duration": self._duration,
                "upgrades": [
                    {"title": up.title, "type_label": up.type_label}
                    for up in self._upgrades
                ],
                "last_ok_at": self._last_ok_at,
                "last_attempt_at": self._last_attempt_at,
                "check_status": self._check_status,
                "error_code": self._error_code,
                "provider_country": self._provider_country,
                "portal_url": self._portal_url,
            },
        }

    def evaluate(self, odometer_km: float | None, today: date) -> MaintenanceSnapshot:
        """Evaluate scheduled maintenance status against live odometer and local date."""
        ref_today = today.date() if isinstance(today, datetime) else today

        odo = _finite_number(odometer_km)
        valid_odo = odo if (odo is not None and odo > 0.0) else None

        next_service_km = round(self._last_service_km + self._interval_km)
        if valid_odo is not None:
            km_remaining = round(next_service_km - valid_odo)
            if km_remaining <= 0:
                km_due_state: str | None = "overdue"
            elif km_remaining <= self._warn_km:
                km_due_state = "due_soon"
            else:
                km_due_state = "ok"
            raw_km_pct = (
                (valid_odo - self._last_service_km) / self._interval_km
            ) * 100.0
            km_progress_pct: float | None = max(0.0, min(100.0, round(raw_km_pct, 1)))
        else:
            km_remaining = None
            km_due_state = None
            km_progress_pct = None

        if self._last_service_date is None:
            next_service_date: str | None = None
            days_remaining: int | None = None
            date_due_state: str | None = None
            days_progress_pct: float | None = None
        else:
            last_dt = date.fromisoformat(self._last_service_date)
            next_dt = add_months(last_dt, self._interval_months)
            next_service_date = next_dt.isoformat()
            days_remaining = (next_dt - ref_today).days
            if days_remaining <= 0:
                date_due_state = "overdue"
            elif days_remaining <= self._warn_days:
                date_due_state = "due_soon"
            else:
                date_due_state = "ok"
            total_days = max(1, (next_dt - last_dt).days)
            raw_days_pct = ((ref_today - last_dt).days / total_days) * 100.0
            days_progress_pct = max(0.0, min(100.0, round(raw_days_pct, 1)))

        prio = {"overdue": 3, "due_soon": 2, "ok": 1}
        present = [s for s in (km_due_state, date_due_state) if s is not None]
        status = max(present, key=lambda s: prio[s]) if present else "unknown"
        is_due = status in ("due_soon", "overdue")

        km_due = km_due_state in ("due_soon", "overdue")
        date_due = date_due_state in ("due_soon", "overdue")
        if km_due and date_due:
            due_reason: str | None = "both"
        elif km_due:
            due_reason = "km"
        elif date_due:
            due_reason = "date"
        else:
            due_reason = None

        return MaintenanceSnapshot(
            last_service_km=self._last_service_km,
            last_service_date=self._last_service_date,
            interval_km=self._interval_km,
            interval_months=self._interval_months,
            warn_km=self._warn_km,
            warn_days=self._warn_days,
            odometer_km=valid_odo,
            next_service_km=next_service_km,
            km_remaining=km_remaining,
            km_progress_pct=km_progress_pct,
            next_service_date=next_service_date,
            days_remaining=days_remaining,
            days_progress_pct=days_progress_pct,
            km_due_state=km_due_state,
            date_due_state=date_due_state,
            status=status,
            is_due=is_due,
            due_reason=due_reason,
        )

    def record_service(self, odometer_km: float, today: date) -> None:
        """Record a completed service at ``odometer_km`` on ``today``."""
        odo = _finite_number(odometer_km)
        if odo is None or odo <= 0.0 or odo > MAX_LAST_SERVICE_KM:
            raise ValueError(f"Invalid odometer_km for record_service: {odometer_km!r}")
        if not isinstance(today, date):
            raise TypeError(f"Invalid date for record_service: {today!r}")
        ref_today = today.date() if isinstance(today, datetime) else today
        self._last_service_km = round(odo, 1)
        self._last_service_date = ref_today.isoformat()

    def update(
        self,
        *,
        last_service_km: Any = UNSET,
        last_service_date: Any = UNSET,
        interval_km: Any = UNSET,
        interval_months: Any = UNSET,
        warn_km: Any = UNSET,
        warn_days: Any = UNSET,
    ) -> None:
        """Atomically validate and apply partial maintenance configuration updates."""
        new_last_km = self._last_service_km
        if last_service_km is not UNSET:
            val = _finite_number(last_service_km)
            if val is None or not (0.0 <= val <= MAX_LAST_SERVICE_KM):
                raise ValueError(f"Invalid last_service_km: {last_service_km!r}")
            new_last_km = round(val, 1)

        new_last_date = self._last_service_date
        if last_service_date is not UNSET:
            if last_service_date is None or (
                isinstance(last_service_date, str) and last_service_date.strip() == ""
            ):
                new_last_date = None
            else:
                parsed_date = _parse_strict_iso_date(last_service_date)
                if parsed_date is None:
                    raise ValueError(
                        f"Invalid last_service_date (expected YYYY-MM-DD): {last_service_date!r}"
                    )
                new_last_date = parsed_date

        new_interval_km = self._interval_km
        if interval_km is not UNSET:
            val_ikm = _strict_int(interval_km, MIN_INTERVAL_KM, MAX_INTERVAL_KM)
            if val_ikm is None:
                raise ValueError(f"Invalid interval_km: {interval_km!r}")
            new_interval_km = val_ikm

        new_interval_months = self._interval_months
        if interval_months is not UNSET:
            val_imon = _strict_int(
                interval_months, MIN_INTERVAL_MONTHS, MAX_INTERVAL_MONTHS
            )
            if val_imon is None:
                raise ValueError(f"Invalid interval_months: {interval_months!r}")
            new_interval_months = val_imon

        new_warn_km = self._warn_km
        if warn_km is not UNSET:
            val_wkm = _strict_int(warn_km, 0, MAX_WARN_KM)
            if val_wkm is None:
                raise ValueError(f"Invalid warn_km: {warn_km!r}")
            new_warn_km = val_wkm

        new_warn_days = self._warn_days
        if warn_days is not UNSET:
            val_wdays = _strict_int(warn_days, 0, MAX_WARN_DAYS)
            if val_wdays is None:
                raise ValueError(f"Invalid warn_days: {warn_days!r}")
            new_warn_days = val_wdays

        if new_warn_km >= new_interval_km:
            raise ValueError(
                f"warn_km ({new_warn_km}) must be less than interval_km ({new_interval_km})"
            )
        if new_warn_days >= new_interval_months * 31:
            raise ValueError(
                f"warn_days ({new_warn_days}) must be less than interval_months * 31 ({new_interval_months * 31})"
            )

        self._last_service_km = new_last_km
        self._last_service_date = new_last_date
        self._interval_km = new_interval_km
        self._interval_months = new_interval_months
        self._warn_km = new_warn_km
        self._warn_days = new_warn_days

    def set_recall_enabled(self, enabled: bool | None) -> None:
        """Set explicit recall check override (True/False) or clear to market default (None)."""
        if enabled is not None and not isinstance(enabled, bool):
            raise ValueError(f"Invalid recall_enabled value: {enabled!r}")
        self._recall_enabled = enabled

    def record_recall_result(self, res: RecallCheckResult) -> None:
        """Record recall attempt; keep prior valid recall payload when check fails."""
        self._last_attempt_at = res.checked_at
        self._check_status = res.status
        self._error_code = res.error_code
        country = res.provider_country.strip().upper() if res.provider_country else "IT"
        self._provider_country = country if country in RECALL_PROVIDERS else "IT"
        self._portal_url = _valid_https_url(res.portal_url, self._provider_country)

        if res.status == "ok":
            self._count = res.count
            self._duration = res.duration
            self._upgrades = tuple(res.upgrades)
            self._last_ok_at = res.checked_at

    def recall_snapshot(self) -> RecallSnapshot:
        """Return immutable snapshot of cached VIN recall state."""
        return RecallSnapshot(
            count=self._count,
            duration=self._duration,
            upgrades=self._upgrades,
            last_ok_at=self._last_ok_at,
            last_attempt_at=self._last_attempt_at,
            check_status=self._check_status,
            error_code=self._error_code,
            provider_country=self._provider_country,
            portal_url=self._portal_url,
            recall_enabled=self._recall_enabled,
        )
