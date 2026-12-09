import { TRADEIN_GRADES, type TradeinFeeMode } from "./tradein-fee-calculator";
import { feePriceHeaders, type FeePriceKind } from "./tradein-fee-price-types";

type Column = { key: string; detail: string; format?: string; values?: readonly string[] };
export type FeeImportGuide = {
  sheet: string;
  filename: string;
  columns: Column[];
  instructions: string[];
  formRows?: number;
  examples?: string[][];
};

const money = "#,##0";
const date = "dd/mm/yyyy";

export const feeMappingGuide: FeeImportGuide = {
  sheet:"Ghep model", filename:"model-chua-ghep",
  columns:[
    {key:"TEN_MAY_GOC",detail:"Giữ nguyên tên máy đã ghi trong giao dịch.",format:"@"},
    {key:"MODEL_BANG_GIA",detail:"Điền đúng tên model trong bảng giá áp dụng vào ngày xuất.",format:"@"},
    {key:"MA_DOI_TAC",detail:"Để trống nếu dùng chung cho mọi đối tác. Điền mã nếu chỉ áp dụng cho một đối tác.",format:"@"},
    {key:"MA_CT",detail:"Để trống nếu dùng cho mọi chương trình. Điền mã nếu chỉ áp dụng cho một chương trình.",format:"@"},
    {key:"SO_HO_SO",detail:"Số hồ sơ đang chờ ghép trong phạm vi này. Đây là cột tham khảo."},
  ],
  instructions:["Xuất danh sách, điền cột MODEL_BANG_GIA rồi nhập lại.", "Sau khi ghép, chọn hồ sơ Sẵn sàng tính lại để tính phí."],
};

export const feeBulkModes = {
  LECH_PHI: "difference",
  CHUYEN_RUI_RO: "risk",
  XUAT_TRA: "return",
  XUAT_THIEU_HUT: "shortage",
} as const satisfies Record<string, TradeinFeeMode>;

export const feeBulkGuide: FeeImportGuide = {
  sheet: "TAO_CASE_HANG_LOAT",
  filename: "Mau_Tao_Case_TCDM_Hang_Loat",
  formRows: 50,
  columns: [
    {key:"IMEI",format:"@",detail:"Bắt buộc. Nhập đúng 15 số của máy thu cũ. Giữ dạng văn bản để khỏi mất số 0 ở đầu. Mỗi IMEI chỉ nhập một lần và chưa được có hồ sơ đã gởi."},
    {key:"HINH_THUC_XU_LY",values:Object.keys(feeBulkModes),detail:"Chọn LECH_PHI, CHUYEN_RUI_RO, XUAT_TRA hoặc XUAT_THIEU_HUT. Bỏ trống thì tính lệch phí. Một tập tin có thể có nhiều hình thức."},
    {key:"LOAI_THUC_TE",values:TRADEIN_GRADES.map(grade=>"LOẠI "+grade),detail:"Bắt buộc khi tính lệch phí. Chỉ dùng Loại 5+ hoặc Loại 6 nếu bảng giá theo ngày xuất và đối tác có giá cho loại đó. Các hình thức còn lại có thể bỏ trống."},
    {key:"MODEL_BANG_GIA",detail:"Có thể bỏ trống để công cụ tự ghép model từ Data TCDM. Nếu nhập, dùng đúng tên trong bảng giá áp dụng. Các hình thức ngoài lệch phí có thể bỏ trống."},
    {key:"GHI_CHU_PBH",detail:"Có thể ghi thêm hoặc dán đường dẫn hình/chứng từ. Bắt buộc ghi lý do khi chuyển rủi ro, xuất trả hoặc xuất thiếu hụt."},
  ],
  instructions: [
    "Giữ nguyên hàng tên cột. Nhập mỗi hồ sơ một dòng, tối đa 50 hồ sơ mỗi tập tin.",
    "Coi trước và sửa các dòng báo lỗi. Nếu gởi đợt có chuyển rủi ro, xuất trả hoặc xuất thiếu hụt, xác nhận mật khẩu một lần cho cả đợt.",
    "Chuyển rủi ro có phí cuối 0 đồng với hồ sơ đủ điều kiện.",
  ],
  examples: [
    ["IMEI máy thứ nhất","LECH_PHI","LOẠI 3","","https://example.com/chung-tu"],
    ["IMEI máy thứ hai","XUAT_TRA","","","Lý do xuất trả sản phẩm"],
    ["IMEI máy thứ ba","XUAT_THIEU_HUT","","","Lý do xuất thiếu hụt"],
    ["IMEI máy thứ tư","CHUYEN_RUI_RO","","","Lý do chuyển rủi ro"],
  ],
};

export const feeRuleGuide: FeeImportGuide = {
  sheet: "CT_TRO_GIA", filename: "mau-tro-gia", formRows: 500,
  columns: [
    {key:"MA_CT",format:"@",detail:"Mã chương trình, nhập bằng số. Một mã có thể có nhiều mốc hiệu lực."},
    {key:"DOI_TAC_AP_DUNG",format:"@",detail:"Mã đối tác. Bỏ trống nếu dùng chung."},
    {key:"HIEU_LUC_TU",format:date,detail:"Ngày bắt đầu áp dụng. Nhập ngày Excel hoặc dạng ngày/tháng/năm."},
    {key:"HIEU_LUC_DEN",format:date,detail:"Ngày cuối áp dụng. Phải cùng hoặc sau ngày bắt đầu."},
    {key:"HANG_HO_TRO_PCT",detail:"Tỉ lệ hãng hỗ trợ, tính theo phần trăm. Thí dụ nhập 50 cho 50%."},
    {key:"HO_TRO_TOI_THIEU",format:money,detail:"Mức sàn hỗ trợ, tính bằng đồng. Nhập 0 nếu không áp dụng mức sàn."},
    {key:"HO_TRO_TOI_DA",format:money,detail:"Mức trần hỗ trợ, tính bằng đồng. Nhập 0 nếu không áp dụng mức trần."},
    {key:"CONCEPT_TRO_GIA",values:["BOTH","APPLE_ONLY","ANDROID_ONLY"],detail:"BOTH áp dụng cả hai dòng máy. APPLE_ONLY chỉ hỗ trợ Apple. ANDROID_ONLY chỉ hỗ trợ Android."},
    {key:"GHI_CHU",detail:"Ghi lý do hoặc diễn giải mốc áp dụng nếu cần."},
  ],
  instructions: ["Mỗi dòng là một mã chương trình, đối tác và mốc hiệu lực. Tối đa 500 dòng."],
};

export const feeDataGuide: FeeImportGuide = {
  sheet: "DATA_TCDM", filename: "mau-nguon-giao-dich",
  columns: [
    {key:"IMEI",format:"@",detail:"IMEI hoặc sê ri máy mới. Giữ dạng văn bản. Chỉ dùng cột này để tra khi không tìm thấy IMEI máy cũ."},
    {key:"IMEI_1",format:"@",detail:"IMEI hoặc sê ri máy thu cũ. Web ưu tiên tra cột này. Phải có ít nhất một định danh hợp lệ giữa hai cột."},
    {key:"Tên chương trình",detail:"Tên đầy đủ của chương trình, có mã chương trình ở đầu nếu nguồn có ghi."},
    {key:"Ngày xuất",format:date,detail:"Ngày xuất giao dịch, dùng để chọn đúng bảng giá. Nhập ngày Excel hoặc ngày/tháng/năm."},
    {key:"Mã sản phẩm_1",format:"@",detail:"Mã sản phẩm máy thu cũ. Giữ số 0 ở đầu."},
    {key:"Tên sản phẩm_1",detail:"Tên máy thu cũ đã ghi nhận trong giao dịch."},
    {key:"Tên sản phẩm",detail:"Tên máy mới đổi lên. Có thể bỏ trống."},
    {key:"Nhóm tình trạng",detail:"Loại máy thu ghi nhận lúc đầu, thí dụ Loại 3."},
    {key:"Đơn giá thu mua (có VAT)",format:money,detail:"Tiền xác máy thu cũ, gồm VAT và tính bằng đồng."},
    {key:"Đơn giá hỗ trợ máy mới (có VAT)",format:money,detail:"Tiền hãng hỗ trợ đã ghi nhận, tính bằng đồng."},
    {key:"Giá on top",format:money,detail:"Tiền hỗ trợ MWG đã ghi nhận, tính bằng đồng."},
    {key:"Người tạo",format:"@",detail:"Mã và tên nhân viên lập giao dịch, dùng để xác định nhân viên chịu phí mặc định."},
    {key:"Đối tác thu mua",format:"@",detail:"Mã đối tác, có thể kèm tên sau dấu gạch ngang."},
    {key:"Tên kho nhập đổi",detail:"Tên kho nhập đổi. Có thể bỏ trống."},
    {key:"Mã phiếu kiểm định",format:"@",detail:"Mã phiếu dùng để tra cứu. Có thể bỏ trống."},
  ],
  instructions: ["Giữ tên cột của Data TCDM. Tối đa 25 ngàn dòng và 20 MB mỗi tập tin.", "Bản vừa nhập được lưu nháp. Kiểm tra dữ liệu trước khi áp dụng."],
};

export function feePriceGuide(kind: FeePriceKind, count: number): FeeImportGuide {
  const columns = feePriceHeaders(kind,count).map((key,index):Column => {
    if (kind === "list") return index===0
      ? {key,format:"@",detail:"Mã sản phẩm dùng để ghép với giao dịch. Giữ số 0 ở đầu và dùng mỗi mã một lần."}
      : index===1 ? {key,detail:"Tên đầy đủ của máy theo bảng giá."}
      : {key,format:money,detail:"Giá niêm yết tính bằng đồng. Giá trống hoặc 0 được coi là chưa có giá."};
    if (index===0) return {key,detail:"Tên model theo đúng bảng giá. Mỗi model một dòng."};
    return {key,format:money,detail:key.endsWith("-MWG")
      ? "Mức trợ giá MWG của loại tương ứng, tính bằng đồng. Để trống nếu bằng 0."
      : "Giá xác của loại tương ứng, tính bằng đồng. Để trống nếu model không có mức giá cho loại này."};
  });
  return {
    sheet:kind==="list"?"GIA_NIEM_YET":"BANG_GIA_THEO_LOAI",
    filename:kind==="list"?"mau-gia-niem-yet":count===1?"mau-bang-gia-loai-6":"mau-bang-gia-"+count+"-loai", columns,
    instructions:[
      "Chọn đúng loại bảng, đối tác và ngày hiệu lực trên web trước khi tải lên. Giữ nguyên các cột mẫu.",
      kind==="list"?"Dùng giá niêm yết để tính xuất thiếu hụt theo mã máy và ngày xuất."
        :count===1?"Bảng này bổ sung giá Loại 6 và trợ giá MWG. Mã đối tác mặc định là 25264."
        :count===6?"Bảng này có Loại 1 tới Loại 5 và Loại 5+; cột trợ giá MWG đi riêng."
        :"Bảng này có Loại 1 tới Loại 5; cột trợ giá MWG đi riêng.",
      "Tập tin tối đa 4 MB. Coi lại bản nháp trước khi áp dụng.",
    ],
  };
}

