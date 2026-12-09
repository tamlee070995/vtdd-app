"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import styles from "./TradeinFeePreview.module.css";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

const fileNames = (input: HTMLInputElement | null) => Array.from(input?.files ?? []).map(file => file.name).join(", ");

// Ô chọn tập tin ghi bằng tiếng Việt thay cho chữ "Choose File / No file chosen" của trình duyệt.
export default function FeeFileInput({ onChange, multiple, ...props }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [names, setNames] = useState("");
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const sync = () => window.setTimeout(() => setNames(fileNames(input.current)));
    form.addEventListener("reset", sync);
    return () => form.removeEventListener("reset", sync);
  }, []);
  return <span className={styles.fileInput} data-disabled={props.disabled || undefined}>
    <input ref={input} type="file" multiple={multiple} {...props} onChange={event => { setNames(fileNames(event.currentTarget)); onChange?.(event); }} />
    <span className={styles.fileButton} aria-hidden="true">{multiple ? "Chọn các tập tin" : "Chọn tập tin"}</span>
    <span className={styles.fileName} aria-hidden="true">{names || (multiple ? "Chưa chọn tập tin nào" : "Chưa chọn tập tin")}</span>
  </span>;
}
