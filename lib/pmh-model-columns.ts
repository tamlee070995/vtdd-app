export const pmhModelColumns = {
  model_cu: ["tensanphamthuvao", "bonho"],
  model_moi: ["tensanphamdoilen", "hang"],
} as const;

export type PmhModelList = keyof typeof pmhModelColumns;
