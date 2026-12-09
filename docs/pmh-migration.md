# Chuyển PMH vào web

## Phạm vi

Nhân viên vào bằng Mã NV + Mã ST khớp đúng cặp trong Data_NV và có siêu thị trong Data_RSM, không cần tài khoản web. Phiên PMH riêng không được dùng làm phiên nhân viên/quản trị web, không cấp quyền duyệt. Cặp mã được đối chiếu lại trên máy chủ, danh sách có bộ nhớ đệm tối đa ba phút. Quyền quản trị vẫn dùng đăng nhập và phân quyền web.

Công cụ hỗ trợ có PMH: Máy ngoài danh sách, Chiến giá, ECOSWAP, tra lại hồ sơ; phần quản trị dùng tài khoản và phân quyền hiện có. Bộ xử lý chạy ở VPS, không nhúng hay gọi GAS để cấp mã. GAS giữ làm bản dự phòng, chỉ mở lại sau khi web ngưng cấp và dữ liệu được đối chiếu.

Không nhập mật khẩu Adm hay phiên đăng nhập GAS. Không mở lại các API công cụ cũ đã gỡ.

## Tình trạng ngày 28/11/2026

Đã viết giao diện, API, kho SQLite có giao dịch nguyên khối, sổ sự kiện không sửa/xóa, hàng chờ AI, thông báo LINE, nhập kho, cấu hình giờ và ba luồng AI riêng, danh sách chặn, lịch sử xét và xuất Excel. Quyền PMH tách duyệt hồ sơ và quản lý kho/cấu hình. Phiên NV/ST chỉ được thao tác hồ sơ của mình; phiên quản trị xét quyền hiện tại ở máy chủ.

Đã xuất đủ **59 thuộc tính** từ dự án Google; bản web chỉ nhận 46 thuộc tính vận hành. Các bản 50 thuộc tính lấy từ màn hình cài đặt trước đó không đầy đủ, không dùng để triển khai. Danh sách chặn và mốc duyệt được chuyển riêng vào SQL. Chưa gọi Gemini hay gởi LINE thử.

Bản chuyển thử chưa hoạt động: **3.395 hồ sơ, 9.712 mã, 7.088 mã còn cấp được, một mã giữ lại**, gồm 2.512 mã lịch sử không có trong kho hiện tại và 46 định danh lịch sử khác IMEI 15 số. Hai hồ sơ dùng trùng một mã được giữ nguyên, mã đó không được cấp thêm. Không sửa dữ liệu gốc.

Đã chuyển PMH sang web chính thức. Chủ trang đã lưu trữ bản GAS v453.61 và đường dẫn cũ trả về 404. Hai lượt đọc sau khi khóa nguồn trùng dấu kiểm tra. Sổ cuối có 3.396 hồ sơ, 9.712 mã gồm 7.087 mã còn cấp được và một mã giữ lại để xét. Đã xác nhận trạng thái mở, cặp NV/ST đúng và sai, máy chủ chặn IMEI sai Luhn và quyền nhân viên không xuất được sổ. Hộp thông báo được kiểm tra ở giữa màn hình trong lượt xem thử.

Đã giải mã và thử phục hồi bản sao sổ cuối trên VPS bằng khóa đang dùng, rồi đối chiếu bản sao mã hóa cất ngoài VPS. Bản xuất thuộc tính lúc 20:47 ngày 27/11 có đủ 59 mục và không có tác vụ hẹn giờ thuộc tài khoản chủ dự án. Đã thử kết nối Gemini và LINE bằng yêu cầu chỉ đọc. Chưa dùng hồ sơ thật để thử cấp mã hay gởi thông báo LINE.

## Quy tắc giữ nguyên

- Hồ sơ mới: hai IMEI đủ 15 số, Luhn, không nhận số mẫu. Giữ nguyên định danh lịch sử; không dùng quy tắc SWAP của sổ IMEI cho PMH.
- Kho tách MNDS, CGIA và -event. Không lấy mã dùng rồi hay chưa rõ tình trạng đưa lại vào kho.
- Ngoài danh sách có sáu hình; Chiến giá có ba hình chung và một bằng chứng ảnh hoặc ghi âm; ECOSWAP cần hai chứng từ đúng loại. Ảnh IMEI máy mới riêng và bắt buộc.
- Gởi lại trong 15 phút, chỉ đúng mục được yêu cầu; hai IMEI không đổi. Vị trí nội bộ 7 dành riêng cho ảnh IMEI máy mới.
- Giữ lượt duyệt hai phút, gia hạn 20 giây khi còn mở. Tranh mã cuối, bấm nhiều lần hoặc thử lại sau mất kết nối không cấp dư.
- Nhân viên chờ 30 phút từ lúc duyệt nếu đã cấp mã; hồ sơ chờ/bổ túc tính từ lúc lập. Hồ sơ bị từ chối hoàn toàn cho phép lập lại. Lần thử thứ ba sau hai hồ sơ trong 30 phút giữ siêu thị lại để quản lý xét.
- Ngoài danh sách đối chiếu model_cu trước duyệt; ECOSWAP giữ nguyên các bước xét model, dung lượng, giá, loại thu và mệnh giá. Không dùng lẫn hướng dẫn AI giữa ba luồng.
- Hủy giữ hồ sơ và lịch sử, chỉ trả mã về kho khi mã thực sự thuộc hồ sơ đó, chưa hoàn tất và không bị giữ để xét.

## Vận hành đợt PMH theo tháng

Vào Quản trị → PMH → Cài đặt PMH. Một đợt có tháng, giờ bắt đầu và giờ kết thúc theo giờ Việt Nam, tùy chọn giờ nhận hồ sơ mỗi ngày và hai danh sách mã. Tải tập tin mẫu ngay trong cài đặt. Danh sách siêu thị dùng các cột Mã ST, Tên ST, Event. Danh sách nhân viên dùng các cột Mã NV, Tên NV, Mã ST. Giữ các mã ở dạng văn bản để bảo toàn số 0 ở đầu. Tập tin kho dùng Pincode và Mệnh giá, với hậu tố MNDS, CGIA, MNDS-event hoặc CGIA-event.

Lưu đợt đầu tiên là chuyển qua lịch, danh sách và kho của đợt đó. Hãy xử lý hồ sơ chờ cấp của kho cũ trước khi chuyển. Mã kho cũ được cách ly và không nằm trong đợt mới. Có thể nạp kho trước giờ mở. Đợt kế tiếp được thiết lập sau khi đợt hiện tại kết thúc. Giờ trong ngày giới hạn việc gởi hồ sơ mới. Giờ kết thúc đợt chặn cả việc cấp mới và gởi lại chứng từ.

Khi hết giờ, tác vụ trên máy chủ dọn toàn bộ hàng tồn kho của đợt, kể cả các dòng đã cấp hay đang giữ. Hồ sơ, mã đã cấp ghi trong hồ sơ, chứng từ và sổ xét vẫn tra được. Dấu dọn kho được sao lưu để không phục hồi nhầm mã hết hạn. Mã từng cấp cũng không thể nạp lại. Các bản sao lưu riêng cũ vẫn chịu kỳ lưu trữ hiện hành.

Quyền duyệt có thể coi tổng quan và hậu kiểm. Quyền quản lý PMH mới được thay lịch, danh sách, kho, chặn mã, cấu hình ba luồng xét ảnh và LINE. Token LINE thay từ trang quản trị được mã hóa và không trả lại cho trình duyệt. Tin thử cần xác nhận gởi riêng.

Từ khi đã lưu đợt theo tháng, không quay lại một bản web có trước chức năng này để tiếp tục cấp mã. Sổ có ràng buộc chống cấp sai kho khi quay lại bản cũ.

## Dữ liệu và phục hồi

SQLite phải nằm ngoài thư mục từng bản phát hành: PMH_DATABASE_PATH=/var/lib/vtdd/pmh/pmh.sqlite. Cấu hình riêng: PMH_CONFIG_PATH=/etc/vtdd/pmh.json. Node 22.13 trở lên, dùng một máy chủ ghi, không chạy nhiều VPS ghi cùng một sổ.

Mỗi thay đổi quan trọng ghi cùng giao dịch với sự kiện và hàng chờ sao chép. Sự kiện được mã hóa AES-GCM bằng FIELD_ENCRYPTION_KEY hiện có rồi ghi nối tiếp vào kho Supabase riêng hiện có. Mã PMH mới chỉ hiện sau khi sự kiện cấp mã đã được kho ngoài VPS nhận. Mất kết nối thì mã còn bị giữ; giao diện chờ đồng bộ. Không ghi đè sự kiện khác khi trùng số thứ tự.

Sao lưu tự động của web có thêm pmhNative mã hóa. Lệnh riêng:

    node scripts/pmh-backup.cjs <sổ.sqlite> <bản-sao-riêng.json>
    node scripts/pmh-restore.cjs <bản-sao-riêng.json> <sổ-mới.sqlite> --remote

Phục hồi luôn vào tập tin mới, để tình trạng chưa hoạt động, đối chiếu danh tính sổ và dấu nguồn trước khi ghép sự kiện ngoài VPS. Giữ đúng FIELD_ENCRYPTION_KEY, cấu hình PMH và bản sao ban đầu ở nơi riêng ngoài VPS. Mất khóa thì không giải được bản sao; không tự tạo khóa khác.

Không chép cấu hình, hồ sơ hay mã PMH vào Git/tài liệu/ảnh chụp công khai. Nguồn và bản thử nằm trong .codex-run được Git bỏ qua, thư mục dữ liệu riêng đã giới hạn ACL.

## Trình tự đưa lên VPS

1. Khôi phục đường SSH qua Console, xem bản hiện hành; không chạy lại tác vụ reset bảo mật hay đổi cấu hình tên miền.
2. Đưa bản mới lên chạy thử khi SQLite chưa hoạt động, thử đăng nhập, phân quyền, biểu mẫu, cuộn trên điện thoại, mở hình cũ và hộp thoại. Giữ các dòng Nginx sửa chuyển hướng localhost.
3. Ngưng bản triển khai GAS theo cách phục hồi được; chờ lượt đang chạy xong, xác nhận không còn tác vụ hẹn giờ cấp mã. Lấy lại đủ cấu hình cùng dữ liệu Data/PMH cuối.
4. Nhập vào sổ sản xuất mới, chưa hoạt động:

       node scripts/import-pmh-snapshot.cjs <nguồn-cuối.json> <sổ-mới.sqlite> --source-frozen --hold-duplicate-pin --properties <thuộc-tính-đủ.json>

5. Tạo bản sao mã hóa, lưu thêm một bản ngoài VPS và thử phục hồi. Bản sao phải khớp đúng sổ sản xuất, không dùng bản thử có danh tính khác.
6. Dùng `deploy/pmh/use-final-book.sh` để trỏ web vào sổ cuối. Lệnh vẫn giữ khóa cấp mã và quay về sổ xem thử nếu kiểm tra web thất bại. Từ thư mục bản phát hành, chạy với người dùng vtdd:

       node deploy/pmh/activate.cjs <bản-sao-đã-đối-chiếu.json> --gas-stopped --offsite-backup-confirmed

   Lệnh kiểm tra sổ, bản sao, cấu hình và danh tính ở kho ngoài VPS trước khi mở cấp mã. Không chạy lệnh trong lúc GAS còn nhận hồ sơ.
7. Kiểm tra trạng thái, đăng nhập và quyền; theo dõi sổ đồng bộ. Không lấy mã thật hay gởi nhóm LINE chỉ để thử giao diện.

## Quay lại GAS

Phải ngưng cấp/duyệt ở web trước, chờ tác vụ đang chạy và xuất phần dữ liệu phát sinh cùng trạng thái kho. Cần đưa hình mới từ Cloudinary về dạng tham chiếu mà GAS đọc được, cập nhật bản phục hồi và đối chiếu Pending/Rejected_Soft/mã đã dùng trước khi mở GAS.

**Tác vụ tự động đưa phát sinh và hình mới ngược về GAS chưa có.** Không xem đường dẫn GAS cũ là bản dự phòng cập nhật tức thời. Bộ mã, bản Sheet gốc và phiên bản triển khai cũ vẫn được giữ; không xóa chúng khi chuyển.
