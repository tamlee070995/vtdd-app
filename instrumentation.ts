export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureAutoBackupScheduler } = await import("./lib/auto-backup");
    ensureAutoBackupScheduler();
    const { startPmhJobs } = await import("./lib/pmh-jobs");
    startPmhJobs();
    const { startFeePriceRetirement } = await import("./lib/tradein-fee-price-store");
    startFeePriceRetirement();
  }
}
