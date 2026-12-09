"use client";

import { useEffect, useState } from "react";
import UiFeedbackDialog from "./UiFeedbackDialog";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Feedback = { first: Control; messages: string[] };

const numberFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 12 });

function fieldText(element: Element) {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll("input, select, textarea, datalist, button, small, [hidden], [aria-hidden='true']")
    .forEach(node => node.remove());
  return (copy.textContent ?? "").replace(/[\s*:]+$/, "").replace(/\s+/g, " ").trim();
}

function fieldName(control: Control) {
  const referenced = (control.getAttribute("aria-labelledby") ?? "").split(/\s+/)
    .map(id => document.getElementById(id))
    .flatMap(element => element ? [fieldText(element)] : []).join(" ").trim();
  const labels = Array.from(control.labels ?? [], fieldText).filter(Boolean).join(" ");
  const label = referenced || control.getAttribute("aria-label")?.trim() || labels;
  return label ? `“${label}”` : "ô này";
}

function formatLimit(value: string, type: string) {
  if (type === "number" || type === "range") return numberFormat.format(Number(value));
  if (type === "month") return value.replace(/^(\d{4})-(\d{2})$/, "$2/$1");
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})(?:T(.+))?$/, (_, year, month, day, time) =>
    `${day}/${month}/${year}${time ? ` lúc ${time}` : ""}`);
}

function fieldMessage(control: Control) {
  const field = fieldName(control);
  const { type, validity } = control;
  const choose = ["select-one", "select-multiple", "radio", "file", "date", "time", "month", "week", "datetime-local"].includes(type);

  if (validity.customError) return control.validationMessage;
  if (validity.badInput) {
    if (type === "number") return `Xin nhập một số hợp lệ vào ${field}.`;
    return `Xin nhập đủ và đúng định dạng ở ${field}.`;
  }
  if (validity.valueMissing) {
    if (type === "checkbox") return `Xin đánh dấu ${field}.`;
    return `Xin ${choose ? "chọn" : "nhập"} ${field}.`;
  }
  if (validity.typeMismatch) {
    if (type === "email") return `Xin nhập địa chỉ email hợp lệ vào ${field}, thí dụ ten@gmail.com.`;
    if (type === "url") return `Xin nhập liên kết đầy đủ vào ${field}, thí dụ https://vidu.com.`;
  }
  if (validity.patternMismatch) {
    const pattern = control.getAttribute("pattern") ?? "";
    const digits = pattern.match(/^\[0-9\](?:\{(\d+)(?:,(\d+))?\}|[+*])$/);
    if (digits?.[2]) return `${field} phải có từ ${digits[1]} đến ${digits[2]} chữ số.`;
    if (digits?.[1]) return `${field} phải có đúng ${digits[1]} chữ số.`;
    if (digits) return `${field} chỉ được nhập chữ số từ 0 đến 9.`;
    return `Xin nhập ${field} theo định dạng hướng dẫn trên biểu mẫu.`;
  }
  if (validity.tooShort || validity.tooLong) {
    const limit = validity.tooShort ? "minlength" : "maxlength";
    return `${field} phải có ${validity.tooShort ? "ít nhất" : "tối đa"} ${control.getAttribute(limit)} ký tự.`;
  }
  if (validity.rangeUnderflow || validity.rangeOverflow) {
    const isMin = validity.rangeUnderflow;
    const bound = formatLimit(control.getAttribute(isMin ? "min" : "max") ?? "", type);
    if (choose) return `${field} không được ${isMin ? "sớm" : "trễ"} hơn ${bound}.`;
    return `${field} ${isMin ? "phải từ" : "không được lớn hơn"} ${bound}${isMin ? " trở lên" : ""}.`;
  }
  if (validity.stepMismatch && type === "number") {
    const step = Number(control.getAttribute("step") ?? 1);
    const base = Number(control.getAttribute("min") ?? control.getAttribute("value") ?? 0);
    return step === 1 && Number.isInteger(base)
      ? `Xin nhập số nguyên vào ${field}.`
      : `${field} chỉ nhận giá trị theo bước ${numberFormat.format(step)}.`;
  }
  return `Xin kiểm tra lại giá trị ở ${field}.`;
}

export default function FormValidationFeedback() {
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  useEffect(() => {
    const pending = new Set<Control>();
    let frame: number | null = null;

    function handleInvalid(event: Event) {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;

      event.preventDefault();
      pending.add(field);
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const fields = Array.from(pending).filter(control => control.isConnected && control.willValidate && !control.validity.valid);
        pending.clear();
        const first = fields[0];
        if (first) setFeedback({ first, messages: [...new Set(fields.map(fieldMessage))] });
      });
    }

    // Native invalid events do not bubble. Capture them once for every form.
    document.addEventListener("invalid", handleInvalid, true);
    return () => {
      document.removeEventListener("invalid", handleInvalid, true);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);

  if (!feedback) return null;
  return <UiFeedbackDialog tone="error" title="Xin kiểm tra thông tin" onDismiss={() => setFeedback(null)} returnFocusTo={feedback.first}>
    {feedback.messages.join("\n")}
  </UiFeedbackDialog>;
}
