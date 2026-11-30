"""Assemble current Integration metrics from independently available sources."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import logging
from time import monotonic

import hardwareDatabase as hardware_db
from hardware.client import HardwareServiceError
from projects import client as projects

logger = logging.getLogger(__name__)
_SOURCE_TIMEOUT = 8
_PAGE_SIZE = 100


def _project_count(agency):
    _, response = projects.search_projects({"orgId": agency}, timeout_seconds=_SOURCE_TIMEOUT)
    return len({project["projectId"] for project in response["projectList"] if project["projectId"]})


def _shared_inventory():
    deadline = monotonic() + _SOURCE_TIMEOUT
    page = 1
    expected_total = None
    ids = set()
    summaries = {}
    while True:
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise HardwareServiceError("Shared inventory lookup timed out", 504)
        result = hardware_db.get_all_hardware(
            {"page": page, "size": _PAGE_SIZE}, timeout_seconds=remaining,
        )
        if expected_total is None:
            expected_total = result["total"]
        if result["page"] != page or result["total"] != expected_total or expected_total < 0:
            raise HardwareServiceError("Inconsistent shared inventory pages", 502)
        for row in result["items"]:
            inventory_id = row["id"]
            name = row["name"].strip()
            total, out, available = row["total"], row["out"], row["available"]
            if (not inventory_id or inventory_id in ids or not name
                    or not 0 <= out <= total or available != total - out):
                raise HardwareServiceError("Invalid shared inventory record", 502)
            ids.add(inventory_id)
            summary = summaries.setdefault(name, {"name": name, "capacity": 0, "out": 0, "available": 0})
            summary["capacity"] += total
            summary["out"] += out
            summary["available"] += available

        if len(ids) == expected_total:
            return sorted(summaries.values(), key=lambda summary: summary["name"].casefold())
        if len(ids) > expected_total or not result["items"]:
            raise HardwareServiceError("Incomplete shared inventory response", 502)
        page += 1


def get_visualization(agency):
    project_count = None
    inventory = None
    with ThreadPoolExecutor(max_workers=2) as pool:
        projects_future = pool.submit(_project_count, agency)
        hardware_future = pool.submit(_shared_inventory)
        try:
            project_count = projects_future.result()
        except projects.ProjectsServiceError as error:
            logger.warning("Integration Projects metrics unavailable (status %s)", error.status_code)
        try:
            inventory = hardware_future.result()
        except HardwareServiceError as error:
            logger.warning("Integration Hardware metrics unavailable (status %s)", error.status_code)

    metrics = [{"key": "projects", "label": "Agency projects", "value": project_count}]
    for key, label, field in (
        ("hwCapacity", "Shared inventory units", "capacity"),
        ("hwOut", "Shared units checked out", "out"),
        ("hwAvailable", "Shared units available", "available"),
    ):
        metrics.append({
            "key": key, "label": label,
            "value": None if inventory is None else sum(row[field] for row in inventory),
        })

    return {
        "metrics": metrics,
        "hardware": inventory if inventory is not None else [],
        "pipelines": [],
        "sources": {
            "projects": "unavailable" if project_count is None else "ok",
            "hardware": "unavailable" if inventory is None else "ok",
        },
        "generatedAt": (
            datetime.now(timezone.utc).isoformat()
            if project_count is not None or inventory is not None else None
        ),
    }
