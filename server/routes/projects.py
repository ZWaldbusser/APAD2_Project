"""Browser routes for the Projects API contract (gRPC transport)."""

import logging

from flask import Blueprint, current_app, jsonify, request
from request_scope import agency_data, json_object, reject, require_text
from users import client as users_api
from projects.client import (
    create_project, join_project, leave_project,
    search_projects, get_project, delete_project,
    get_unit_price, get_department_spend, get_budget_context,
)
import hardwareDatabase as hardware_db

log = logging.getLogger(__name__)


def _membership_data():
    data = agency_data(json_object())
    data["userId"] = request.user_id
    require_text(data, "projectId")
    profile = users_api.get_profile(request.access_token).get("user")
    if (not isinstance(profile, dict)
            or type(profile.get("id")) not in (str, int)
            or str(profile["id"]) != str(request.user_id)
            or profile.get("agencyCode") != request.agency_code):
        raise users_api.UsersServiceError("Account profile could not be verified", 502)
    username = profile.get("username")
    if not isinstance(username, str) or not username.strip():
        raise users_api.UsersServiceError("Account username is unavailable. Please try again.", 502)
    # Never use either browser-supplied spelling as identity evidence.
    data["userName"] = username.strip()
    return data


def create_blueprint(token_required):
    routes = Blueprint("projects", __name__)

    @routes.route("/projects/<project_id>", methods=["GET"])
    @token_required
    def project_detail(project_id):
        org_id = agency_data(request.args)["orgId"]
        status, payload = current_app.extensions["edge"].read(
            "projects", "detail", org_id, {"projectId": project_id},
            lambda: get_project(project_id, org_id),
        )
        return jsonify(payload), status

    @routes.route("/projects/create_project", methods=["POST"])
    @token_required
    def create():
        data = agency_data(json_object())
        data["creatorId"] = request.user_id
        require_text(data, "projectId", "projectName", "projectDesc")
        if type(data.get("budget")) is not int or not 0 <= data["budget"] <= 2**63 - 1:
            reject("Budget must be a nonnegative whole-dollar amount")
        items = data.get("hardwareList", [])
        if not isinstance(items, list):
            reject("hardwareList must be a list")
        for item in items:
            if not isinstance(item, dict):
                reject("Each hardware allocation must be an object")
            require_text(item, "hardwareId")
            if type(item.get("allocation")) is not int or not 0 < item["allocation"] <= 2**31 - 1:
                reject("Each allocation must be a positive whole number")
        _, stale = hardware_db.get_allocations(params={"project_id": data["projectId"]})
        for alloc in stale.get("items", []):
            if alloc.get("quantity", 0) > 0:
                hardware_db.deallocate(alloc["hardware_id"], data["projectId"])

        status, payload = create_project(data)
        return jsonify(payload), status

    @routes.route("/projects/join_project", methods=["POST"])
    @token_required
    def join():
        status, payload = join_project(_membership_data())
        return jsonify(payload), status

    @routes.route("/projects/leave_project", methods=["POST"])
    @token_required
    def leave():
        status, payload = leave_project(_membership_data())
        return jsonify(payload), status

    @routes.route("/projects/delete_project", methods=["POST"])
    @token_required
    def delete():
        data = agency_data(json_object())
        data["userId"] = request.user_id
        require_text(data, "projectId")
        project_id = data["projectId"]
        org_id = data["orgId"]

        _, project_data = get_project(project_id, org_id)
        project_info = project_data.get("projectInfo", project_data)
        if str(project_info.get("creatorId")) != str(request.user_id):
            reject("Only the project creator can delete this project", 403)

        _, alloc_data = hardware_db.get_allocations(params={"project_id": project_id})
        for alloc in alloc_data.get("items", []):
            if alloc.get("quantity", 0) > 0:
                hardware_db.deallocate(alloc["hardware_id"], project_id)

        status, payload = delete_project(data)
        return jsonify(payload), status

    @routes.route("/projects/search_project", methods=["POST"])
    @token_required
    def search():
        data = agency_data(json_object())
        if any(data.get(key) not in (None, "") for key in ("userId", "user_id")):
            data["userId"] = request.user_id
        data.pop("user_id", None)
        status, payload = current_app.extensions["edge"].read(
            "projects", "search", request.agency_code, data, lambda: search_projects(data),
        )
        return jsonify(payload), status

    @routes.route("/get_unit_price", methods=["POST"])
    @token_required
    def unit_price():
        status, payload = get_unit_price(request.get_json(silent=True) or {})
        return jsonify(payload), status

    @routes.route("/get_department_spend", methods=["POST"])
    @token_required
    def department_spend():
        status, payload = get_department_spend(request.get_json(silent=True) or {})
        return jsonify(payload), status

    @routes.route("/get_budget_context", methods=["POST"])
    @token_required
    def budget_context():
        status, payload = get_budget_context(agency_data(json_object()))
        return jsonify(payload), status

    return routes
