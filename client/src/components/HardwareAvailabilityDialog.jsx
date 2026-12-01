import { useEffect, useRef, useState } from "react";
import { hardware } from "../services";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export default function HardwareAvailabilityDialog({ item, onClose }) {
  const dialog = useRef(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    dialog.current.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    hardware.getAvailability(item.id || item._id, controller.signal)
      .then(hardware.responseData)
      .then((data) => {
        if (data.hardware?.id !== (item.id || item._id) || !Array.isArray(data.alternatives)) {
          throw new Error("Hardware availability could not be verified.");
        }
        if (active) setResult(data);
      })
      .catch((err) => { if (active) setError(err.message || "Could not load availability."); });
    return () => { active = false; controller.abort(); };
  }, [item, attempt]);
  return (
    <dialog ref={dialog} className="availability-dialog" aria-labelledby="availability-title" onClose={onClose}>
      <div className="availability-heading">
        <h2 id="availability-title">Availability for {item.name}</h2>
        <button type="button" className="workspace-button secondary" onClick={() => dialog.current.close()}>Close</button>
      </div>
      {!result && !error && <p role="status">Loading availability...</p>}
      {error && <div role="alert"><p>{error}</p><button type="button" className="workspace-button secondary" onClick={() => {
        setError(""); setAttempt((value) => value + 1);
      }}>Retry availability</button></div>}
      {result?.availability === "available" && <p role="status">{result.hardware.available} units are currently available. Refresh the hardware list before allocating.</p>}
      {result?.availability === "unavailable" && <>
        <p>This hardware is out of stock.</p>
        {result.alternative_lookup_status === "temporarily_unavailable"
          ? <p role="status">Alternative vendors are temporarily unavailable. Close and try again.</p>
          : result.alternatives.length === 0
            ? <p>No alternative vendors were returned for this hardware.</p>
            : <>
              <h3>Alternative vendor records</h3>
              <p>Historical procurement records. Quantities describe past purchases; contact vendors to confirm current stock and prices.</p>
              <div className="availability-table"><table>
                <thead><tr><th>Vendor</th><th>Commodity</th><th>Source</th><th>Historical quantity</th><th>Historical unit price</th></tr></thead>
                <tbody>{result.alternatives.slice(0, 10).map((row, index) => <tr key={index}>
                  <td>{row.vendor || "Unknown vendor"}</td><td>{row.commodity || "Unknown"}</td>
                  <td>{row.source_unit || "Unknown"}</td><td>{row.quantity ?? "Unknown"}</td>
                  <td>{row.unit_price > 0 ? money.format(row.unit_price) : "Unknown"}</td>
                </tr>)}</tbody>
              </table></div>
            </>}
      </>}
    </dialog>
  );
}
