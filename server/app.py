# Flask entry point for the Users, Projects, and Hardware API adapters.

from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from projects.client import ProjectsServiceError, query_hardware_project as _query_project
from routes.projects import create_blueprint as create_projects_blueprint
import hardwareDatabase as hardware_db
from hardware.client import HardwareServiceError
from routes.users import create_blueprint as create_users_blueprint
from users.client import UsersServiceError, validate_access_token
from users.vendor_directory import remove_saved_vendor, save_vendor
from request_scope import agency_data, json_object, reject, require_text
from services.vendor_rankings import get_vendor_rankings
from services.visualization import get_visualization
from edge import create_edge, EdgeUnavailable, InvalidSnapshot

from functools import wraps

app = Flask(__name__)
CORS(app)
app.extensions["edge"] = create_edge()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CLIENT_DIST = os.path.abspath(os.path.join(BASE_DIR, "..", "client", "dist"))
CLIENT_BUILD_EXISTS = os.path.isdir(CLIENT_DIST)

@app.errorhandler(RuntimeError)
def handle_runtime_error(error):
    return jsonify({"error": str(error)}), 503


@app.errorhandler(ProjectsServiceError)
@app.errorhandler(HardwareServiceError)
@app.errorhandler(UsersServiceError)
@app.errorhandler(EdgeUnavailable)
@app.errorhandler(InvalidSnapshot)
def handle_upstream_service_error(error):
    return jsonify({"error": str(error)}), error.status_code


def token_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        auth_header = request.headers.get("Authorization", "")
        token = auth_header.replace("Bearer ", "") if auth_header else None
        if not token:
            return jsonify({"error": "Missing token"}), 401

        # Access tokens from the Users service (2FA login), checked by its gRPC API.
        try:
            request.user_id, request.agency_code = validate_access_token(token)
        except UsersServiceError as error:
            if error.status_code == 401:
                return jsonify({"error": "Invalid or expired token"}), 401
            raise  # service unavailable etc. -> handled as 503, never allowed through
        if not request.user_id:
            return jsonify({"error": "Account identity is unavailable"}), 401
        if request.agency_code not in {"AUS", "DAL", "TEX"}:
            return jsonify({"error": "Account has no supported agency"}), 403
        request.access_token = token
        return f(*args, **kwargs)
    return decorated

# Health check route to confirm the server is running

@app.route("/", methods=["GET"])
def home():
    if CLIENT_BUILD_EXISTS:
        return send_from_directory(CLIENT_DIST, "index.html")
    return jsonify({"message": "Flask server is running"}), 200


@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def serve_react_app(path):
    if path.startswith("api/"):
        return jsonify({"error": "Not found"}), 404

    if CLIENT_BUILD_EXISTS:
        candidate_path = os.path.join(CLIENT_DIST, path)
        if path and os.path.isfile(candidate_path):
            return send_from_directory(CLIENT_DIST, path)
        return send_from_directory(CLIENT_DIST, "index.html")

    return jsonify({"error": "Not found"}), 404


app.register_blueprint(create_users_blueprint(), url_prefix="/api/users-service")
app.register_blueprint(create_projects_blueprint(token_required), url_prefix="/api/projects-service")


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "edge": app.extensions["edge"].health()})


@app.route("/api/visualization", methods=["GET"])
@token_required
def visualization():
    agency = agency_data(request.args)["orgId"]
    response = jsonify(get_visualization(agency))
    response.cache_control.no_store = True
    return response


@app.route("/api/integration/vendor-rankings", methods=["POST"])
@token_required
def vendor_rankings():
    data = agency_data(json_object())
    require_text(data, "projectId", "hardwareId")
    quantity = data.get("quantity")
    if type(quantity) is not int or not 0 < quantity <= 2**31 - 1:
        reject("Quantity must be a positive whole number up to 2147483647")
    response = jsonify(get_vendor_rankings(
        data["projectId"], request.agency_code, request.user_id,
        data["hardwareId"], quantity, access_token=request.access_token,
    ))
    response.cache_control.no_store = True
    return response


@app.route("/api/integration/vendor-watchlist", methods=["POST", "DELETE"])
@token_required
def update_watchlist_vendor():
    data = agency_data(json_object())
    require_text(data, "vendorName")
    saved = request.method == "POST"
    operation = save_vendor if saved else remove_saved_vendor
    operation(request.access_token, request.agency_code, data["vendorName"])
    return jsonify({"saved": saved})


# Hardware routes (view hardware, checkout, check-in)

@app.route("/api/hardware", methods=["POST"])
def get_hardware():
    try:
        data = request.get_json(silent=True)
        if data is None:
            data = {}
        if not isinstance(data, dict):
            return jsonify({"error": "Hardware list request body must be an object"}), 400
        status, payload = app.extensions["edge"].read(
            "hardware", "catalog", "public", data,
            lambda: (200, hardware_db.get_all_hardware(params=data)),
        )
        return jsonify(payload), status
    except RuntimeError as e:
        return jsonify({"error": str(e)}), getattr(e, "status_code", 503)


@app.route("/api/hardware/<hardware_id>/qr", methods=["GET"])
@token_required
def get_hardware_qr(hardware_id):
    return jsonify(hardware_db.get_hardware_qr(hardware_id))


@app.route("/api/hardware/availability", methods=["POST"])
@token_required
def get_hardware_availability():
    data = agency_data(json_object())
    require_text(data, "hardware_id")
    response = jsonify(hardware_db.get_availability(data["hardware_id"]))
    response.cache_control.no_store = True
    return response


@app.route("/api/hardware/checkout", methods=["POST"])
@token_required
def checkout_hardware():
    data = agency_data(json_object())

    if not data or "name" not in data or "quantity" not in data or "projectId" not in data:
        return jsonify({"error": "name, quantity, and projectId are required"}), 400

    if type(data["quantity"]) is not int or data["quantity"] <= 0:
        return jsonify({"error": "quantity must be a positive integer"}), 400
    require_text(data, "projectId", "name")
    if not _query_project(data["projectId"], request.agency_code):
        return jsonify({"error": "Project not found"}), 404

    success, message = hardware_db.checkout_hardware(
        data["name"], data["quantity"], data["projectId"], request.user_id,
        hardware_id=data.get("hardwareId"),
    )

    if not success:
        return jsonify({"error": message}), 400

    return jsonify({"message": message}), 200


@app.route("/api/hardware/checkin", methods=["POST"])
@token_required
def checkin_hardware():
    data = agency_data(json_object())

    if not data or "name" not in data or "quantity" not in data or "projectId" not in data:
        return jsonify({"error": "name, quantity, and projectId are required"}), 400

    if type(data["quantity"]) is not int or data["quantity"] <= 0:
        return jsonify({"error": "quantity must be a positive integer"}), 400
    require_text(data, "projectId", "name")
    project = _query_project(data["projectId"], request.agency_code)
    if not project:
        return jsonify({"error": "Project not found"}), 404

    success, message = hardware_db.checkin_hardware(
        data["name"], data["quantity"], data["projectId"], request.user_id,
        hardware_id=data.get("hardwareId"),
    )

    if not success:
        return jsonify({"error": message}), 400

    return jsonify({"message": message}), 200


@app.route("/api/listAllocations", methods=["POST"])
@token_required
def get_allocations():
    data = agency_data(json_object())
    project_id = data.get("projectId") or data.get("project_id")
    if not isinstance(project_id, str) or not project_id.strip():
        reject("Project ID is required")
    data["projectId"] = project_id
    data["project_id"] = project_id
    def live():
        if not _query_project(project_id, request.agency_code):
            reject("Project not found", 404)
        return hardware_db.get_allocations(params=data)
    status, payload = app.extensions["edge"].read(
        "hardware", "allocations", request.agency_code, data, live,
    )
    return jsonify(payload), status


@app.route("/api/hardware/<hardware_id>/allocations/<project_id>", methods=["POST"])
@token_required
def set_allocation(hardware_id, project_id):
    data = agency_data(json_object())
    if type(data.get("quantity")) is not int or not 0 <= data["quantity"] <= 1000000:
        return jsonify({"error": "quantity must be an integer between 0 and 1000000"}), 400
    if type(data.get("expected_version")) is not int or not 1 <= data["expected_version"] <= 1000000:
        return jsonify({"error": "expected_version must be an integer between 1 and 1000000"}), 400
    if not isinstance(data.get("reason"), str) or not 3 <= len(data["reason"]) <= 1000:
        return jsonify({"error": "reason must be between 3 and 1000 characters"}), 400
    if not _query_project(project_id, request.agency_code):
        return jsonify({"error": "Project not found"}), 404
    status, payload = hardware_db.set_allocation(hardware_id, project_id, {
        "expected_version": data["expected_version"],
        "reason": data["reason"],
        "quantity": data["quantity"],
    })
    return jsonify(payload), status


if __name__ == "__main__":
    app.run(
        debug=os.getenv("FLASK_DEBUG") == "1",
        host="0.0.0.0",
        port=int(os.getenv("PORT", 5050)),
    )
