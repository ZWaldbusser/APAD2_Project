import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Swal from "sweetalert2";
import App from "../App";
import { request } from "../services/http";

vi.mock("../services/http", () => ({ request: vi.fn() }));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const project = {
  orgId: "AUS", projectId: "P1", projectName: "Owned project",
  projectDesc: "Public resources", creatorId: "0007", budget: 10,
  joined_users: ["0007"], hardwareList: [],
};

beforeEach(() => {
  // Keep the real alert DOM, without CSS animation events jsdom cannot deliver.
  const fire = Swal.fire.bind(Swal);
  vi.spyOn(Swal, "fire").mockImplementation((options) => fire({
    ...options, showClass: { popup: "" }, hideClass: { popup: "" },
  }));
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {},
  }));
  localStorage.setItem("token", "test-only-access");
  sessionStorage.clear();
  window.history.replaceState({}, "", "/projects/P1?orgId=AUS");
  request.mockReset();
  request.mockImplementation(async (service, path) => {
    if (service === "users") return json({ user: { id: "0007", username: "Owner", agencyCode: "AUS" } });
    if (service === "hardware") return json([]);
    if (path === "/projects/delete_project") return json({ success: false, errorMessage: "Deletion declined by Projects" });
    return json({ projectInfo: project });
  });
});
afterEach(() => {
  Swal.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a provider-declined delete retains the project and displays the actual error", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Delete project", exact: true }));
  await user.click(await screen.findByRole("button", { name: "Yes, delete", exact: true }));
  await waitFor(() => expect(request.mock.calls.some(([, path]) => path === "/projects/delete_project")).toBe(true));
  expect(await screen.findByText("Deletion declined by Projects", { exact: true })).toBeInTheDocument();
  expect(window.location.pathname).toBe("/projects/P1");
  await user.click(screen.getByRole("button", { name: "OK", exact: true }));
  expect(await screen.findByRole("heading", { name: "Owned project" })).toBeInTheDocument();
});
