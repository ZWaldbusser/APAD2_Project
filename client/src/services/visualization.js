// Live Integration metrics with an opt-in sample for presentations.

import { request } from "./http";
import { USE_VISUALIZATION_MOCKS } from "../config";

export async function getVisualization() {
  if (USE_VISUALIZATION_MOCKS) {
    const { overviewSample } = await import("../samples/overview");
    return new Response(JSON.stringify(overviewSample), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return request("visualization", "/api/visualization");
}
