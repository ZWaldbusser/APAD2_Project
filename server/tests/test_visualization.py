from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app
from auth_support import authenticate
from projects import projects_pb2
from services import visualization


def hardware_page(page, total, *items):
    return {"page": page, "total": total, "items": items}


def hardware_pool(pool_id, name, total, out):
    return {"id": pool_id, "name": name, "total": total, "out": out, "available": total - out}


class VisualizationTests(unittest.TestCase):
    def setUp(self):
        self.headers = authenticate(self, agency="DAL")
        self.http = app.app.test_client()
        self.projects = self.enterContext(patch.object(
            visualization.projects, "call",
            return_value=projects_pb2.SearchProjectsResponse(project_list=[
                projects_pb2.ProjectSummary(project_id="P1", org_id="DAL"),
            ]),
        ))
        self.inventory = self.enterContext(patch.object(
            visualization.hardware_db, "get_all_hardware",
            return_value=hardware_page(1, 0),
        ))

    def test_counts_verified_projects_and_all_shared_inventory_pages(self):
        self.inventory.side_effect = [
            hardware_page(1, 3, hardware_pool("H1", "Monitor", 5, 2)),
            hardware_page(2, 3, hardware_pool("H2", "Monitor", 3, 1),
                          hardware_pool("H3", "Laptop", 2, 0)),
        ]
        response = self.http.get("/api/visualization", headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.cache_control.no_store)
        self.assertEqual(response.json["sources"], {"projects": "ok", "hardware": "ok"})
        self.assertEqual(response.json["pipelines"], [])
        self.assertEqual({row["key"]: row["value"] for row in response.json["metrics"]}, {
            "projects": 1, "hwCapacity": 10, "hwOut": 3, "hwAvailable": 7,
        })
        self.assertEqual(response.json["hardware"], [
            {"name": "Laptop", "capacity": 2, "out": 0, "available": 2},
            {"name": "Monitor", "capacity": 8, "out": 3, "available": 5},
        ])
        self.assertEqual(self.projects.call_args.args[1].org_id, "DAL")
        self.assertEqual(self.projects.call_args.kwargs["timeout_seconds"], 8)
        self.assertEqual([call.args[0]["page"] for call in self.inventory.call_args_list], [1, 2])

    def test_foreign_agency_and_anonymous_requests_are_rejected_before_fetching(self):
        self.assertEqual(self.http.get("/api/visualization").status_code, 401)
        self.assertEqual(self.http.get("/api/visualization?orgId=AUS", headers=self.headers).status_code, 403)
        self.projects.assert_not_called()
        self.inventory.assert_not_called()

    def test_foreign_projects_do_not_discard_valid_empty_inventory(self):
        self.projects.return_value = projects_pb2.SearchProjectsResponse(project_list=[
            projects_pb2.ProjectSummary(project_id="P1", org_id="AUS"),
        ])
        result = self.http.get("/api/visualization", headers=self.headers).json
        self.assertEqual(result["sources"], {"projects": "unavailable", "hardware": "ok"})
        self.assertEqual([row["value"] for row in result["metrics"]], [None, 0, 0, 0])

    def test_incomplete_inventory_does_not_discard_project_count(self):
        self.inventory.side_effect = [
            hardware_page(1, 3, hardware_pool("H1", "Monitor", 5, 2)),
            hardware_page(2, 3),
        ]
        response = self.http.get("/api/visualization", headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["sources"], {"projects": "ok", "hardware": "unavailable"})
        self.assertEqual([row["value"] for row in response.json["metrics"]], [1, None, None, None])
        self.assertEqual(response.json["hardware"], [])
