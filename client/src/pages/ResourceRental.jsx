import { useState, useEffect, useCallback } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { hardware } from "../services";
import HardwareQrDialog from "../components/HardwareQrDialog";
import "../styles/ResourceRental.css";

function ResourceRental() {
  const { projectId } = useParams();
  const [searchParams] = useSearchParams();
  const orgId = searchParams.get("orgId");
  const [hardwareList, setHardwareList] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [checkinQty, setCheckinQty] = useState({});
  const [checkoutQty, setCheckoutQty] = useState({});
  const [allocateQty, setAllocateQty] = useState({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pendingAction, setPendingAction] = useState(null);
  const [activeTab, setActiveTab] = useState("equipment");
  const [qrItem, setQrItem] = useState(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const fetchRows = useCallback(() => hardware.getProjectHardware(projectId), [projectId]);

  const refreshAll = useCallback(async () => {
    const [rows, items] = await Promise.all([fetchRows(), hardware.getAllHardware()]);
    setHardwareList(rows);
    setCatalog(items);
    setCheckinQty({});
    setCheckoutQty({});
    setAllocateQty({});
    return rows;
  }, [fetchRows]);

  useEffect(() => {
    let active = true;
    refreshAll().then(() => {
      if (active) setError("");
    }).catch((err) => {
      if (active) setError(err.message || "Could not load project allocations");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [refreshAll]);

  const handleAction = async (item, action) => {
    if (busy) return;
    setError("");
    setSuccess("");
    const isCheckin = action === "checkin";
    const quantity = Number((isCheckin ? checkinQty : checkoutQty)[item.hardware_id] || 0);
    const limit = isCheckin ? item.checkedOut : item.available;
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > limit) {
      setError(`Enter a whole number between 1 and ${limit} to ${isCheckin ? "check in" : "check out"} ${item.name}.`);
      return;
    }
    setBusy(true);
    setPendingAction({ id: item.hardware_id, action });
    try {
      await hardware.responseData(await hardware[action]({
        name: item.name,
        hardwareId: item.hardware_id,
        quantity,
        projectId,
        orgId,
      }));
      await refreshAll();
      setSuccess(`${quantity} ${quantity === 1 ? "unit" : "units"} of ${item.name} checked ${isCheckin ? "in" : "out"}.`);
    } catch (err) {
      try { await refreshAll(); } catch { /* Keep the original action error. */ }
      setError(err.message || "Hardware update failed");
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  };

  const handleAllocate = async (catalogItem) => {
    if (busy) return;
    setError("");
    setSuccess("");
    const quantity = Number(allocateQty[catalogItem.id] || 0);
    const poolAvailable = catalogItem.unallocated ?? catalogItem.available ?? 0;
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > poolAvailable) {
      setError(`Enter a whole number between 1 and ${poolAvailable} for ${catalogItem.name}.`);
      return;
    }
    setBusy(true);
    setPendingAction({ id: catalogItem.id, action: "allocate" });
    try {
      const existing = hardwareList.find((h) => h.hardware_id === catalogItem.id);
      const newTotal = (existing?.allocated || 0) + quantity;
      await hardware.responseData(await hardware.setAllocation({
        hardwareId: catalogItem.id,
        projectId,
        orgId,
        expectedVersion: catalogItem.version,
        quantity: newTotal,
        reason: `Allocated ${quantity} more units to project ${projectId}`,
      }));
      await refreshAll();
      setActiveTab("equipment");
      setSuccess(`${quantity} ${quantity === 1 ? "unit" : "units"} of ${catalogItem.name} allocated to project.`);
    } catch (err) {
      try { await refreshAll(); } catch { /* Keep the original action error. */ }
      setError(err.message || "Allocation failed");
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  };

  const totals = hardwareList.reduce((sum, item) => ({
    allocated: sum.allocated + item.allocated,
    checkedOut: sum.checkedOut + item.checkedOut,
    available: sum.available + item.available,
  }), { allocated: 0, checkedOut: 0, available: 0 });

  const availableCatalog = catalog.filter((item) => (item.unallocated ?? item.available ?? 0) > 0);
  const projectUrl = `/projects/${encodeURIComponent(projectId)}${orgId ? `?orgId=${encodeURIComponent(orgId)}` : ""}`;

  return (
    <main className="workspace-page resource-main">
      <Link className="workspace-back" to={projectUrl}>&larr; Back to project</Link>
      <div className="workspace-page-heading resource-heading">
        <div>
          <p className="workspace-eyebrow">Project equipment</p>
          <h1>Manage Equipment</h1>
          <p>Allocate equipment, check it out to use, and return it when done.</p>
        </div>
      </div>

      {!loading && hardwareList.length > 0 && (
        <dl className="resource-summary" aria-label="Equipment summary">
          <div><dt>Allocated units</dt><dd>{totals.allocated}</dd></div>
          <div><dt>Checked out</dt><dd>{totals.checkedOut}</dd></div>
          <div><dt>Available to use</dt><dd>{totals.available}</dd></div>
        </dl>
      )}

      <div className="resource-feedback" aria-live="polite">
        {success && <p className="resource-success" role="status">{success}</p>}
        {error && <p className="resource-error" role="alert">{error}</p>}
      </div>

      <section className="resource-inventory" aria-busy={loading || busy}>
        <div className="resource-tabs" role="tablist">
          <button
            role="tab"
            className={`resource-tab${activeTab === "equipment" ? " active" : ""}`}
            aria-selected={activeTab === "equipment"}
            onClick={() => setActiveTab("equipment")}
          >
            My Equipment{hardwareList.length > 0 && ` (${hardwareList.length})`}
          </button>
          <button
            role="tab"
            className={`resource-tab${activeTab === "add" ? " active" : ""}`}
            aria-selected={activeTab === "add"}
            onClick={() => setActiveTab("add")}
          >
            Add Equipment{availableCatalog.length > 0 && ` (${availableCatalog.length})`}
          </button>
        </div>

        {activeTab === "equipment" && (
          <div role="tabpanel">
            {loading ? (
              <p className="resource-empty" role="status">Loading equipment...</p>
            ) : hardwareList.length === 0 ? (
              <div className="resource-empty-state">
                <p>No equipment allocated to this project yet.</p>
                <button className="workspace-button" onClick={() => setActiveTab("add")}>
                  Add equipment
                </button>
              </div>
            ) : (
              <table className="resource-table">
                <caption className="workspace-sr-only">Equipment check-in and check-out for project {projectId}</caption>
                <thead>
                  <tr>
                    <th scope="col">Equipment</th>
                    <th scope="col">Allocated (reserved)</th>
                    <th scope="col">Checked out</th>
                    <th scope="col">Available</th>
                    <th scope="col">Check in</th>
                    <th scope="col">Check out</th>
                    <th scope="col">QR code</th>
                  </tr>
                </thead>
                <tbody>
                  {hardwareList.map((hw) => (
                    <tr key={hw.hardware_id}>
                      <td className="resource-item" data-label="Equipment">{hw.name}</td>
                      <td data-label="Allocated">{hw.allocated}</td>
                      <td data-label="Checked out">{hw.checkedOut}</td>
                      <td data-label="Available">
                        <span className={`resource-availability${hw.available === 0 ? " is-empty" : ""}`}>{hw.available}</span>
                      </td>
                      {["checkin", "checkout"].map((action) => {
                        const isCheckin = action === "checkin";
                        const limit = isCheckin ? hw.checkedOut : hw.available;
                        const values = isCheckin ? checkinQty : checkoutQty;
                        const setValues = isCheckin ? setCheckinQty : setCheckoutQty;
                        const quantity = Number(values[hw.hardware_id] || 0);
                        const isPending = pendingAction?.id === hw.hardware_id && pendingAction.action === action;
                        const label = isCheckin ? "Check In" : "Check Out";
                        return (
                          <td className="resource-action-cell" key={action}>
                            <form className="resource-action-card" onSubmit={(event) => { event.preventDefault(); handleAction(hw, action); }}>
                              <label className="workspace-sr-only" htmlFor={`${action}-${hw.hardware_id}`}>
                                {isCheckin ? "Check-in" : "Check-out"} quantity for {hw.name}
                              </label>
                              <div className="resource-action-controls">
                                <input
                                  id={`${action}-${hw.hardware_id}`}
                                  type="number"
                                  min="1"
                                  step="1"
                                  max={limit}
                                  placeholder="Qty"
                                  required
                                  disabled={busy || limit === 0}
                                  value={values[hw.hardware_id] ?? ""}
                                  aria-describedby={`${action}-hint-${hw.hardware_id}`}
                                  onChange={(event) => setValues({ ...values, [hw.hardware_id]: event.target.value })}
                                />
                                <button className={`${action}-submit-btn`} disabled={busy || !Number.isInteger(quantity) || quantity < 1 || quantity > limit}>
                                  {isPending ? "..." : label}
                                </button>
                              </div>
                              <span className="resource-action-hint" id={`${action}-hint-${hw.hardware_id}`}>
                                {limit === 0 ? (isCheckin ? "Nothing to return" : "None available") : `Up to ${limit} ${isCheckin ? "to return" : "available"}`}
                              </span>
                            </form>
                          </td>
                        );
                      })}
                      <td className="resource-qr-cell" data-label="QR code">
                        <button type="button" className="hardware-qr-button" aria-label={`Show QR code for ${hw.name}`} onClick={() => setQrItem(hw)}>
                          QR
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === "add" && (
          <div role="tabpanel">
            {loading ? (
              <p className="resource-empty" role="status">Loading hardware pool...</p>
            ) : availableCatalog.length === 0 ? (
              <p className="resource-empty">No hardware available in the pool right now.</p>
            ) : (
              <table className="resource-table resource-add-table">
                <caption className="workspace-sr-only">Available hardware to allocate to project {projectId}</caption>
                <thead>
                  <tr>
                    <th scope="col">Equipment</th>
                    <th scope="col">Available in pool</th>
                    <th scope="col">Already allocated</th>
                    <th scope="col">Add to project</th>
                  </tr>
                </thead>
                <tbody>
                  {availableCatalog.map((item) => {
                    const poolAvailable = item.unallocated ?? item.available ?? 0;
                    const existing = hardwareList.find((h) => h.hardware_id === item.id);
                    const currentAllocation = existing?.allocated || 0;
                    const quantity = Number(allocateQty[item.id] || 0);
                    const isPending = pendingAction?.id === item.id && pendingAction.action === "allocate";
                    return (
                      <tr key={item.id}>
                        <td className="resource-item" data-label="Equipment">{item.name}</td>
                        <td data-label="Available in pool">
                          <span className="resource-pool-count">{poolAvailable}</span>
                        </td>
                        <td data-label="Already allocated">{currentAllocation || "—"}</td>
                        <td className="resource-action-cell" data-label="Add to project">
                          <form className="resource-action-card" onSubmit={(e) => { e.preventDefault(); handleAllocate(item); }}>
                            <label className="workspace-sr-only" htmlFor={`allocate-${item.id}`}>
                              Quantity to allocate for {item.name}
                            </label>
                            <div className="resource-action-controls">
                              <input
                                id={`allocate-${item.id}`}
                                type="number"
                                min="1"
                                step="1"
                                max={poolAvailable}
                                placeholder="Qty"
                                required
                                disabled={busy}
                                value={allocateQty[item.id] ?? ""}
                                onChange={(e) => setAllocateQty({ ...allocateQty, [item.id]: e.target.value })}
                              />
                              <button className="checkout-submit-btn" disabled={busy || !Number.isInteger(quantity) || quantity < 1 || quantity > poolAvailable}>
                                {isPending ? "Allocating..." : "Allocate"}
                              </button>
                            </div>
                            <span className="resource-action-hint">Up to {poolAvailable} available</span>
                          </form>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
      {qrItem && <HardwareQrDialog key={qrItem.hardware_id} item={qrItem} onClose={() => setQrItem(null)} />}
    </main>
  );
}

export default ResourceRental;
