// Recovery when the phone is lost: run on the home PC itself →  npm run mfa:reset
import { loadConfig } from "../config.js";
import { resetMfa } from "./mfa.js";

const config = loadConfig();
resetMfa(config.dataDir);
console.log("MFA đã tắt và mọi thiết bị tin cậy đã bị xoá. Khởi động lại daemon nếu đang chạy.");
