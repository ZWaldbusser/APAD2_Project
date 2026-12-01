import { useEffect, useRef, useState } from "react";
import { hardware } from "../services";

export default function HardwareQrDialog({ item, onClose }) {
  const dialog = useRef(null);
  const [qr, setQr] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    dialog.current.showModal();
    let active = true;
    async function load() {
      try {
        const data = await hardware.responseData(await hardware.getHardwareQr(item.hardware_id));
        if (!data.png || data.content_type !== "image/png") {
          throw new Error("No QR image is available for this equipment.");
        }
        if (active) setQr(data);
      } catch (err) {
        if (active) setError(err.message || "Could not load the hardware QR code.");
      }
    }
    load();
    return () => { active = false; };
  }, [item.hardware_id]);

  return (
    <dialog className="hardware-qr-dialog" ref={dialog} aria-labelledby="hardware-qr-title" onClose={onClose}>
      <div className="hardware-qr-heading">
        <h2 id="hardware-qr-title">QR code for {item.name}</h2>
        <button type="button" className="hardware-qr-button" onClick={() => dialog.current.close()} aria-label="Close QR code">Close</button>
      </div>
      {!qr && !error && <p role="status">Loading QR code...</p>}
      {error && <p className="resource-error" role="alert">{error}</p>}
      {qr && (
        <div className="hardware-qr-content">
          <img src={`data:image/png;base64,${qr.png}`} alt={`QR code for ${item.name}`} onError={() => {
            setQr(null);
            setError("The QR image could not be displayed. Close and try again.");
          }} />
          {qr.hardware?.asset_tag && <p>Asset tag: {qr.hardware.asset_tag}</p>}
          {qr.payload && <p className="hardware-qr-payload">{qr.payload}</p>}
        </div>
      )}
    </dialog>
  );
}
