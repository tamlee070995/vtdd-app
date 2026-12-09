import { execFileSync } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { dirname, join } from "node:path";
import { statSync } from "node:fs";

let cached: { path: string; stamp: number; secret: string } | undefined;

function authPepper() {
  const configured = process.env.VTDD_FEE_GAS_AUTH_PEPPER;
  if (configured) return configured.trim();
  const accountFile = process.env.VTDD_TRADEIN_FEE_ACCOUNTS;
  if (process.platform !== "win32" || !accountFile) return "";
  const path = join(dirname(accountFile), "gas-auth.dpapi");
  try {
    const stamp = statSync(path).mtimeMs;
    if (cached?.path === path && cached.stamp === stamp) return cached.secret;
    const secret = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference='Stop'; Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1'); $secure = ConvertTo-SecureString ([IO.File]::ReadAllText($env:VTDD_FEE_DPAPI_INPUT)); [Console]::Write([System.Net.NetworkCredential]::new('', $secure).Password)"],
    { env: { ...process.env, VTDD_FEE_DPAPI_INPUT: path }, windowsHide: true, timeout: 6_000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (secret) cached = { path, stamp, secret };
    return secret;
  } catch {
    return "";
  }
}

export function gasFeeCredential(salt: string, hash: string, password: string): "match" | "invalid" | "unavailable" {
  const stored = Buffer.from(hash, "hex");
  if (stored.length !== 32) return "invalid";
  const pepper = authPepper();
  const matches = (text: string) => timingSafeEqual(createHash("sha256").update(text).digest(), stored);
  if ((pepper && matches(`${pepper}|${salt}|${password}`)) || matches(`${salt}|${password}`)) return "match";
  return pepper ? "invalid" : "unavailable";
}
