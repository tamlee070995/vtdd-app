# Chạy trang web trên VPS

VPS hiện tại: Ubuntu 24.04 x64, 2 CPU, RAM 4 GB. Node.js 22, Nginx và một tiến trình Next.js do systemd giữ chạy. Không dời cơ sở dữ liệu Supabase, Google Sheet hay hình Cloudinary về VPS.

## Chỗ lưu

- Mỗi phiên bản: `/srv/vtdd/releases/<ngay-ma-commit>`.
- Phiên bản đang chạy: đường dẫn `/srv/vtdd/current`.
- Cấu hình riêng: `/etc/vtdd/app.env`, quyền `root:vtdd`, chế độ `0640`. Không đưa tập tin này vào Git hay gói mã nguồn.
- Bản sao lưu do web tạo: `/var/lib/vtdd/backups`, quyền riêng của tài khoản `vtdd`.
- Nhật ký: `sudo journalctl -u vtdd` và `/var/log/nginx/`.

Giữ nguyên `FIELD_ENCRYPTION_KEY` và các khóa phiên đăng nhập đang dùng. Không tạo khóa mới khi chỉ chuyển máy chủ.

## Cài lần đầu

Chạy `bootstrap.sh` bằng quyền sudo trên VPS. Bộ cài tải Node 22 từ `nodejs.org`, đối chiếu SHA-256, cài Nginx và Certbot từ kho Ubuntu. Cài `vtdd.service` vào `/etc/systemd/system/` và bản cấu hình Nginx vào `sites-available`.

`configure-preview.sh <IPv4-chu-trang>` cài trang bảo trì, phông chữ và `nginx-http.conf` trước khi cấp HTTPS. Chỉ máy của chủ trang được vào trong giai đoạn thiết lập Admin. Sau khi tên miền trỏ đúng VPS, dùng Certbot cấp chứng chỉ cho cả tên miền chính và `www`, rồi cài `nginx-https.conf`; giữ bộ tự gia hạn và kiểm tra bằng `certbot renew --dry-run`. Thêm lệnh `systemctl reload nginx` vào deploy hook của Certbot.

Chỉ sau khi Admin chủ trang hoàn tất bảo mật mới bỏ điều kiện trong `/etc/nginx/snippets/vtdd-owner-gate.conf`, kiểm tra `nginx -t` và nạp lại Nginx để mở trang cho mọi người.

Ứng dụng chỉ nghe tại `127.0.0.1:3000`. Không mở cổng 3000 ra ngoài. Nginx chuyển đúng địa chỉ người truy cập, bỏ các đầu mục địa chỉ IP do bên ngoài tự gởi. Không lưu đệm các API hay trang riêng của nhân viên.

Nginx gởi `X-Forwarded-Host` và `X-Forwarded-Port` theo địa chỉ công khai. Quy tắc `proxy_redirect` đổi đường chuyển trang dùng địa chỉ nội bộ `localhost:3000` hoặc `127.0.0.1:3000` về tên miền HTTPS chính, giữ nguyên đường dẫn và tham số. Cần giữ quy tắc này khi cập nhật cấu hình để đăng xuất và các biểu mẫu đăng nhập không đưa người dùng về địa chỉ nội bộ.

Sau khi đổi cấu hình, chạy `node deploy/vps/verify-redirects.cjs` để kiểm tra 12 trường hợp trên tên miền thật: đăng xuất GET/POST, đường dẫn hợp lệ, chặn chuyển ra ngoài, xóa cookie và chuyển người chưa đăng nhập về trang đăng nhập. Bộ kiểm tra dùng phiên trống, riêng với phiên đang mở trong trình duyệt.

## Cập nhật phiên bản

1. Chạy các kiểm tra cần thiết và đóng gói đúng commit bằng `git archive`. Không gói `.env`, `node_modules`, `.next` hoặc bản sao lưu cũ.
2. Chép gói nguồn qua SSH đã xác minh dấu nhận máy chủ.
3. Chạy `sudo bash release.sh <duong-dan-goi.tar.gz> <ngay-ma-commit>` trên VPS. Bộ cập nhật chỉ đổi đường dẫn đang chạy sau khi biên dịch xong, rồi kiểm tra trang chủ.
4. Kiểm tra lại HTTPS, đăng nhập, tra giá và phân quyền. Không xóa phiên bản trước khi kiểm tra xong.

Nếu bản mới gặp lỗi, đổi `/srv/vtdd/current` về phiên bản trước rồi chạy `sudo systemctl restart vtdd`. Mọi phiên bản dùng chung dữ liệu đang có; quay lại mã cũ không tự phục hồi dữ liệu.

Chỉ chạy một tiến trình web để tránh trùng lịch sao lưu. Bản sao lưu trên cùng VPS chưa thay thế được bản lưu ở nơi khác; cần có thêm bản sao bên ngoài và kiểm tra phục hồi định kỳ.

## Làm mới bảo mật ngày 27/11/2026

Chủ trang chấp thuận tạo khóa mới vì bản cấu hình cũ không giải được dữ liệu bảo mật đang lưu. Đã sao lưu 10 bảng, toàn bộ giá trị/công thức của 11 trang tính Google Sheet, mã nguồn và cấu hình trước khi đổi. Bản sao lưu có trên VPS và trên máy làm việc, đã đối chiếu SHA-256.

`reset-security.cjs` chỉ đặt lại Gmail, câu hỏi/trả lời bảo mật, OTP và `need_setup`. Mật khẩu đăng nhập và các quyền được giữ nguyên. Tác vụ chỉ chạy sau khi xác minh bản sao lưu bên ngoài, kiểm tra đúng Admin chủ trang và đối chiếu điều kiện của từng tài khoản. Sau cập nhật, kiểm tra mọi trường còn lại cùng các bảng nghiệp vụ phải không đổi. Không chạy lại tác vụ này sau khi nhân viên đã thiết lập bảo mật mới.

Bộ khóa mới được giữ riêng trong bản dự phòng có giới hạn quyền đọc. Không đưa bản sao lưu, `.env.local` hay bộ khóa này vào Git.

## DNS trước khi chuyển

- `@ A`: `216.198.79.1`, TTL 3600.
- `www CNAME`: `d8131b31aea24604.vercel-dns-017.com.`, TTL 3600.

Chỉ đổi hai bản ghi phục vụ web. Giữ nguyên MX, SPF, DMARC và các bản ghi thư điện tử. Địa chỉ VPS đích: `160.25.81.103`.
