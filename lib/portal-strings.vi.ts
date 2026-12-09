export const portalText = {
  brand: "Viễn Thông Di Động",
  homeLabel: "Viễn Thông Di Động — Trang chủ",
  skip: "Đến nội dung",
  navigation: "Danh mục nghiệp vụ",
  policyLabel: "Chính sách & nghiệp vụ sản phẩm viễn thông",
  admin: "Quản trị hệ thống",
  adminLogin: "Đăng nhập quản trị (mở trong tab mới)",
  adminTab: "Mở trang quản trị trong tab mới",
  adminAccount: "Tài khoản quản trị",
  changePassword: "Đổi mật khẩu",
  logout: "Đăng xuất",
  priceDate: "Cập nhật giá:",
  priceLoading: "Đang tải ngày cập nhật giá…",
  priceUnavailable: "Chưa có ngày cập nhật giá",
  priceLocked: "Trang tra giá đang tạm khóa",
  search: "Tìm nhanh…",
  searchLabel: "Tìm nhanh công cụ hoặc tên máy",
  searchResults: "Kết quả tìm nhanh",
  searchNoResults: "Chưa tìm thấy công cụ hoặc máy phù hợp.",
  searchLoading: "Đang tải danh sách máy…",
  clearSearch: "Xóa tìm kiếm",
  popular: "Dùng nhiều",
  newBadge: "Mới",
  opening: "Đang mở…",
  updating: "Đang cập nhật",
  openTool: "Mở công cụ",
  openNewTab: "Mở trong tab mới",
  viewTool: "Xem ngay",
  toolsLabel: (group: string) => `Công cụ ${group}`,
  recent: "Tra gần đây",
  pinned: "Máy đã ghim",
  docResult: "Trong tài liệu",
  installTitle: "Cài web lên màn hình điện thoại",
  installDetail: "Mở nhanh như một app, vẫn xem được bảng giá đã lưu khi mạng yếu.",
  unpin: (model: string) => `Bỏ ghim ${model}`,
  guide: "Hướng dẫn nhanh",
  desktopNotice: "Dành cho máy tính",
  offline: "Mất kết nối mạng, đang dùng dữ liệu đã lưu",
} as const;

export const portalGroupText = {
  tradein: { label: "Thu cũ đổi mới", shortLabel: "Thu cũ", desc: "Tra giá, hỗ trợ, in tem và quy trình thu cũ đổi mới." },
  phone: { label: "Hệ máy mới", shortLabel: "Máy mới", desc: "Chính sách sản phẩm mới, bán ra và bảo hành." },
  used: { label: "Hệ máy cũ", shortLabel: "Máy cũ", desc: "Thông tin nghiệp vụ cho máy đã sử dụng và máy cũ thu mua." },
  demo: { label: "Máy trưng bày", shortLabel: "Trưng bày", desc: "Hướng dẫn theo hãng và công cụ xử lý máy trưng bày." },
  tools: { label: "Công cụ hỗ trợ", shortLabel: "Công cụ", desc: "Công cụ nghiệp vụ dành cho cửa hàng." },
} as const;

export const portalToolText = {
  lookup: { title: "Tra cứu giá thu cũ đổi mới", desc: "Tìm đúng tên máy và dung lượng, xem giá thu Loại 1–5 cùng mức trợ giá lên đời máy mới.", descShort: "Giá Loại 1–5 và trợ giá lên đời." },
  voucher: { title: "Hỗ trợ thu cũ đổi mới", desc: "Gởi hồ sơ máy ngoài danh sách, chiến giá và tra lại phiếu mua hàng.", descShort: "Máy ngoài danh sách, chiến giá và phiếu mua hàng." },
  sticker: { title: "In sticker trợ giá", desc: "Chọn mẫu, sửa nội dung và in tối đa 6 tem trên một trang A4.", descShort: "In tối đa 6 tem trên một trang A4." },
  demo: { title: "Gỡ Demo", desc: "Chọn hãng để xem hướng dẫn gỡ demo, hình minh họa và công cụ hỗ trợ đính kèm.", descShort: "Chọn hãng để xem hướng dẫn gỡ demo." },
  fee: { title: "Tính lệch phí thu cũ đổi mới", audience: "Dành cho Ngành hàng và Thợ Tận Tâm", desc: "Tính phần phí chênh lệch khi thu cũ đổi mới." },
  checkin: { title: "Check-in", desc: "Tra khách, check-in và cấp số thứ tự.", status: "Chức năng đang phát triển" },
} as const;

export const quickGuides: Record<string, { title: string; steps: { title: string; desc: string }[] }> = {
  "he-thu-cu-doi-moi": {
    title: "Tra giá và chuẩn bị hồ sơ thu cũ",
    steps: [
      { title: "Tìm đúng máy", desc: "Chọn tên máy cũ và dung lượng để xem giá theo Loại 1–5." },
      { title: "Xem trợ giá lên đời", desc: "Chọn thêm máy mới trong trang tra giá để xem mức trợ giá." },
      { title: "In tem, xem quy trình", desc: "Mở công cụ in tem hoặc tài liệu quy trình để thực hiện bước kế tiếp." },
    ],
  },
  "he-may-moi": {
    title: "Tra cứu chính sách sản phẩm mới",
    steps: [
      { title: "Mở tài liệu", desc: "Chọn chính sách bảo hành trong nhóm Hệ máy mới." },
      { title: "Kiểm tra phạm vi áp dụng", desc: "Đối chiếu sản phẩm và các điều kiện được nêu trong tài liệu." },
      { title: "Xem nội dung hiện hành", desc: "Mở lại tài liệu để coi nội dung đang được công bố." },
    ],
  },
  "he-may-cu": {
    title: "Tìm nghiệp vụ dành cho máy cũ",
    steps: [
      { title: "Mở tài liệu máy cũ", desc: "Chọn mục máy đã sử dụng và máy cũ thu mua trong nhóm này." },
      { title: "Chọn nội dung phù hợp", desc: "Tìm phần liên quan đến loại máy và nghiệp vụ cần xử lý." },
      { title: "Đối chiếu quy trình", desc: "Đọc các bước và lưu ý trong tài liệu trước khi thực hiện." },
    ],
  },
  demo: {
    title: "Mở hướng dẫn gỡ demo theo hãng",
    steps: [
      { title: "Mở Gỡ Demo", desc: "Chọn công cụ Gỡ Demo để vào danh mục hãng." },
      { title: "Chọn đúng hãng", desc: "Mở trang hãng phù hợp với thiết bị đang xử lý." },
      { title: "Làm theo hướng dẫn", desc: "Coi các bước, hình minh họa hoặc tập tin công cụ đính kèm." },
    ],
  },
};

