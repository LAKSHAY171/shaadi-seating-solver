"""Deterministic synthetic Indian wedding dataset generator (30-400 guests)."""

from __future__ import annotations

import math
import random
from typing import Any


ZONES = ["stage_front", "main_hall", "quiet_corner", "exit_near"]
DIETS = ["veg", "jain", "non_veg", "vegan"]


def generate_wedding(
    num_guests: int,
    seed: int = 42,
    max_solve_seconds: float = 15.0,
    num_workers: int = 1,
    allow_relaxation: bool = True,
    force_strict_infeasible: bool = False,
) -> dict[str, Any]:
    """Generate a schema-valid synthetic wedding seating input for N guests."""
    rng = random.Random(seed)
    table_cap = 10
    # ~15% slack capacity, capped at 50 tables
    num_tables = min(50, max(3, math.ceil((num_guests * 1.15) / table_cap)))
    if num_tables * table_cap < num_guests:
        table_cap = math.ceil(num_guests / num_tables)

    tables = []
    for t in range(num_tables):
        if t < max(1, num_tables // 5):
            zone = "stage_front"
        elif t < max(2, (num_tables * 3) // 5):
            zone = "main_hall"
        elif t < max(3, (num_tables * 4) // 5):
            zone = "quiet_corner"
        else:
            zone = "exit_near"
        tables.append(
            {
                "table_id": f"T{t + 1}",
                "name": f"Table {t + 1}",
                "capacity": table_cap,
                "zone": zone,
                "wheelchair_accessible": (t % 3 == 0),
            }
        )

    num_families = max(3, num_guests // 12)
    guests: list[dict[str, Any]] = []
    party_counter = 1
    idx = 0
    while idx < num_guests:
        fam = f"F{(idx // 12) % num_families + 1}"
        side = ["bride", "groom", "mutual"][idx % 3]
        # Create parties of 1-3 guests
        p_size = min(rng.choice([1, 1, 2, 2, 3]), num_guests - idx)
        pid = f"P{party_counter}" if p_size >= 2 else None
        party_counter += 1
        for k in range(p_size):
            g_id = f"G{idx + 1}"
            is_elder = (idx % 9 == 0)
            is_vip = (idx % 15 == 0)
            is_wc = (idx % 25 == 0)
            guests.append(
                {
                    "guest_id": g_id,
                    "name": f"Guest {idx + 1}",
                    "family_group": fam,
                    "side": side,
                    "age_group": "elder" if is_elder else ("child" if idx % 11 == 0 else "adult"),
                    "vip": is_vip,
                    "wheelchair_required": is_wc,
                    "seats_required": 1,
                    "dietary": rng.choices(DIETS, weights=[50, 15, 25, 10])[0],
                    "party_id": pid,
                }
            )
            idx += 1

    must_separate: list[dict[str, Any]] = []
    keep_together: list[dict[str, Any]] = []
    avoid_together: list[dict[str, Any]] = []
    hard_zones: list[dict[str, Any]] = []
    soft_zones: list[dict[str, Any]] = []

    # Add realistic pairwise constraints across different parties
    gids = [g["guest_id"] for g in guests]
    for k in range(max(1, num_guests // 15)):
        a, b = rng.sample(gids, 2)
        if guests[int(a[1:]) - 1]["party_id"] != guests[int(b[1:]) - 1]["party_id"] or guests[int(a[1:]) - 1]["party_id"] is None:
            must_separate.append({"constraint_id": f"ms_{k + 1}", "guest_a": a, "guest_b": b})

    for k in range(max(1, num_guests // 10)):
        a, b = rng.sample(gids, 2)
        keep_together.append({"constraint_id": f"kt_{k + 1}", "guest_a": a, "guest_b": b})

    for k in range(max(1, num_guests // 12)):
        a, b = rng.sample(gids, 2)
        avoid_together.append({"constraint_id": f"av_{k + 1}", "guest_a": a, "guest_b": b})

    for k, g in enumerate(guests):
        if g["vip"] and k % 2 == 0:
            soft_zones.append(
                {"constraint_id": f"sz_{k + 1}", "guest_id": g["guest_id"], "preferred_zones": ["stage_front"]}
            )

    if force_strict_infeasible:
        # Force a relaxable strict infeasibility: (num_tables + 1) mutually separated guests
        clique_gids = []
        seen_parties: set[str] = set()
        for g in guests:
            pid = g["party_id"]
            if pid is None or pid not in seen_parties:
                clique_gids.append(g["guest_id"])
                if pid is not None:
                    seen_parties.add(pid)
            if len(clique_gids) == num_tables + 1:
                break
        c_idx = len(must_separate) + 1
        for i in range(len(clique_gids)):
            for j in range(i + 1, len(clique_gids)):
                must_separate.append(
                    {"constraint_id": f"ms_inf_{c_idx}", "guest_a": clique_gids[i], "guest_b": clique_gids[j]}
                )
                c_idx += 1

    return {
        "schema_version": "1.0.0",
        "event": {
            "event_id": f"synth-{num_guests}-s{seed}",
            "name": f"Synthetic {num_guests}-Guest Wedding",
            "max_solve_seconds": max_solve_seconds,
            "random_seed": seed,
            "num_workers": num_workers,
            "allow_relaxation": allow_relaxation,
        },
        "tables": tables,
        "guests": guests,
        "constraints": {
            "must_together": [],
            "must_separate": must_separate,
            "keep_together": keep_together,
            "avoid_together": avoid_together,
            "hard_zone_preferences": hard_zones,
            "soft_zone_preferences": soft_zones,
        },
    }
