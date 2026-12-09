"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PMH_IMEI_LENGTH } from "@/lib/pmh-contract";
import styles from "./PmhWorkspace.module.css";

type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorConstructor = new (options: { formats: string[] }) => Detector;
const detectorClass = () => (typeof window === "undefined" ? undefined : (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector);
const supported = () => Boolean(detectorClass() && navigator.mediaDevices?.getUserMedia);

/** Lấy các dãy đúng 15 số trong nội dung mã vạch (tem hộp, màn hình *#06#). */
export function imeiCandidates(raw: string) {
  return [...new Set((raw.match(/\d+/g) ?? []).filter(part => part.length === PMH_IMEI_LENGTH))];
}

/**
 * Nút quét IMEI bằng camera. Chỉ điền số sau khi nhân viên bấm xác nhận;
 * kiểm tra IMEI vẫn do ô nhập và máy chủ đảm nhận như cũ.
 */
export default function PmhImeiScanner({ label, onValue }: { label: string; onValue: (value: string) => void }) {
  const canScan = useSyncExternalStore(() => () => {}, supported, () => false);
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState("");
  const [message, setMessage] = useState("");
  const [round, setRound] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    if (!node.open) node.showModal();
    return () => { if (node.open) node.close(); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null, timer = 0, stopped = false;
    const Detector = detectorClass();
    (async () => {
      try {
        if (!Detector) throw new Error("unsupported");
        const detector = new Detector({ formats: ["code_128", "code_39", "ean_13", "qr_code", "data_matrix"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (stopped || !video.current) { stream.getTracks().forEach(track => track.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const scan = async () => {
          if (stopped || !video.current) return;
          try {
            const codes = await detector.detect(video.current);
            const imei = codes.flatMap(code => imeiCandidates(code.rawValue))[0];
            if (imei) { setFound(imei); stream?.getTracks().forEach(track => track.stop()); return; }
          } catch { /* khung hình chưa sẵn sàng, quét lại */ }
          timer = window.setTimeout(scan, 250);
        };
        void scan();
      } catch {
        setMessage("Chưa mở được camera. Xin cho phép dùng camera hoặc nhập IMEI bằng tay.");
      }
    })();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [open, round]);

  if (!canScan) return null;
  const close = () => { setOpen(false); setFound(""); setMessage(""); };
  return <>
    <button type="button" className={styles.scanButton} onClick={() => setOpen(true)} aria-label={`Quét ${label} bằng camera`}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 9v6M10 9v6M13 9v6M17 9v6"/></svg>
      Quét
    </button>
    {open && <dialog ref={dialog} className={styles.modal} aria-label={`Quét ${label}`} onCancel={event => { event.preventDefault(); close(); }}>
      <header className={styles.modalHead}><h2>Quét {label}</h2><button type="button" aria-label="Đóng" onClick={close}>×</button></header>
      <div className={styles.modalBody}>
        {found ? <div className={styles.scanResult}>
          <p>Số đọc được. Xin đối chiếu với máy trước khi dùng:</p>
          <output>{found}</output>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => { setFound(""); setRound(value => value + 1); }}>Quét lại</button>
            <button type="button" className={styles.primary} onClick={() => { onValue(found); close(); }}>Dùng số này</button>
          </div>
        </div> : <>
          <video ref={video} className={styles.scanVideo} muted playsInline />
          <p className={styles.hint} role="status">{message || "Đưa mã vạch IMEI trên tem hộp hoặc màn hình *#06# vào giữa khung."}</p>
        </>}
      </div>
    </dialog>}
  </>;
}
