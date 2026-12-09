// Vẽ ảnh báo giá thu cũ đổi mới phía trình duyệt để nhân viên gởi cho khách (Zalo, tin nhắn…).
export type QuoteImageItem = { model: string; support: string; total: string; sale?: string; result?: { label: string; value: string } };
export type QuoteImage = { oldModel: string; grade: number; oldPrice: string; items: QuoteImageItem[]; createdAt: Date };

function loadLogo() {
  return new Promise<HTMLImageElement | null>(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = "/brand/vtdd-logo-v2.png";
  });
}

export async function drawTradeinQuote(quote: QuoteImage): Promise<Blob> {
  const width = 900, rowHeight = 40;
  const cardHeight = (item: QuoteImageItem) => 64 + (2 + (item.sale ? 1 : 0)) * rowHeight + (item.result ? 64 : 0);
  const height = 290 + quote.items.reduce((sum, item) => sum + cardHeight(item) + 16, 0) + 96;
  const canvas = document.createElement("canvas");
  canvas.width = width * 2; canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Trình duyệt chưa tạo được hình báo giá.");
  ctx.scale(2, 2);
  ctx.textBaseline = "middle";
  const box = (x: number, y: number, w: number, h: number, fill: string, stroke = fill, radius = 16) => {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.stroke();
  };
  const write = (text: string, x: number, y: number, max: number, size: number, weight: number, color: string, align: CanvasTextAlign = "left") => {
    ctx.fillStyle = color; ctx.font = `${weight} ${size}px Roboto, Arial, sans-serif`; ctx.textAlign = align; ctx.fillText(text, x, y, max);
  };

  ctx.fillStyle = "#f4f6f9"; ctx.fillRect(0, 0, width, height);
  box(24, 24, width - 48, 120, "#07111f");
  const logo = await loadLogo();
  if (logo) ctx.drawImage(logo, 44, 44, 80, 80);
  write("BÁO GIÁ THU CŨ ĐỔI MỚI", 144, 70, 700, 30, 800, "#ffd400");
  write(`Viễn Thông Di Động · ${quote.createdAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false })}`, 144, 108, 700, 17, 500, "#ffffff");

  box(24, 160, width - 48, 110, "#ffffff", "#dfe5ee");
  write("MÁY CŨ CỦA KHÁCH", 48, 188, 400, 14, 700, "#5b6778");
  write(quote.oldModel, 48, 220, 560, 22, 800, "#07111f");
  write(`Loại ${quote.grade}`, 48, 250, 300, 16, 600, "#5b6778");
  write("Giá thu", width - 48, 196, 260, 14, 600, "#5b6778", "right");
  write(quote.oldPrice, width - 48, 232, 320, 20, 800, "#07111f", "right");

  let y = 290;
  for (const item of quote.items) {
    const h = cardHeight(item);
    box(24, y, width - 48, h, "#ffffff", "#e7cc5b");
    write(`Đổi lên: ${item.model}`, 48, y + 34, width - 96, 20, 800, "#07111f");
    const rows: [string, string][] = [["Trợ giá lên đời", item.support], ["Giá thu + trợ giá", item.total], ...(item.sale ? [["Giá bán máy mới", item.sale] as [string, string]] : [])];
    rows.forEach(([label, value], index) => {
      const rowY = y + 64 + index * rowHeight + rowHeight / 2;
      ctx.strokeStyle = "#eef1f5"; ctx.beginPath(); ctx.moveTo(48, rowY - rowHeight / 2); ctx.lineTo(width - 48, rowY - rowHeight / 2); ctx.stroke();
      write(label, 48, rowY, 360, 17, 500, "#3a4a63");
      write(value, width - 48, rowY, 420, 18, 700, "#07111f", "right");
    });
    if (item.result) {
      const resultY = y + 64 + rows.length * rowHeight + 8;
      box(40, resultY, width - 80, 48, "#07111f", "#07111f", 12);
      write(item.result.label, 60, resultY + 24, 360, 17, 600, "#cbd5e1");
      write(item.result.value, width - 60, resultY + 24, 460, 20, 800, "#ffd400", "right");
    }
    y += h + 16;
  }
  write("Giá tham khảo. Giá thu chính thức được xác định sau khi kiểm tra tình trạng máy.", width / 2, y + 26, width - 60, 15, 500, "#5b6778", "center");
  write("Trợ giá áp dụng theo chính sách tại thời điểm giao dịch.", width / 2, y + 52, width - 60, 15, 500, "#5b6778", "center");

  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Trình duyệt chưa tạo được hình báo giá.")), "image/png"));
}

/** Chia sẻ ảnh (Zalo, tin nhắn…) nếu điện thoại hỗ trợ, nếu không thì tải ảnh xuống. Trả về cách đã làm. */
export async function shareTradeinQuote(blob: Blob, fileName = `bao-gia-thu-cu-${Date.now()}.png`): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], fileName, { type: "image/png" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Báo giá thu cũ đổi mới" });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = fileName;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "downloaded";
}
