# Kế Toán Thuế — bàn giao triển khai

## Kiến trúc đã chọn

Tích hợp Angular/Ionic hiện có, route `#/tax-accounting`, thay cho website Next.js độc lập vì người dùng yêu cầu thêm mục vào PioPio. Vercel và Supabase hiện có được giữ nguyên. Không có thay đổi DNS, tên miền, gói dịch vụ hoặc deploy production trong giai đoạn chuẩn bị này.

Chỉ dùng chung Supabase Auth. Mỗi sổ có chủ sở hữu và thành viên `accountant` / `viewer` độc lập. Không dùng `shop_id`, không tham chiếu sản phẩm/khách hàng/đơn hàng/tồn kho/thu chi của POS, không tự nhập dữ liệu POS vào sổ thuế. Mọi danh mục phải được nhập riêng. Quyền xem và ghi được kiểm tra lại tại DB.

## Kiểm thử preview và xác nhận phát hành

Người dùng đã đăng nhập preview và xác nhận đưa tính năng lên website chính sau kiểm tra. Các màn Tổng quan, Mua, Bán, Hóa đơn, Kho, Danh mục, Báo cáo, Cài đặt đều đã mở thực tế. Sổ mẫu được tạo riêng và giữ nhãn MẪU; ưu tiên sổ không phải mẫu khi mở ứng dụng.

Đã thử trên UI: seed FIFO đúng số liệu gói; bỏ ghi bán hoàn tồn; bán vượt tồn bị chặn rồi sửa và ghi lại thành công; bỏ ghi mua có lô đã xuất bị chặn; bóc text mẫu tự gán HG1000, thiếu xác nhận nhập bị chặn, cất nháp không đổi tồn, ghi mua thêm 500 rồi bỏ ghi hoàn đúng; ghi thu mẫu 10.000 giảm công nợ đúng và không đổi tồn; chứng từ đã thu tiền không cho bỏ ghi. Bản in được xem trực tiếp trong iframe không chạy script, có nút in/đóng ngoài frame; đã kiểm tra nội dung không có nguồn hàng hoặc giá vốn.

Đối chiếu POS trước và sau toàn bộ các thao tác mẫu: 133 sản phẩm, 165 đơn hàng, 121 khách hàng, 156 giao dịch, 2 ví; tổng tồn, giá trị, tổng đơn, dư nợ và tổng giao dịch đều giữ nguyên.

Lượt QA bổ sung đã chọn file PDF qua file chooser của trình duyệt trên preview. PDF tiếng Việt tổng hợp từ `qa/create-tax-pdf-cases.mjs` được đọc đúng: NCC A, HG1000, 500 × 2.000, thuế 8%, tổng 1.080.000. Chưa xác nhận đối chiếu thì không cất được. Thay bằng PDF không có text xóa dòng/số tiền/xác nhận của file trước; PDF hỏng và PDF 31 trang báo lỗi, chặn cất. Bộ test còn kiểm tra file quá 10 MB, hủy bộ chọn file, lỗi nạp PDF và dọn worker khi lỗi. PDF thật của nhà cung cấp với các bố cục khác chưa được cung cấp.

Đã đo viewport thực tế 375 × 812 và 390 × 844 trong trình duyệt, ngoài 639px/1280px của lượt trước. Ở 375px, dòng nhập hàng thành các trường có nhãn, không tràn hoặc cần kéo ngang; cỡ chữ nhập 16px, bàn phím số thập phân. Bảng danh sách và menu vẫn cuộn trong khung. Bản in có nút in/đóng ngoài iframe; bảng bản in cuộn riêng trên màn nhỏ, bố cục in giấy giữ nguyên. Đây là kiểm thử responsive bằng trình duyệt, chưa phải kiểm thử thiết bị iOS/Android thật.

## Bộ bảng riêng

Migration: `supabase/migrations/202612260051_tax_accounting.sql`.

- `tax_books`: sổ, thông tin đơn vị, cách tính giá vốn, cờ dữ liệu mẫu.
- `tax_members`: phân quyền riêng.
- `tax_catalog`: hàng hóa, kho, nhà cung cấp và khách hàng, phân biệt bằng `kind`. FK ghép với book ID ngăn dùng danh mục của sổ khác.
- `tax_mappings`: gán tên chính xác theo nhà cung cấp, giữ dấu tiếng Việt.
- `tax_documents`, `tax_lines`: chứng từ mua/bán và snapshot đơn vị/quy đổi/tên/số tiền.
- `tax_lots`, `tax_allocations`: lô và phân bổ FIFO hoặc chọn tay.
- `tax_payments`: phiếu thu/chi riêng, chống gửi lặp bằng nonce.
- `tax_audit`: lịch sử tạo/sửa/gán/ghi/bỏ ghi/in/phân quyền/thanh toán/dọn mẫu.

Các bảng bật RLS, `anon` không có quyền, `authenticated` chỉ SELECT qua RLS. Ghi dữ liệu qua RPC `tax_*` với kiểm tra quyền. Transaction khóa sổ trước khi ghi/bỏ ghi và thanh toán, ưu tiên tính đúng trước tối ưu thông lượng. Tiền tính bằng PostgreSQL numeric; số ở form gửi dưới dạng decimal/string, Intl chỉ dùng để hiển thị. Số lượng 3 chữ số thập phân, tiền 2, đơn giá vốn lô 8.

Nháp không đổi kho/báo cáo. Ghi mua yêu cầu mapping đã xác nhận. Ghi bán kiểm tra lại lô hiện có và ngày nhập, rollback toàn bộ nếu thiếu. Bỏ ghi bán hoàn đúng lô. Bỏ ghi mua bị chặn nếu lô đang được phân bổ. Chứng từ đã có phiếu thu/chi bị chặn bỏ ghi để cần đối soát trước.

## Sử dụng và dữ liệu mẫu

1. Đăng nhập → Kế Toán Thuế → tạo sổ trống hoặc sổ mẫu riêng.
2. Nhập Danh mục (kho/đối tác/hàng hóa), quy đổi theo mã. HT04/HT05 không chung tồn.
3. Nhập gán tên nguồn ở Danh mục trước khi ghi sổ mua.
4. Mua hàng → thêm → cất nháp hoặc ghi sổ.
5. Bán hàng → thêm → FIFO mặc định; nhập JSON `[{"lot_id":"uuid","quantity":10}]` để chọn tay theo đơn vị gốc.
6. Xuất bản in từ chứng từ bán đã ghi sổ; xem trước ngay trong ứng dụng, nút in mở hộp in trình duyệt để lưu PDF. Payload khách là whitelist không có nguồn/giá vốn/phân bổ.
7. Báo cáo lọc ngày, xuất CSV tương thích Excel. Tồn hiện tại và tồn theo kỳ được ghi nhãn riêng.

Nút tạo mẫu tạo một **sổ mới** chứa A/B/C/D, HG1000/HT04/HT05, 2 mua + 1 bán theo fixture. Không tự seed sổ thật. Quy đổi HT04/HT05 có cờ tạm. Chủ sổ chỉ dọn được sổ có cờ `is_demo`; không có RPC dọn sổ thật. Lịch sử dọn mẫu vẫn được giữ.

## PDF và Excel

### Giao diện hóa đơn đơn giản

### Mở rộng nhiều mẫu PDF có chữ

PDF.js tái dựng các dòng ngang theo tọa độ, giữ khoảng cách cột và ranh giới trang, thay vì mặc định thứ tự object là thứ tự đọc. Thiếu dữ liệu tọa độ/chữ xoay thì giữ cách đọc an toàn hiện có; trang không có chữ trong tài liệu hỗn hợp được đánh dấu. Parser nhận diện cột theo nhãn Việt/Anh để đọc bảng đổi thứ tự cột, mã hàng, chiết khấu số tiền/phần trăm và thuế suất từng dòng. Định dạng số tự nhận diện hoặc chọn rõ `1.234,56` / `1,234.56` để xử lý trường hợp mơ hồ.

Các điểm chưa chắc được liệt kê cụ thể: thiếu/lặp số thứ tự, dòng chưa tách được, thiếu ngày/số hóa đơn/đơn vị/thuế, số tổng không khớp, trang không có chữ. Trước bất kỳ ghi dữ liệu nào, UI đối chiếu từng thành tiền nguồn với số lượng × đơn giá − chiết khấu và tổng các dòng với bộ tổng gốc. PDF có nhiều số hóa đơn hoặc ghi rõ ngoại tệ bị chặn để tránh gộp nhầm/ghi ngoại tệ như VND. Không điền mặc định số lượng1/đơn vị/thuế khi không nhận diện được. Số lượng quá3 số lẻ, đơn giá/chiết khấu quá2 số lẻ có nghĩa được báo cần xử lý thay vì âm thầm làm tròn theo giới hạn DB hiện có.

Đã có kiểm tra hồi quy nhiều bố cục tổng hợp và kiểm tra lại PDF thật hiện có. Đây chưa phải bảo đảm đọc đúng mọi mẫu: tên xuống dòng, bảng lệch/thiếu header, bản scan, chữ xoay và những nhà cung cấp chưa có mẫu thật vẫn cần kiểm tra. `qa/check-local-tax-pdf.mjs <path>` đọc cục bộ để thử một PDF, không gửi file ra ngoài; dữ liệu PDF thật không nằm trong Git. Cần thêm PDF đại diện từ các nhà cung cấp thực tế để mở rộng bộ kiểm thử và đo độ bao phủ. Không đổi migration, bảng, RPC hay dữ liệu POS trong đợt mở rộng parser này.

Theo yêu cầu vận hành, giao diện không hiển thị lãi/lỗ hoặc giá vốn. Tổng quan tập trung số hóa đơn và mã hàng đang còn; hóa đơn đã lưu hiển thị ngay từng tên hàng, đơn vị, số lượng, đơn giá và thành tiền. Mục Hóa đơn mua/Hóa đơn bán thay cho tên gọi chứng từ và tab bản in trùng lặp. Thêm sổ, chữ thô PDF, thanh toán và nguồn nhập được thu gọn. Logic số lượng/lô hiện có vẫn hoạt động trong tax_*.

Bộ nhận diện hỗ trợ cả mẫu phân tách `|` và bảng PDF song ngữ có các cột cách nhau bằng nhiều khoảng trắng. Đọc số hóa đơn, ngày/tháng/năm, nhà cung cấp, MST, tên hàng, đơn vị, số lượng, đơn giá và bộ tổng tiền tách rời nếu tự đối chiếu được. Không đoán mã nội bộ hoặc quy đổi đơn vị. Chọn PDF chỉ điền biểu mẫu, không ghi dữ liệu. Khi người dùng lưu, nhà cung cấp từ PDF và kho mặc định còn thiếu có thể được tạo trong danh mục riêng của sổ; giao diện thông báo trước việc này. Hóa đơn mua nháp được giữ tên nguồn ngay cả khi chưa gán mã hàng.

Migration bổ sung `202612270052_tax_invoice_import.sql` chỉ thêm RPC `tax_save_import_document`, không đổi bảng hay RPC POS. RPC gọi luồng lưu nháp hiện có, kiểm tra tiền hàng/tổng gốc và chỉ chấp nhận chênh lệch VAT đúng phép làm tròn đến đồng ở cấp dòng hoặc toàn hóa đơn. Không thay số lượng/đơn giá/chiết khấu. Điều chỉnh thuế được ghi vào dòng và audit để tổng dòng bằng tổng hóa đơn. Tổng sai hoặc thuế tùy ý bị rollback; viewer/anon bị chặn. Cần áp dụng RPC trước khi dùng bản UI này để lưu các PDF có tổng gốc đầy đủ.

Đã áp dụng RPC bổ sung trên project hiện có qua SQL Editor (SHA256 file: `6d48dedb3920d9f1ad8b29f700d9237abeeb54bd0bdac1057bb574d40ff84f37`). Kiểm tra trực tiếp: anon execute=false, authenticated execute=true, security definer với search_path=public, có kiểm tra quyền theo sổ, không tham chiếu bảng POS. Đối chiếu trước/sau migration: số bản ghi và các tổng tồn/giá trị/đơn/công nợ/giao dịch của POS giữ nguyên. Đây là migration chạy thủ công, cần baseline version này nếu chuyển sang CLI.

QA với PDF song ngữ thực tế do người dùng mở: nhận diện ngay tên hàng/đơn vị/10 thùng/đơn giá287.963, tiền hàng2.879.630, thuế230.370, tổng3.110.000. Chỉ lưu nháp trong sổ MẪU (MH-A58B0060); sổ thật không bị ghi dữ liệu. Nháp giữ tên nguồn khi chưa gán mã hàng, hiện đầy đủ dòng hàng sau khi lưu. Tồn mẫu HG1000 vẫn500 cái. Không commit file PDF thật hoặc thông tin định danh nhà cung cấp vào bộ fixture.

PDF.js chạy ở worker cùng origin, không bật XFA; giới hạn 10 MB / 30 trang / 500.000 ký tự trích xuất. Worker được dọn kể cả khi nạp file thất bại. File gốc không upload, chưa có tính năng lưu bản gốc. Không có OCR. Parser hỗ trợ các bố cục xác định ở trên; bố cục khác cần xem text và nhập/sửa tay. Đổi file xóa dữ liệu nhập và xác nhận trước đó. UI bắt buộc xác nhận nhập và tổng gốc trước khi cất; máy chủ đối chiếu tổng được gửi lên. Bộ tổng nhập được giữ trong audit của RPC mới; khi mở lại nháp, ô đối chiếu được khởi tạo bằng tổng nháp hiện có để người dùng kiểm lại.

Excel/CSV hiện dùng mẫu cột: `Tên nguồn`, `Đơn vị`, `Số lượng`, `Đơn giá`, `Thuế suất`. Số theo định dạng máy, thuế ví dụ `0.08`. Tối đa 500 dòng. Chưa có wizard tự ánh xạ cột tùy ý hoặc import nhiều hóa đơn trong một file. File nhập tạo nháp chỉnh được trước khi ghi sổ.

Hạch toán 156/1331/331/131/511/33311/632 là văn bản gợi ý demo sửa được. Chưa có sổ cái kép, kết nối cơ quan thuế, chữ ký số hay hóa đơn điện tử hợp lệ. Báo cáo GTGT là tổng hợp chứng từ, không phải tờ khai nộp cơ quan thuế.

## Kiểm tra

```sh
npm run lint
npm run test:ci
npm run test:tax
npm run build
npm audit --audit-level=high
```

`qa/tax-accounting.test.mjs` chạy PostgreSQL PGlite độc lập, dùng đúng migration mới, kiểm tra RLS bằng role authenticated. Có bảng POS giả lập chứa số liệu sentinel để xác nhận không bị thay đổi. Fixture FIFO đúng 3.250.000, tồn 500 và hóa đơn 5.670.000. Kiểm tra vượt tồn, mapping lạ, chọn tay lỗi, unpost, snapshot quy đổi, thanh toán chống trùng, cross-book và viewer/stranger. `tax-utils.spec.ts` kiểm tra text mẫu, thiếu dữ liệu, HTML escaping và không lộ nguồn/giá vốn khi in.

## Kết quả áp dụng migration

Người dùng đã xác nhận chạy migration, bắt buộc tách nghiệp vụ thuế với POS. Đã chạy thành công trong SQL Editor của project `ndsrwpsdqmsbclverbpm`, chọn bật RLS trong hộp xác nhận Supabase. SHA256 của file đã chạy: `1bff92638d769c11216b2467455eed4f6052560a8fe7abd22520eade3676cf28`.

Kiểm tra trực tiếp sau khi chạy:

- 10/10 bảng mới tồn tại, 10/10 bật RLS và có policy đọc theo sổ.
- 0 bảng cho `anon` truy cập; 0 bảng cho `authenticated` INSERT/UPDATE/DELETE trực tiếp.
- 0 khóa ngoại giữa bộ bảng mới và các bảng nghiệp vụ khác, theo cả hai chiều. Chỉ dùng chung danh tính `auth.users`.
- 0 trigger trên bảng mới; 0 hàm `tax_*` tham chiếu bảng POS; 0 hàm `tax_*` cho `anon` thực thi.
- Số sổ, chứng từ, lô và thanh toán thuế đều bằng 0. Không sao chép hoặc seed từ dữ liệu thật.
- Đối chiếu trước/sau: số bản ghi và tổng số liệu ở `products`, `orders`, `customers`, `transactions`, `money_accounts` giữ nguyên. Không sửa dữ liệu cũ.

Đây là **tách dữ liệu nghiệp vụ trong cùng dự án Supabase**, không phải hai máy chủ hay hai dự án vật lý. Auth, hạ tầng, tài nguyên tính toán và sao lưu cấp dự án vẫn dùng chung. Các RPC chỉ thao tác `tax_*`, không gọi luồng bán hàng/tồn kho cũ.

Migration được chạy thủ công qua SQL Editor, không tự ghi nhận vào lịch sử Supabase CLI. Nếu sau này chuyển sang `supabase db push`, cần baseline/repair lịch sử cho version này trước; không chạy lại file tạo bảng lên database đã có.

## Triển khai còn cần xác nhận

- Database đã sẵn sàng; không dùng anon key để chạy DDL, không xin bí mật qua chat.
- Preview đã được người dùng đăng nhập, các luồng lõi đã mở thử như mục kiểm thử ở trên. Tiếp tục kiểm tra PDF thật của nhà cung cấp và điện thoại thật khi có điều kiện.
- Người dùng đã xác nhận gộp production sau kiểm tra. Không dùng sổ bán hàng/tồn kho POS như dữ liệu test.
- Trước dùng thật: thông tin công ty/MST, quy đổi thực tế, phương pháp khấu trừ VAT, người được phân quyền, số dư đầu kỳ theo lô. Chưa tự suy ra các dữ liệu này từ POS.

Phần mở rộng chưa thuộc lõi đã kiểm thử: wizard ánh xạ Excel, parser nhiều bố cục PDF thực tế, lưu file gốc, thao tác chọn tay lô bằng form thay JSON, thẻ kho dạng sổ in, biểu đồ theo tháng và báo cáo gom nhiều chiều nâng cao. Không coi các phần này là đã hoàn thành chỉ vì route/menu đã có.
