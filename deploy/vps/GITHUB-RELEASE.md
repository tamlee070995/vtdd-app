# Cập nhật web chính từ GitHub

Nhánh `main` của kho riêng dành cho bản phát hành VTDD. Chỉ đưa bản đã kiểm thử lên nhánh này. Gói mã nguồn phải gồm đủ tập tin để biên dịch. Giữ tập tin môi trường, khóa, kho dữ liệu, bản sao lưu và dữ liệu nhân viên ở ngoài GitHub.

VPS dùng khóa riêng có quyền chỉ đọc kho. Khóa riêng nằm tại `/etc/vtdd/github-release/deploy_key`. VPS đi ra GitHub qua SSH cổng 443, có kiểm dấu nhận máy chủ. Khóa dùng để gởi mã lên GitHub được giữ trên máy làm việc.

## Thiết lập một lần trên VPS

1. Đưa các tập tin trong mục này sang một thư mục tạm do người quản trị kiểm soát. Chạy `sudo bash prepare-github-release-key.sh`. Đăng ký khóa công khai trả về tại **Settings → Deploy keys** của kho riêng với quyền chỉ đọc.
2. Sau khi nhánh `main` đã có bản phát hành, chạy `sudo bash install-github-release.sh CHU_KHO/TEN_KHO` trong thư mục tạm. Bộ cài xác minh quyền đọc kho rồi bật lịch chạy.
3. Dùng `sudo systemctl start vtdd-github-release.service` để chạy ngay. Coi kết quả với `sudo journalctl -u vtdd-github-release -n 60`.

Bộ cập nhật coi lại nhánh `main` sau mỗi lần chạy khoảng ba phút. Nếu có bản mới, nó biên dịch bản đó trong thư mục riêng rồi kiểm tra trang chủ, trang đăng nhập và API của công cụ Tính lệch phí. Nếu kiểm tra thất bại sau khi chuyển, VPS trở lại bản đang chạy trước đó.

Sau khi bản mới qua kiểm tra, bộ cập nhật ghi đường dẫn của bản đang chạy và bản vừa chạy trước đó vào `/var/lib/vtdd-github-release/retained`. Các bản GitHub cũ hơn được dọn khỏi `/srv/vtdd/releases`. Bộ cập nhật kiểm lại cả hai bản trước khi dọn, và thử dọn lại ở lượt kế tiếp nếu có lỗi. Kho dữ liệu và các bản cài thủ công nằm ngoài phạm vi dọn tự động.

Muốn tạm ngưng tự cập nhật, dùng `sudo systemctl disable --now vtdd-github-release.timer`. Muốn thử lại đúng một commit đã gặp lỗi sau khi sửa nguyên nhân, xóa dấu của lần lỗi tại `/var/lib/vtdd-github-release/failed` rồi cho chạy lại dịch vụ.
