import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import HardwareAvailabilityDialog from "../components/HardwareAvailabilityDialog";
import { request } from "../services/http";

vi.mock("../services/http", () => ({ request: vi.fn() }));
const item = { id: "keyboard-id", name: "Wireless keyboard" };
const response = (data, status = 200) => new Response(JSON.stringify(data), { status });

beforeEach(() => {
  request.mockReset();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true,
    value: vi.fn(function () { this.open = true; }) });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true,
    value: vi.fn(function () { this.open = false; this.dispatchEvent(new Event("close")); }) });
});
afterEach(() => vi.restoreAllMocks());

test("opens a modal using the BFF hardware_id contract and keeps duplicate procurement rows", async () => {
  const onClose = vi.fn();
  request.mockResolvedValue(response({
    hardware: { ...item, available: 0 }, availability: "unavailable",
    alternatives: [100, 5].map((quantity) => ({ vendor: "DELL MARKETING LP", commodity: "Keyboards", source_unit: "Austin", quantity, unit_price: 343.99 })),
  }));
  render(<HardwareAvailabilityDialog item={item} onClose={onClose} />);
  expect(screen.getByRole("dialog", { name: "Availability for Wireless keyboard" })).toHaveAttribute("open");
  expect(await screen.findAllByText("DELL MARKETING LP")).toHaveLength(2);
  expect(screen.getAllByText("$343.99")).toHaveLength(2);
  expect(screen.getByText(/Quantities describe past purchases/)).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith("hardware", "/api/hardware/availability", {
    method: "POST", body: { hardware_id: "keyboard-id" }, signal: expect.any(AbortSignal),
  });
  const signal = request.mock.calls[0][2].signal;
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledOnce();
  // Parent unmounts the closed dialog; cleanup cancels the browser request.
  expect(signal.aborted).toBe(false);
});

test("retries failures and reports an empty alternative result", async () => {
  request.mockResolvedValueOnce(response({ error: "Temporarily unavailable" }, 503))
    .mockResolvedValueOnce(response({ hardware: item, availability: "unavailable", alternatives: [] }));
  render(<HardwareAvailabilityDialog item={item} onClose={() => {}} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Temporarily unavailable");
  await userEvent.click(screen.getByRole("button", { name: "Retry availability" }));
  expect(await screen.findByText("No alternative vendors were returned for this hardware.")).toBeInTheDocument();
});

test("unmount cancels an in-flight availability request", async () => {
  request.mockImplementation(() => new Promise(() => {}));
  const { unmount } = render(<HardwareAvailabilityDialog item={item} onClose={() => {}} />);
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  const signal = request.mock.calls[0][2].signal;
  unmount();
  expect(signal.aborted).toBe(true);
});
