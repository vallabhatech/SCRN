"""Normalize supported ledger records; evaluation outcomes never reach detection."""
import csv
import hashlib
import io
import json
import re
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

FIELDS = (
    "tx_id event_time observed_at from_bank from_account to_bank to_account "
    "amount currency payment_rail channel"
).split()
OPTIONAL_CANONICAL_FIELDS = {"received_amount", "receiving_currency"}
IBM = [
    "Timestamp",
    "From Bank",
    "Account",
    "To Bank",
    "Account",
    "Amount Received",
    "Receiving Currency",
    "Amount Paid",
    "Payment Currency",
    "Payment Format",
    "Is Laundering",
]
IBM_CURRENCY_NAMES = {
    "US DOLLAR": "USD",
    "US DOLLARS": "USD",
    "EURO": "EUR",
    "UK POUND": "GBP",
    "POUND STERLING": "GBP",
    "YUAN": "CNY",
    "CHINESE YUAN": "CNY",
    "YEN": "JPY",
    "JAPANESE YEN": "JPY",
    "RUPEE": "INR",
    "INDIAN RUPEE": "INR",
    "RUBLE": "RUB",
    "RUSSIAN RUBLE": "RUB",
    "BRAZIL REAL": "BRL",
    "AUSTRALIAN DOLLAR": "AUD",
    "CANADIAN DOLLAR": "CAD",
    "MEXICAN PESO": "MXN",
    "SWISS FRANC": "CHF",
    "BITCOIN": "BTC",
}


def stamp(value, ibm=False):
    if ibm:
        dt = datetime.strptime(value, "%Y/%m/%d %H:%M").replace(tzinfo=timezone.utc)
    else:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            raise ValueError("Timestamps require an explicit UTC offset")
    return dt.astimezone(timezone.utc).isoformat(timespec="microseconds")


def amount(value):
    try:
        number = Decimal(value)
    except (InvalidOperation, TypeError, ValueError) as error:
        raise ValueError("Invalid amount") from error
    if (
        not number.is_finite()
        or number < 0
        or number > Decimal("1e18")
        or number.as_tuple().exponent < -12
    ):
        raise ValueError("Amount outside supported range")
    return format(number, "f")


def currency_code(value, allow_legacy_label=False):
    normalized = value.strip().upper()
    if re.fullmatch(r"[A-Z]{3}", normalized):
        return normalized
    if allow_legacy_label:
        # The legacy HI-Small export uses provider labels in some releases.
        # Normalize known labels and retain unknown labels verbatim (uppercased)
        # rather than rejecting historical rows or guessing an FX conversion.
        return IBM_CURRENCY_NAMES.get(normalized, normalized)
    raise ValueError("Currency must be a three-letter code")


def read_csv(stream, with_labels=False):
    rows = csv.reader(stream, strict=True)
    header = next(rows, [])
    ibm = header == IBM or header == [*IBM[:4], "Account.1", *IBM[5:]]
    if not ibm:
        fields = set(header)
        if (
            len(fields) != len(header)
            or not set(FIELDS).issubset(fields)
            or fields - set(FIELDS) - OPTIONAL_CANONICAL_FIELDS
        ):
            raise ValueError(
                "Use the canonical ledger header or original HI-Small header"
            )

    occurrences = Counter()
    for line, row in enumerate(rows, 2):
        try:
            if len(row) != len(header):
                raise ValueError("Missing field")
            for field, value in zip(header, row):
                if not value.strip() and field not in OPTIONAL_CANONICAL_FIELDS:
                    raise ValueError("Missing field")

            label = None
            if ibm:
                date, fb, fa, tb, ta, received, rc, paid, pc, rail = row[:10]
                # HI-Small has no source transaction ID. This preserves the
                # repository's existing fingerprint format for compatibility.
                fingerprint = hashlib.sha256(json.dumps(row[:10]).encode()).hexdigest()
                occurrences[fingerprint] += 1
                event = dict(
                    zip(
                        FIELDS,
                        [
                            f"ibm-{fingerprint}-{occurrences[fingerprint]}",
                            stamp(date, True),
                            stamp(date, True),
                            fb,
                            fa,
                            tb,
                            ta,
                            amount(paid),
                            currency_code(pc, allow_legacy_label=True),
                            rail,
                            rail,
                        ],
                    )
                )
                event.update(
                    received=amount(received),
                    receiving_currency=currency_code(rc, allow_legacy_label=True),
                    identity_method="content-fingerprint-occurrence",
                )
                if with_labels:
                    label = int(row[10])
            else:
                event = dict(zip(header, row))
                event.update(
                    event_time=stamp(event["event_time"]),
                    observed_at=stamp(event["observed_at"]),
                    amount=amount(event["amount"]),
                    currency=currency_code(event["currency"]),
                )
                event.update(
                    received=amount(event.get("received_amount") or event["amount"]),
                    receiving_currency=currency_code(
                        event.get("receiving_currency") or event["currency"]
                    ),
                    identity_method="source-transaction-id",
                )
                event.pop("received_amount", None)

            if event["observed_at"] < event["event_time"]:
                raise ValueError("Receipt predates event")
            yield event, label
        except (ValueError, OverflowError, csv.Error) as exc:
            raise ValueError(f"Row {line}: {exc}") from exc


def parse(text):
    try:
        return [
            event
            for event, _ in read_csv(io.StringIO(text.lstrip("\ufeff")))
        ]
    except csv.Error as error:
        raise ValueError(f"Invalid CSV: {error}") from error
