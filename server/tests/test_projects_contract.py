"""Public adapter behavior for the supplied Projects contract."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from projects import client
from projects import projects_pb2 as messages


class ProjectsContractTests(unittest.TestCase):
    def test_delete_preserves_a_provider_decline(self):
        result = messages.DeleteProjectResponse(
            success=False, error_message="Hardware is still checked out",
        )
        with patch.object(client, "call", return_value=result):
            status, payload = client.delete_project({
                "orgId": "AUS", "projectId": "P1", "userId": "user-1",
            })
        self.assertEqual(status, 200)
        self.assertEqual(payload, {
            "success": False, "errorMessage": "Hardware is still checked out",
        })

    def test_get_project_preserves_existing_id_and_separate_agency(self):
        for agency in ("AUS", "DAL", "TEX"):
            for project_id in ("P1", "custom:id", "DAL:P1"):
                with self.subTest(agency=agency, project_id=project_id):
                    result = messages.GetProjectResponse(project_info=messages.Project(
                        org_id=agency, project_id=project_id, project_name="Library",
                    ))
                    with patch.object(client, "call", return_value=result) as provider:
                        status, payload = client.get_project(project_id, agency)
                    self.assertEqual(status, 200)
                    request = provider.call_args.args[1]
                    self.assertEqual((request.org_id, request.project_id), (agency, project_id))
                    self.assertEqual(payload["projectInfo"]["projectId"], project_id)

    def test_get_project_rejects_wrong_project_or_agency_response(self):
        for agency, project_id in (("DAL", "P1"), ("AUS", "AUS:P1"), ("AUS", "P2")):
            result = messages.GetProjectResponse(project_info=messages.Project(org_id=agency, project_id=project_id))
            with patch.object(client, "call", return_value=result):
                with self.assertRaises(client.ProjectsServiceError) as error:
                    client.get_project("P1", "AUS")
            self.assertEqual(error.exception.status_code, 502)

    def test_user_filter_is_forwarded_with_agency_and_project_filters(self):
        with patch.object(client, "call", return_value=messages.SearchProjectsResponse()) as provider:
            status, payload = client.search_projects({
                "orgId": "AUS", "projectId": "P1", "userId": "user-1",
            })
        self.assertEqual((status, payload), (200, {"projectList": []}))
        request = provider.call_args.args[1]
        self.assertEqual(getattr(request, "user_id", None), "user-1")
        self.assertEqual((request.org_id, request.project_id), ("AUS", "P1"))

    def test_search_preserves_membership_ids_without_numeric_conversion(self):
        result = messages.SearchProjectsResponse(project_list=[messages.ProjectSummary(
            org_id="AUS", project_id="P1", project_name="Library",
            joined_users=["0007", "user-2"],
        )])
        with patch.object(client, "call", return_value=result):
            status, payload = client.search_projects({"orgId": "AUS"})
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"projectList": [{
            "orgId": "AUS", "projectId": "P1", "projectName": "Library",
            "joined_users": ["0007", "user-2"],
        }]})
