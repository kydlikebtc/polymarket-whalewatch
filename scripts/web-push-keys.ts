// 生成一对浏览器推送的 VAPID 钥匙(下一轮脑暴 W14,lib/webPush.ts):`npm run web-push-keys`。
// 把输出的两行放进 .env,重启容器就开了。私钥只放服务器上;换钥匙会让已经开过推送的浏览器全部失效,
// 用户得在「账号连接」里再开一次。
import { generateVapidKeys } from "../lib/webPush";

const { publicKey, privateKey } = generateVapidKeys();
console.log(`WEB_PUSH_PUBLIC_KEY=${publicKey}`);
console.log(`WEB_PUSH_PRIVATE_KEY=${privateKey}`);
console.log(
  "# 可选:推送服务出问题时联系谁(https 地址或 mailto:),不填用 PUBLIC_URL。",
);
console.log("# WEB_PUSH_SUBJECT=mailto:ops@example.com");
