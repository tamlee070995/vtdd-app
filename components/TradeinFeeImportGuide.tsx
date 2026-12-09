import type { FeeImportGuide } from "@/lib/tradein-fee-import-guide";
import styles from "./TradeinFeePreview.module.css";

export default function TradeinFeeImportGuide({ guide }: {guide: FeeImportGuide}) {
  return <details className={styles.importGuide}>
    <summary>Hướng dẫn nhập từng cột</summary>
    <ul>{guide.instructions.map(line=><li key={line}>{line}</li>)}</ul>
    <div className={styles.tableWrap}><table className={styles.priceTable}>
      <thead><tr><th scope="col">Cột</th><th scope="col">Cách nhập</th></tr></thead>
      <tbody>{guide.columns.map(column=><tr key={column.key}><th scope="row">{column.key}</th><td>{column.detail}</td></tr>)}</tbody>
    </table></div>
  </details>;
}

