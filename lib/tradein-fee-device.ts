export const feeDesktopNotice = "Chức năng không hỗ trợ trên điện thoại, máy tính bảng. Vui lòng sử dụng PC/Laptop để truy cập.";

const mobilePlatform = /^(?:Android|iOS|iPadOS)$/i;
type DeviceNavigator = Navigator & { userAgentData?: { mobile?: boolean; platform?: string } };

export function isFeeMobileDevice(headers: Pick<Headers, "get">) {
  const agent = headers.get("user-agent") ?? "";
  const platform = headers.get("sec-ch-ua-platform")?.replace(/^"|"$/g, "") ?? "";
  return headers.get("sec-ch-ua-mobile") === "?1" ||
    mobilePlatform.test(platform) ||
    /Android|iPhone|iPod|iPad|Windows Phone|Mobi|Tablet|Silk\/|Kindle|PlayBook/i.test(agent);
}

export function isFeeMobileBrowser() {
  if (typeof navigator === "undefined") return false;
  const { userAgent, platform, maxTouchPoints, userAgentData } = navigator as DeviceNavigator;
  return userAgentData?.mobile === true || mobilePlatform.test(userAgentData?.platform ?? "") ||
    isFeeMobileDevice({ get: name => name === "user-agent" ? userAgent : null }) ||
    /Mac/i.test(platform) && maxTouchPoints > 1;
}
