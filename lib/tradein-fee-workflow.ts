import type { feePartialSupportLimits, TradeinFeeMode, TradeinFeeResult } from "./tradein-fee-calculator";
import type { FeeCategoryRole, FeePermission, FeeRole } from "./tradein-fee-permissions";
import type { FeePeriod } from "./tradein-fee-system";

export type { FeeRole } from "./tradein-fee-permissions";
export type FeeActor = { id: string; name: string; role: FeeRole; partner?: string; partnerName?: string; permissions?: FeePermission[]; mustChangePassword?: boolean; staffCode?: string };
export type FeeStatus = "draft" | "data" | "category" | "supplement" | "partner" | "pbh" | "done" | "deleted";
export type FeeAction = "submit" | "request-info" | "forward" | "decide" | "complete" | "recalculate" | "delete" | "return" | "shortage" | "risk";
export type FeeDecision = "full" | "partial" | "none" | "risk";

export const feeRoleLabels = {
  pbh: "Phòng bảo hành",
  category: "Ngành hàng chưa phân nhóm",
  "category-android": "Ngành hàng Android",
  "category-apple": "Ngành hàng Apple",
  partner: "Đối tác",
  admin: "Quản trị",
} satisfies Record<FeeRole, string>;

export const feeStatusLabels = {
  draft: "Nháp",
  data: "Chờ bổ túc dữ liệu",
  category: "Chờ Ngành hàng",
  supplement: "Chờ Phòng bảo hành bổ túc",
  partner: "Chờ Đối tác",
  pbh: "Chờ Phòng bảo hành hoàn tất",
  done: "Đã hoàn tất",
  deleted: "Đã xóa",
} satisfies Record<FeeStatus, string>;

export const feeDecisionLabels = {
  full: "Hỗ trợ toàn bộ",
  partial: "Hỗ trợ một phần",
  none: "Không hỗ trợ",
  risk: "Chuyển rủi ro",
} satisfies Record<FeeDecision, string>;

export const feeSourceStatusLabels: Record<string, string> = {
  WAITING_CATEGORY: "Chờ Ngành hàng", WAITING_PARTNER: "Chờ Đối tác", WAITING_PBH_FINAL: "Chờ Phòng bảo hành xử lý",
  NEED_MORE_INFO: "Cần bổ túc", ERROR: "Cần coi lại dữ liệu", PARTNER_FULL_SUPPORT: "Đối tác hỗ trợ toàn bộ",
  PARTNER_PARTIAL_SUPPORT: "Đối tác hỗ trợ một phần", PARTNER_NO_SUPPORT: "Đối tác không hỗ trợ",
  PBH_RECOVERY_COMPLETED: "Phòng bảo hành đã hoàn tất", RISK_TRANSFERRED: "Đã chuyển rủi ro",
  RETURNED: "Đã xuất trả", SHORTAGE_EXPORTED: "Đã xuất thiếu hụt", COMPLETED: "Đã hoàn tất",
};

export function normalizeFeeIdentifier(value: string) {
  return value.normalize("NFKC").replace(/[\s\p{Cf}]/gu, "").toUpperCase();
}

export function validFeeIdentifier(value: string) {
  value = normalizeFeeIdentifier(value);
  return /^\d{15}$/.test(value) || /^(?=[A-Z0-9]{6,20}$)(?=[A-Z0-9]*[A-Z])[A-Z0-9]+$/i.test(value);
}

export function formatFeeCaseName(partner: string, oldImei: string, oldModel: string, hasNewDevice: boolean | undefined) {
  const code = partner === "56542" ? "ECO" : partner === "25264" ? "MWG" : "";
  const model = oldModel.trim().replace(/\s+/g," ");
  if (!code || !validFeeIdentifier(oldImei) || !model || hasNewDevice === undefined) return "";
  return `${hasNewDevice ? "TCDM" : "TCKDM"}-${code}-${oldImei}--${model}`;
}

export type FeeAttachment = { id: string; name: string; mime: string; size: number };
export type FeeCase = {
  id: string;
  number: number;
  owner: string;
  ownerName: string;
  partner: string;
  imei: string;
  title: string;
  oldImei?: string;
  newModel?: string;
  status: FeeStatus;
  revision: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  partnerAt?: string;
  categoryRoute?: FeeCategoryRole | "unassigned";
  mode: TradeinFeeMode;
  oldModel: string;
  oldGrade: string;
  model: string;
  grade: string;
  date: string;
  program: string;
  pricePeriod: { from: string; to: string };
  note: string;
  calculation: TradeinFeeResult | null;
  calculationIssue: string;
  internalOnly: boolean;
  riskAllowed: boolean;
  settlement: { decision: FeeDecision | "complete"; supported: number; remaining: number } | null;
  period?: string;
  periodOverride?: boolean;
  automaticPeriod?: string;
  recovery?: { code:string; name:string }[];
  gas?: {
    status: string; revision: number; period: string; periodOpen: boolean; partnerName: string;
    partnerReason: string; categoryReason: string; newModel: string; warehouse: string; inspection: string;
  };
};
export type FeeEvent = {
  seq: number; actor: string; at: string; label: string; from: FeeStatus | null; to: FeeStatus; note: string;
  sourceStatus?: string | null;
};
export type FeeCaseView = FeeCase & {
  supportHistory?: { store?: {name:string;count:number}; staff?: {code:string;name:string;count:number} };
  attachments: FeeAttachment[];
  history: FeeEvent[];
  actions: FeeAction[];
  editable: boolean;
  canEditRecovery: boolean;
  categoryFirst: boolean;
  partialSupport?: ReturnType<typeof feePartialSupportLimits>;
  lockedBy?:string;
  leaseHeld?:boolean;
};

export function feeCaseSaleMonth(date: string) {
  return /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date) ? date.slice(0,7) : "";
}

export function feeAutomaticPeriod(date: string, periods: readonly FeePeriod[] = []) {
  const month = feeCaseSaleMonth(date);
  if(!month)return "";
  return periods.find(period=>period.from&&period.to&&period.from<=date&&date<=period.to)?.month ?? month;
}

export function feeCasePeriod(item: Pick<FeeCase,"period"|"periodOverride"|"automaticPeriod"|"gas"|"date">, periods?: readonly FeePeriod[]) {
  if(item.periodOverride&&item.period)return item.period;
  return (periods ? feeAutomaticPeriod(item.date,periods) : item.automaticPeriod || feeCaseSaleMonth(item.date)) || item.period || item.gas?.period || "";
}

export function feeCaseListTime(item: Pick<FeeCase,"status"|"partnerAt"|"createdAt">, now: number, responseHours = 48) {
  if (item.status==="done" || item.status==="deleted" || item.status==="draft") return null;
  const startedAt=item.partnerAt&&Number.isFinite(Date.parse(item.partnerAt))?item.partnerAt:item.createdAt;
  const started=Date.parse(startedAt);
  if(!Number.isFinite(started))return null;
  const elapsed=Math.max(0,now-started);
  return {startedAt,hours:Math.floor(elapsed/3_600_000),late:elapsed>responseHours*3_600_000};
}

export function feeCasePeriodOptions(periods: readonly FeePeriod[]) {
  return periods.filter(period=>period.open)
    .sort((a,b)=>Number(Boolean(b.default))-Number(Boolean(a.default))||b.month.localeCompare(a.month))
    .map(period=>period.month);
}

export class FeeWorkflowError extends Error {
  constructor(message: string, readonly status = 400, readonly code?:string) { super(message); }
}
