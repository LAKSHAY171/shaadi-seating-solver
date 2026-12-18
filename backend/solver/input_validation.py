"""Input validation and normalization against schemas/seating_input.schema.json."""

from __future__ import annotations

import copy
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

_REPO_ROOT = Path(__file__).resolve().parents[2]
_INPUT_SCHEMA_PATH = _REPO_ROOT / "schemas" / "seating_input.schema.json"
_OUTPUT_SCHEMA_PATH = _REPO_ROOT / "schemas" / "seating_output.schema.json"

DEFAULT_SOFT_WEIGHTS: dict[str, int] = {
    "family_cohesion": 10,
    "vip_stage_proximity": 8,
    "elder_preference": 6,
    "dietary_grouping": 3,
    "keep_together_default": 8,
    "avoid_together_default": 12,
    "soft_zone_preference_default": 5,
    "table_balance": 0,
}


@lru_cache(maxsize=1)
def get_input_validator() -> Draft202012Validator:
    """Return a cached Draft 2020-12 validator for the input schema."""
    schema = json.loads(_INPUT_SCHEMA_PATH.read_text(encoding="utf-8"))
    return Draft202012Validator(schema)


@lru_cache(maxsize=1)
def get_output_validator() -> Draft202012Validator:
    """Return a cached Draft 2020-12 validator for the output schema."""
    schema = json.loads(_OUTPUT_SCHEMA_PATH.read_text(encoding="utf-8"))
    return Draft202012Validator(schema)


def validate_and_normalize(raw_input: Any) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """Validate raw input against seating_input.schema.json and apply documented defaults."""
    if not isinstance(raw_input, dict):
        return None, [
            {
                "conflict_id": "schema_violation_root",
                "constraint_ids": [],
                "severity": "hard",
                "category": "SCHEMA_VIOLATION",
                "description": "Input payload must be a JSON object.",
                "involved_guest_ids": [],
                "suggested_relaxation": None,
            }
        ]

    validator = get_input_validator()
    errors = sorted(validator.iter_errors(raw_input), key=lambda e: list(e.path))
    if errors:
        conflicts = []
        for idx, err in enumerate(errors[:10], start=1):
            path_str = ".".join(str(p) for p in err.path) or "<root>"
            conflicts.append(
                {
                    "conflict_id": f"schema_violation_{idx}",
                    "constraint_ids": [],
                    "severity": "hard",
                    "category": "SCHEMA_VIOLATION",
                    "description": f"Schema validation error at '{path_str}': {err.message}",
                    "involved_guest_ids": [],
                    "suggested_relaxation": None,
                }
            )
        return None, conflicts

    data = copy.deepcopy(raw_input)

    # Normalize event defaults
    event = data["event"]
    event.setdefault("max_solve_seconds", 15)
    event.setdefault("random_seed", 42)
    event.setdefault("num_workers", 1)
    event.setdefault("allow_relaxation", True)

    # Normalize guest defaults
    for guest in data["guests"]:
        guest.setdefault("age_group", "adult")
        guest.setdefault("vip", False)
        guest.setdefault("wheelchair_required", False)
        guest.setdefault("seats_required", 1)
        guest.setdefault("dietary", "veg")
        guest.setdefault("party_id", None)
        guest.setdefault("pinned_table_id", None)

    # Normalize constraints & soft_weights defaults
    constraints = data["constraints"]
    for key in (
        "must_together",
        "must_separate",
        "keep_together",
        "avoid_together",
        "hard_zone_preferences",
        "soft_zone_preferences",
    ):
        constraints.setdefault(key, [])

    raw_weights = constraints.setdefault("soft_weights", {})
    for w_key, w_default in DEFAULT_SOFT_WEIGHTS.items():
        raw_weights.setdefault(w_key, w_default)

    # Apply weight precedence and hard_zone relaxable default
    for item in constraints["keep_together"]:
        if "weight" not in item:
            item["weight"] = raw_weights["keep_together_default"]

    for item in constraints["avoid_together"]:
        if "weight" not in item:
            item["weight"] = raw_weights["avoid_together_default"]

    for item in constraints["soft_zone_preferences"]:
        if "weight" not in item:
            item["weight"] = raw_weights["soft_zone_preference_default"]

    for item in constraints["hard_zone_preferences"]:
        item.setdefault("relaxable", True)

    return data, []
